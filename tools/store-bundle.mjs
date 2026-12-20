import assert from 'node:assert/strict';
import path from 'node:path';
import {parseSync} from '../ui/node_modules/rolldown/dist/experimental-index.mjs';
import Input from '../ui/node_modules/postcss/lib/input.js';
import tokenize from '../ui/node_modules/postcss/lib/tokenize.js';
import {storeId, storeKey} from './release-identity.mjs';

const googleNativeClient = '754613533056-einfvn18sjrd198lhbnjkadfumsa4gln.apps.googleusercontent.com';
const js = /\.(?:m?js)$/i;
const testExports = new Map(Object.entries({
  'content/content_x.js': '__findXMediaAtPoint',
  'content/content_instagram.js': '__formatInstagramShareUrl',
  'content/content_tiktok.js': '__formatTikTokShareUrl',
  'content/content_reddit.js': 'normalizeRedditPostUrl',
  'content/content_redgifs.js': 'identifyRedGifsMedia',
  'content/content_youtube.js': '__isValidYouTubeVideoId',
  'content/content_booru.js': 'extractDanbooruDomMetadata',
  'content/inline/sites/reddit.js': 'api',
}));

function program(file, code) {
  const result = parseSync(file, code);
  assert.equal(result.errors.length, 0, `Cannot parse ${file}`);
  return result.program;
}

function visit(node, callback) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) visit(child, callback);
  } else {
    if (typeof node.type === 'string' && callback(node) === false) return;
    for (const child of Object.values(node)) visit(child, callback);
  }
}

const importCall = node => node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'importScripts';
const logMethods = new Set(['debug', 'info', 'log', 'trace', 'warn']);

function replaceRanges(text, replacements) {
  for (const {start, end, code} of replacements.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, start) + code + text.slice(end);
  }
  return text;
}

function assignment(statement, object) {
  const node = statement?.expression;
  const left = node?.left;
  return node?.type === 'AssignmentExpression' && node.operator === '=' &&
    left.type === 'MemberExpression' && !left.computed && left.object.name === object ? left.property.name : null;
}

export function stripTestExports(file, code) {
  const anchor = testExports.get(file);
  if (!anchor) return code;
  const edits = [];
  const removed = new Set();
  const tree = program(file, code);
  const inlineReddit = anchor === 'api';
  visit(tree, node => {
    if (inlineReddit) {
      if (assignment(node, 'ctl') === anchor) edits.push({start: node.start, end: node.end, code: ''});
      return;
    }
    const body = node.type === 'IfStatement' && node.consequent.body;
    if (assignment(body?.[0], 'globalThis') !== anchor) return;
    assert(!node.alternate && code.slice(node.test.start, node.test.end) === "typeof globalThis !== 'undefined'", `Changed test export guard: ${file}`);
    const bridges = body.filter(statement => {
      const name = assignment(statement, 'globalThis');
      assert(name, `Unexpected statement in test exports: ${file}`);
      if (name === '__medialatchSite') return true;
      removed.add(name);
      return false;
    });
    edits.push({start: node.start, end: node.end, code: bridges.map(({start, end}) => code.slice(start, end)).join('\n')});
  });
  assert.equal(edits.length, 1, `Expected one test export block in ${file}`);
  const result = replaceRanges(code, edits);
  visit(program(file, result), node => {
    const name = assignment(node, inlineReddit ? 'ctl' : 'globalThis');
    assert(!(inlineReddit ? name === anchor : removed.has(name)), `Test export remains in ${file}: ${name}`);
  });
  return result;
}

export function storeComments(file, code) {
  if (/\.css$/i.test(file)) {
    const comments = [];
    const tokens = tokenize(new Input(code, {from: file}));
    while (!tokens.endOfFile()) {
      const [type, , start, end] = tokens.nextToken();
      if (type === 'comment') comments.push({start, end: end + 1});
    }
    return comments;
  }
  const parsed = parseSync(file, code);
  assert.equal(parsed.errors.length, 0, `Cannot parse ${file}`);
  return parsed.comments;
}

export function stripStoreComments(file, code) {
  const licences = [];
  const edits = storeComments(file, code).map(({start, end}) => {
    const comment = code.slice(start, end);
    if (/^\/\*!|@(?:license|preserve)\b|\bcopyright\b/i.test(comment)) licences.push(comment);
    return {start, end, code: file.endsWith('.css') ? '' : comment.replace(/[^\r\n]/g, ' ')};
  });
  return {code: replaceRanges(code, edits), licences};
}

function restrictCloudConfig(file, code) {
  const edits = [];
  visit(program(file, code), node => {
    if (node.type !== 'Property' || node.computed) return;
    if (node.key.name === 'googleWebClientIds') {
      const {start, end} = node.value;
      const client = JSON.parse(code.slice(start, end))[storeId];
      assert.match(client ?? '', /^754613533056-[\w-]+\.apps\.googleusercontent\.com$/, 'Missing production Google Web client');
      edits.push({start, end, code: JSON.stringify({[storeId]: client})});
      return false;
    }
    if (node.key.name === 'googleWebClientId') {
      assert.equal(node.value.type, 'Literal');
      edits.push({start: node.value.start, end: node.value.end, code: "''"});
    }
  });
  assert.equal(edits.length, 2, 'Unexpected Google OAuth configuration');
  return replaceRanges(code, edits);
}

