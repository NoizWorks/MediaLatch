const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { architectureGuard } = require('../tools/architecture-guard.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medialatch-architecture-'));
const write = (file, source = '') => {
  const dest = path.join(root, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, source);
};
const settings = 'ui/src/components/app/settings-panels.tsx';
try {
  write(settings, [
    'import "../../../../lib/notice_renderer.js"',
    `const help = <p>Help: import '/worker/b.js'</p>;`,
  ].join('\n'));
  write('content/content_notifications.js');
  write('lib/notice_renderer.js');
  write('lib/a.js');
  write('worker/a.js', 'self.importScripts( /* from the entry URL */ "worker/b.js", "lib/a.js",)');
  write('worker/b.js');
  write('background.js', [
    '// importScripts("missing.js")',
    '/* importScripts("also-missing.js") */',
    'const text = `outer ${`inner`} importScripts("template.js")`;',
    'if (ready) /importScripts("regex.js")/.test(text);',
    `const str = 'importScripts("string.js")';`,
    'importScripts("worker/a.js");',
  ].join('\n'));
  write('ui/src/node_modules/example.js', 'import "../../../worker/b.js"');
  write('ui/src/popup/example.js', 'import "../../../worker/b.js"');
  assert.deepEqual(architectureGuard(root), [], 'the shared renderer is a legal UI dependency without exceptions');

  write(settings, 'import "../../../../content/content_notifications.js"');
  assert.deepEqual(architectureGuard(root), [`tangle: ${settings} -> content/content_notifications.js`], 'no legacy UI-to-content exception');

  write('ui/src/a.tsx', 'import View from "@/b"');
  write('ui/src/b.tsx', 'export { default as View }\n from "./a"');
  write('lib/a.js', 'export * from "../worker/a.js"');
  write('worker/b.js', 'importScripts("worker/a.js", `worker/missing.js`);');
  write('content/inline/sites/a.js', 'import "./b.js"');
  write('content/inline/sites/b.js');
  write(settings, 'const notes = () => import("../../../../content/content_notifications.js");\nimport "/worker/a.js";');
  assert.deepEqual(architectureGuard(root).sort(), [
    'import-scripts: worker/b.js -> missing worker/missing.js',
    'module-cycle: ui/src/a.tsx -> ui/src/b.tsx -> ui/src/a.tsx',
    'module-cycle: worker/a.js -> lib/a.js -> worker/a.js',
    'module-cycle: worker/a.js -> worker/b.js -> worker/a.js',
    `tangle: ${settings} -> content/content_notifications.js`,
    'tangle: content/inline/sites/a.js -> content/inline/sites/b.js',
    'tangle: lib/a.js -> worker/a.js',
    `tangle: ${settings} -> worker/a.js`,
  ].sort());

} finally {
  fs.rmSync(root, { recursive: true });
}
