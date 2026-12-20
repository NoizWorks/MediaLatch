import fs from 'node:fs';
import path from 'node:path';

const extensions = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.mts', '.cjs', '.cts'];
const quoted = token => token?.length > 1 && /^["'`]/.test(token);

function tokenize(source, jsx) {
  const code = /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|(["'])(?:\\[\s\S]|(?!\1)[^\\\r\n])*\1|[\w$]+|=>|&&|\|\||\?\?|\?\.|[\s\S]/y;
  const template = /(?:\\[\s\S]|[^\\`$]|\$(?!\{))*(`|\$\{)/y;
  const regex = /\/(?:\\.|\[(?:\\.|[^\\\]\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/y;
  const tagStart = /<(?:>|[A-Za-z][\w.$:-]*(?=[\s/>])(?!\s+extends\b))/y;
  const jsxText = /[^<{]+/y;
  const tokens = [], expressions = [], controlHeaders = [], jsxRoots = [];
  let jsxMode = '', jsxDepth = 0;
  for (let offset = 0; offset < source.length;) {
    if (jsxMode === 'text') {
      jsxText.lastIndex = offset;
      if (jsxText.exec(source)) { offset = jsxText.lastIndex; continue; }
    }
    code.lastIndex = offset;
    let [token] = code.exec(source);
    offset = code.lastIndex;
    const previous = tokens.at(-1);
    const expressionStart = /^(?:[=(\[,:;!?{]|&&|\|\||\?\?|=>|return|throw|case|\)control)?$/.test(previous ?? '');
    const expression = expressions.at(-1);
    if (token === '}' && expression?.depth === 0 && expression.jsxMode) {
      jsxMode = expressions.pop().jsxMode;
    } else if (token === '`' || (token === '}' && expression?.depth === 0)) {
      if (token === '}') expressions.pop();
      template.lastIndex = offset;
      const tail = template.exec(source);
      if (!tail) break;
      if (tail[1] === '${') expressions.push({ depth: 0 });
      tokens.push(token === '`' && tail[1] === '`' ? '`' + tail[0] : '`');
      offset = template.lastIndex;
    } else if (!/^(?:\s|\/\/|\/\*)/.test(token)) {
      tagStart.lastIndex = offset - 1;
      if (token === '<' && jsx && (jsxMode === 'text' || (!jsxMode && expressionStart && tagStart.test(source)))) {
        if (!jsxMode) jsxRoots.push(jsxDepth);
        jsxMode = source[offset] === '/' ? 'closing' : 'opening';
      } else if (jsxMode && token === '>') {
        jsxDepth += jsxMode === 'closing' ? -1 : previous === '/' ? 0 : 1;
        jsxMode = jsxDepth > jsxRoots.at(-1) ? 'text' : '';
        if (!jsxMode) jsxRoots.pop();
      } else if (jsxMode && token === '{') {
        expressions.push({ depth: 0, jsxMode });
        jsxMode = '';
      } else if (expression && token === '{') expression.depth++;
      else if (expression && token === '}') expression.depth--;

      if (token === '(') controlHeaders.push(/^(?:if|while|for|with|switch|catch)$/.test(previous) && tokens.at(-2) !== '.');
      if (token === ')' && controlHeaders.pop()) token = ')control';
      if (token === '/' && !jsxMode && expressionStart) {
        regex.lastIndex = offset - 1;
        if (regex.exec(source)) { offset = regex.lastIndex; token = '/regex/'; }
      }
      tokens.push(token);
    }
  }
  return tokens;
}

export function* scriptReferences(source, classic, jsx = false) {
  const tokens = tokenize(source, jsx);
  for (const [i, token] of tokens.entries()) {
    let j = i + 1;
    const member = tokens[i - 1] === '.' || tokens[i - 1] === '?.';
    if (classic && token === 'importScripts' && tokens[j] === '(' && (!member || ['self', 'globalThis'].includes(tokens[i - 2]))) {
      // MV3 uses literal URLs so Chromium can register the worker's dependencies.
      for (j++; quoted(tokens[j]) && [',', ')'].includes(tokens[j + 1]); j += 2) {
        yield { href: tokens[j].slice(1, -1), classic: true };
        if (tokens[j + 1] === ')') break;
      }
    }
    if (member || (token !== 'import' && token !== 'export')) continue;
    if (token === 'import' && tokens[j] === '(') {
      j++;
      if (![',', ')'].includes(tokens[j + 1])) continue;
    } else if (!quoted(tokens[j])) {
      if (tokens[j] === 'type') j++;
      if (token === 'export' && !['*', '{'].includes(tokens[j])) continue;
      while (/^(?:[\w$]+|[{},*])$/.test(tokens[j] ?? '') && !(tokens[j] === 'from' && quoted(tokens[j + 1]))) j++;
      if (tokens[j++] !== 'from') continue;
    }
    if (quoted(tokens[j])) yield { href: tokens[j].slice(1, -1), classic: false };
  }
}

export function architectureGuard(root) {
  const scan = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory() && !['node_modules', 'popup'].includes(entry.name)) return scan(file);
    return entry.isFile() && extensions.includes(path.extname(file)) ? [file] : [];
  });
  const files = ['background.js', ...['lib', 'content', 'worker', 'ui/src'].flatMap(scan)].sort();
  const graph = new Map(files.map(file => [file, new Set()]));
  const problems = new Set();
  const site = /^content\/inline\/sites\/[^/]+\.js$/;
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const { href, classic } of scriptReferences(source, file === 'background.js' || file.startsWith('worker/'), /\.[jt]sx$/.test(file))) {
      const ref = href.split(/[?#]/)[0];
      // Classic imports resolve relative to the service worker entry, even from an imported script.
      const target = path.posix.normalize(classic || ref.startsWith('/') ? ref.replace(/^\//, '')
        : ref.startsWith('@/') ? `ui/src/${ref.slice(2)}`
        : /^\.{1,2}\//.test(ref) ? path.posix.join(path.posix.dirname(file), ref) : '');
      if (classic && (target === '..' || target.startsWith('../') || !fs.statSync(path.join(root, target), { throwIfNoEntry: false })?.isFile())) {
        problems.add(`import-scripts: ${file} -> missing ${href}`);
      }
      const resolved = graph.has(target) ? target : extensions.flatMap(ext => [target + ext, `${target}/index${ext}`]).find(name => graph.has(name)) ?? target;
      if (graph.has(resolved)) graph.get(file).add(resolved);
      if ((file.startsWith('lib/') && /^(worker|content|ui)\//.test(resolved)) ||
          (file.startsWith('ui/src/') && /^(worker|content)\//.test(resolved)) ||
          (site.test(file) && site.test(resolved) && file !== resolved)) {
        problems.add(`tangle: ${file} -> ${resolved}`);
      }
    }
  }
  const stack = [], active = new Set(), visited = new Set();
  function visit(file) {
    if (active.has(file)) return problems.add(`module-cycle: ${[...stack.slice(stack.indexOf(file)), file].join(' -> ')}`);
    if (visited.has(file)) return;
    active.add(file);
    stack.push(file);
    for (const target of graph.get(file)) visit(target);
    stack.pop();
    active.delete(file);
    visited.add(file);
  }
  for (const file of files) visit(file);
  return [...problems];
}
