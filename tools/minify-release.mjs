import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {minifySync} from '../ui/node_modules/rolldown/dist/experimental-index.mjs';
import {combineStoreScripts, removeBundledInputs, storeComments, stripStoreComments, stripStoreLogs, stripTestExports} from './store-bundle.mjs';
import {storeKeySha256} from './release-identity.mjs';

const sourceRoot = fs.realpathSync(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const outside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
};
// The runtime tree is extracted from tools/package.mjs output. Verify the exported bytes before transforming them.
const args = process.argv.slice(2);
const store = args[0] === '--store';
if (store) args.shift();
const zip = store && args.at(-1) === '--zip';
if (zip) args.pop();
const [inputArg, provenanceArg, outputArg] = args;
assert(args.length === 3 && inputArg && provenanceArg && outputArg, 'Usage: node tools/minify-release.mjs [--store] <extracted-runtime> <package-provenance.json> <new-output-directory> [--zip]');
const input = fs.realpathSync(inputArg);
const output = path.join(fs.realpathSync(path.dirname(path.resolve(outputArg))), path.basename(path.resolve(outputArg)));
assert(outside(sourceRoot, input) && outside(sourceRoot, output) && outside(input, output), 'Use an isolated build directory outside the source checkout');
const provenance = JSON.parse(fs.readFileSync(provenanceArg, 'utf8'));
assert.match(provenance.source_commit, /^[a-f0-9]{40}$/);
assert(Array.isArray(provenance.files) && provenance.files.length > 0);

const files = new Map();
for (const entry of provenance.files) {
  assert(typeof entry.path === 'string' && entry.path.split('/').every(part => /^[a-zA-Z0-9_.-]+$/.test(part) && !['.', '..'].includes(part)), 'Invalid runtime path');
  assert(!files.has(entry.path) && !/\.local\.|\.map$|\.(?:pem|key)$/i.test(entry.path), `Refusing runtime entry: ${entry.path}`);
  const file = path.join(input, entry.path);
  assert(fs.lstatSync(file).isFile() && fs.realpathSync(file) === file, `Runtime entry must be a regular file: ${entry.path}`);
  const before = fs.readFileSync(file);
  assert(before.length === entry.bytes && digest(before) === entry.sha256, `Package inventory mismatch: ${entry.path}`);
  // The UI and third-party bundles already have their own build and legal notices.
  const authored = /\.(?:js|mjs)$/.test(entry.path) && !/^(?:popup\/|(?:lib|offscreen)\/vendor\/|offscreen\/gifenc\.js$)/.test(entry.path);
  files.set(entry.path, {before, after: before, authored});
}