export function stripStoreLogs(file, code) {
  const replacements = [];
  visit(program(file, code), call => {
    const member = call.callee;
    if (call.type === 'CallExpression' && member?.type === 'MemberExpression' && member.object?.name === 'console' &&
        !member.computed && logMethods.has(member.property?.name)) {
      // Keep argument evaluation, including spreads, and discard static message text.
      const args = call.arguments.filter(argument => argument.type !== 'Literal' &&
        !(argument.type === 'TemplateLiteral' && argument.expressions.length === 0))
        .map(argument => code.slice(argument.start, argument.end));
      const expression = call.arguments.some(argument => argument.type === 'SpreadElement')
        ? `(void [${args.join(',')}])`
        : args.length ? `(void (${args.join(',')}))` : '(void 0)';
      replacements.push({start: call.start, end: call.end, code: expression});
      return false;
    }
  });
  return replaceRanges(code, replacements);
}

export function combineStoreScripts(files) {
  const absorbed = new Set();
  const read = relative => {
    assert(files.has(relative), `Missing Store runtime input: ${relative}`);
    return files.get(relative).after.toString('utf8');
  };
  const write = (relative, code) => { files.get(relative).after = Buffer.from(code); };
  const manifestPath = 'manifest.json';
  const manifest = JSON.parse(read(manifestPath));
  assert(manifest.oauth2?.scopes?.includes('https://www.googleapis.com/auth/drive.file'), 'Missing native Google Drive scope');
  assert(!manifest.key || manifest.key === storeKey, 'Wrong Chrome Web Store manifest public key');
  manifest.key = storeKey;
  manifest.oauth2.client_id = googleNativeClient;
  write(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const source = relative => {
    const code = read(relative);
    const tree = program(relative, code);
    assert(!tree.body[0]?.directive, `Classic script directive needs an explicit bundling rule: ${relative}`);
    return code;
  };
  const cloudConfig = 'lib/cloud_config.js';
  write(cloudConfig, restrictCloudConfig(cloudConfig, source(cloudConfig)));
  const inline = relative => {
    absorbed.add(relative);
    return '\n;\n' + source(relative) + '\n;\n';
  };

  const worker = 'background.js';
  const workerCode = source(worker);
  const importSource = statement => {
    const call = statement.expression;
    assert(importCall(call) && call.arguments.length > 0, 'Expected a static worker import');
    assert(call.arguments.every(argument => argument.type === 'Literal' && typeof argument.value === 'string'), 'Expected a literal worker path');
    return call.arguments.map(argument => inline(argument.value)).join('');
  };
  const statements = program(worker, workerCode).body;
  const [loader] = statements;
  assert(loader.type === 'IfStatement' && loader.alternate === null &&
    workerCode.slice(loader.test.start, loader.test.end) === "typeof importScripts === 'function'" &&
    loader.consequent.type === 'BlockStatement', 'Unexpected background worker bootstrap');
  const replaces = [{start: loader.start, end: loader.end, code: loader.consequent.body.map(importSource).join('')}];
  for (const statement of statements.slice(1)) {
    if (importCall(statement.expression)) replaces.push({start: statement.start, end: statement.end, code: importSource(statement)});
  }
  const combined = `const MEDIALATCH_STORE_EXTENSION_ID = ${JSON.stringify(storeId)};\n` + replaceRanges(workerCode, replaces);
  visit(program(worker, combined), node => assert(!importCall(node), 'Unsupported dynamic worker import'));
  write(worker, combined);

  const offscreen = 'offscreen.js';
  const document = 'offscreen.html';
  const html = read(document);
  const scripts = [...html.matchAll(/^\s*<script src="([^"]+)"><\/script>\s*$/gm)];
  assert(scripts.length > 1 && scripts.at(-1)[1] === offscreen, 'Unexpected offscreen document entry');
  assert.equal((html.match(/<script\b/gi) || []).length, scripts.length, 'Unexpected offscreen script element');
  write(offscreen, scripts.slice(0, -1).map(([, relative]) => inline(relative)).join('') + source(offscreen));
  const scriptRanges = scripts.slice(0, -1).map(match => ({start: match.index, end: match.index + match[0].length, code: ''}));
  write(document, replaceRanges(html, scriptRanges));
  return {absorbed, storeId};
}

export function removeBundledInputs(files, absorbed) {
  const pending = new Set(absorbed);
  const retained = [...files.keys()].filter(relative => !pending.has(relative) && (js.test(relative) || /\.(?:html|json)$/.test(relative)));
  for (const script of retained) {
    const code = files.get(script).after.toString('utf8');
    for (const relative of pending) {
      const name = path.posix.basename(relative);
      const sibling = path.posix.dirname(script) === path.posix.dirname(relative);
      if (code.includes(relative) || (sibling && (code.includes(`"${name}"`) || code.includes(`'${name}'`)))) {
        pending.delete(relative);
        retained.push(relative);
      }
    }
  }
  for (const relative of pending) files.delete(relative);
}