const manifest = JSON.parse(files.get('manifest.json').after.toString());
assert(manifest.manifest_version === 3 && manifest.version === provenance.manifest_version, 'Manifest and package provenance disagree');
for (const required of ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'popup/THIRD_PARTY_NOTICES.txt']) assert(files.has(required), `Missing ${required}`);
const bundle = store ? combineStoreScripts(files) : null;
const notices = [];
let aboutNoticeLinks = 0;
for (const [relative, entry] of files) {
  if (/\.(?:m?js|css)$/.test(relative)) {
    let code = entry.after.toString('utf8');
    if (relative.startsWith('popup/') && code.includes('./THIRD_PARTY_NOTICES.txt')) {
      aboutNoticeLinks += 1;
      code = code.replaceAll('./THIRD_PARTY_NOTICES.txt', '../THIRD_PARTY_NOTICES.txt');
    }
    const stripped = stripStoreComments(relative, stripTestExports(relative, code));
    for (const notice of stripped.licences) notices.push(`=== ${relative} ===\n${notice}`);
    entry.after = Buffer.from(stripped.code);
  }
  if (entry.authored) {
    const code = entry.after.toString('utf8');
    const combined = store && (relative === 'background.js' || relative === 'offscreen.js');
    const result = minifySync(relative, store ? stripStoreLogs(relative, code) : code, {
      module: relative.endsWith('.mjs'), compress: false,
      mangle: {toplevel: combined, keepNames: !combined}, sourcemap: false,
      codegen: {removeWhitespace: true, legalComments: 'none'},
    });
    assert(result.errors.length === 0 && !result.map, `Minification failed: ${relative}`);
    entry.after = Buffer.from(result.code + '\n');
  } else if (store && /\.(?:m?js)$/.test(relative)) {
    // Keep the prebuilt chunk's module paths and bindings.
    const code = entry.after.toString('utf8');
    if (/\bconsole\s*\.\s*(?:debug|info|log|trace|warn)\s*\(/.test(code)) {
      entry.after = Buffer.from(stripStoreLogs(relative, code));
    }
  }
}
if (bundle) removeBundledInputs(files, bundle.absorbed);
{
  assert.equal(aboutNoticeLinks, 1, 'Expected one About link to dependency notices');
  const names = ['THIRD_PARTY_NOTICES.txt', 'popup/THIRD_PARTY_NOTICES.txt', ...[...files.keys()].filter(file => /^(?:lib|offscreen)\/vendor\/.+\/LICENSE$/.test(file))];
  const sections = names.map(file => {
    const text = files.get(file).after.toString('utf8').trim();
    assert(text.length, `Empty licence notice: ${file}`);
    files.delete(file);
    return `=== ${file} ===\n${text}`;
  });
  const licence = Buffer.from(['MediaLatch third-party licenses and notices', ...sections, ...notices].join('\n\n') + '\n');
  files.set('THIRD_PARTY_NOTICES.txt', {before: licence, after: licence, authored: false});
  const forbiddenMarkers = store ? ['GOCSPX-', '480536575108-'] : ['GOCSPX-'];
  for (const [file, entry] of files) {
    for (const marker of forbiddenMarkers) {
      assert(!entry.after.includes(marker) && !entry.after.includes(Buffer.from(marker, 'utf16le')), `Forbidden credential marker in ${file}`);
    }
    if (/\.(?:m?js|css)$/.test(file)) {
      const code = entry.after.toString('utf8');
      assert.equal(storeComments(file, code).length, 0, `Comments remain in ${file}`);
    }
  }
}
// Keep the receipt next to the runtime, outside the folder used for signing and Store upload.
const receipt = output + '.provenance.json';
assert(!fs.existsSync(receipt), `Receipt already exists: ${receipt}`);
fs.mkdirSync(output);
for (const [relative, {after}] of files) {
  const target = path.join(output, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, after, {flag: 'wx'});
  if (/\.(?:js|mjs)$/.test(relative)) {
    const check = spawnSync(process.execPath, ['--check', target], {encoding: 'utf8'});
    assert(check.status === 0, `Syntax check failed: ${relative}\n${check.stderr || check.error?.message || ''}`);
  }
}
const summary = {
  source_commit: provenance.source_commit,
  manifest_version: manifest.version,
  input_archive_sha256: provenance.sha256,
  minifier: `Rolldown ${JSON.parse(fs.readFileSync(new URL('../ui/node_modules/rolldown/package.json', import.meta.url))).version} / Oxc`,
  browser_acceptance: 'not-established-by-minification',
  ...(bundle && {profile: 'chrome-web-store', store_extension_id: bundle.storeId, store_public_key_sha256: storeKeySha256, inlined_scripts: [...bundle.absorbed]}),
  files: Array.from(files, ([relative, {before, after, authored}]) => ({path: relative, bytes: after.length, sha256: digest(after), input_sha256: digest(before), minified: authored})),
};
fs.writeFileSync(receipt, JSON.stringify(summary, null, 2) + '\n', {flag: 'wx'});
if (zip) {
  const python = process.env.MEDIALATCH_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const pack = spawnSync(python, [path.join(sourceRoot, 'tools/store-zip.py'), output, receipt], {stdio: 'inherit'});
  assert(pack.status === 0, `Store ZIP verification failed${pack.error ? ': ' + pack.error.message : ''}`);
}
console.log(JSON.stringify({runtime: output, receipt, files: files.size, minified: summary.files.filter(file => file.minified).length}));
