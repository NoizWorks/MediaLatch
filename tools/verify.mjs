// A bounded entry point for the existing checks. No npm installation is implicit.
// Usage: node tools/verify.mjs [--only=test_x.js] [--ui] [--native] [--log-dir=PATH]
// --log-dir: logs and summaries go to PATH (relative to the repo root; default local-notes/checks).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fullLocaleSource, readLocales } from '../ui/scripts/build-locales.mjs';
import { inlineLocaleSource } from '../ui/scripts/inline-locales.mjs';
import { architectureGuard, scriptReferences } from './architecture-guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const withUi = process.argv.includes('--ui');
const withNative = process.argv.includes('--native');
const only = process.argv.find(arg => arg.startsWith('--only='))?.slice('--only='.length);
const logArg = process.argv.find(arg => arg.startsWith('--log-dir='))?.slice('--log-dir='.length);
if (logArg === '') {
  console.error('--log-dir needs a non-empty path.');
  process.exit(2);
}
const logDir = logArg ? path.resolve(root, logArg) : path.join(root, 'local-notes', 'checks');
fs.mkdirSync(logDir, { recursive: true });
const results = [];
function run(name, args, { cwd = root, timeout = 30000 } = {}) {
  const start = Date.now();
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024,
  });
  const output = (result.stdout || '') + (result.stderr || '') + (result.error ? `\n${result.error.message}\n` : '');
  fs.writeFileSync(path.join(logDir, `${name}.log`), output);
  const passed = result.status === 0 && !result.error;
  results.push({ name, passed, exit: result.status, signal: result.signal, duration_ms: Date.now() - start, error: result.error?.message });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name} (${Date.now() - start} ms)`);
  if (!passed) console.log(output);
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const readSource = file => fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');

function check(name, inspect) {
  const start = Date.now();
  let problems;
  try { problems = inspect(); }
  catch (error) { problems = [error.message]; }
  const passed = problems.length === 0;
  const duration_ms = Date.now() - start;
  results.push({ name, passed, exit: passed ? 0 : 1, signal: null, duration_ms, error: passed ? undefined : problems.join('\n') });
  fs.writeFileSync(path.join(logDir, `${name}.log`), passed ? 'PASS\n' : problems.join('\n') + '\n');
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name} (${duration_ms} ms)`);
  if (!passed) console.log(problems.join('\n'));
}

function fileSizeRatchet() {
  // Existing oversized modules may shrink. Lower their ceilings as they shrink and drop exceptions at 550.
  const ceilings = {
    'background.js': 650,
    'content/inline/core.js': 1024,
    'content/inline/sites/reddit.js': 644,
    'content/inline/sites/vk.js': 1002,
    'worker/booru_resolvers.js': 974,
    'worker/candidates.js': 739,
    'worker/cloud_accounts.js': 682,
    'worker/download_manager.js': 696,
    'worker/download_paths.js': 575,
    'worker/feedback_tracker.js': 683,
    'worker/inline_save.js': 967,
    'worker/page_selection.js': 690,
    'worker/pipeline.js': 860,
    'worker/providers.js': 2203,
    'worker/selected_save.js': 900,
    'worker/site_resolvers.js': 1900,
    'worker/x_recovery.js': 998,
    'worker/ugoira.js': 400,
    'offscreen/ugoira_gif.js': 400,
  };
  const files = ['background.js', 'content/inline/core.js', 'offscreen/ugoira_gif.js', ...['worker', 'content/inline/sites'].flatMap(dir =>
    fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && /\.[cm]?js$/.test(entry.name))
      .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/')),
  )];
  return files.flatMap(file => {
    const lines = readSource(file).replace(/\n$/, '').split('\n').length;
    const limit = ceilings[file] ?? 550;
    return lines > limit ? [`${file}: ${lines} lines exceed ceiling ${limit}`] : [];
  });
}

function coreIsolation() {
  // Scan common hardcoded hostname and selector forms. Adapter-supplied selectors and semantic HTML stay valid.
  const domains = /(?<![\w.-])[a-z0-9-]+(?:\\?\.[a-z0-9-]+)*\\?\.(?:com|net|org|io|tv|ru|cc|co|jp|de|me|social|app|dev|xyz|gg|to|uk|fr|cn)(?![\w.-])/gi;
  const hostname = /https?:\/\/((?:[a-z0-9-]+\.)+[a-z]{2,})(?![\w.-])/gi;
  const selectorToken = /(?:^|[\s,>+~(])[.#][a-z_][\w-]*(?=$|[.#\[\s,)>+~:])|\[data-(?!medialatch-|image-saver-)[\w-]+/i;
  const literals = /(['"`])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;
  const selectorCall = /\.(?:querySelector(?:All)?|closest|matches)\s*(?:\?\.)?\s*\(\s*$/;
  const hostBranches = /:host\(\[data-(?:image-saver-inline\s*=[^\]]+|booru-compact|pixiv-tight)\]\)[^{\r\n]*/g;
  const legacy = {
    'article,shreddit-post,[data-post-id],.post': 1,
    '[data-testid="tweetText"],[data-testid="post-text"],.post__text,.Post-RichTextContainer,.RichText': 1,
    ':host([data-image-saver-inline="pixiv"]) .copy': 1,
    ':host([data-image-saver-inline="x"]) .controls button>svg': 1,
    ':host([data-image-saver-inline="x"]) .local>button[data-count]>svg': 1,
    ':host([data-image-saver-inline="x"]) .local>button[data-count="100"]>svg': 1,
    ':host([data-image-saver-inline="pixiv"])': 2,
    ':host([data-image-saver-inline="pixiv"]) :is(.dock,.post)': 1,
    ':host([data-image-saver-inline="pixiv"]) .controls button:hover': 1,
    ':host([data-booru-compact]) .dock': 1,
    ':host([data-booru-compact]) .copy': 1,
    ':host([data-pixiv-tight])': 1,
    ':host([data-pixiv-tight]) .controls': 1,
    ':host([data-pixiv-tight]) :is(.dock,.post>button)': 1,
    ':host([data-pixiv-tight]) .dock::after': 1,
    ':host([data-pixiv-tight]) .group': 1,
    ':host([data-pixiv-tight]) .group.local': 1,
    ':host([data-pixiv-tight]) .sep': 1,
    ':host([data-pixiv-tight]) .local>button': 1,
    ':host([data-pixiv-tight]) .dock[data-layout="stack"] .local>button:first-child': 1,
    ':host([data-pixiv-tight]) .local>button[data-count]::before': 1,
    ':host([data-pixiv-tight]) .local>button[data-count="100"]:not([data-save-state])>svg': 1,
    ':host([data-pixiv-tight]) .post': 1,
    ':host([data-pixiv-tight]) .post>button': 1,
    ':host([data-pixiv-tight]) .copy': 1,
  };
  const svgNamespace = 'http://www.w3.org/2000/svg';
  return ['lib/inline_geometry.js', 'content/inline/core.js', 'content/content_context_target.js'].flatMap(file => {
    const source = readSource(file);
    const allowed = new Map(file === 'content/inline/core.js' ? Object.entries(legacy) : []);
    const text = file === 'content/inline/core.js' ? source.replace(svgNamespace, '') : source;
    const findings = [...text.matchAll(domains)].map(match => `hardcoded domain ${match[0]}`);
    findings.push(...[...text.matchAll(hostname)].map(match => `hardcoded domain ${match[1]}`));
    const selectors = [...source.matchAll(literals)].filter(match => {
      const selector = match[2];
      const fromDomCall = selectorCall.test(source.slice(Math.max(0, match.index - 100), match.index));
      return (selectorToken.test(selector) && (fromDomCall || !/^#[0-9a-f]{3,8}$/i.test(selector))) ||
        (fromDomCall && /(?:^|[\s,>+~(])[a-z][\w]*-[\w-]+/i.test(selector));
    }).map(match => match[2]);
    selectors.push(...[...source.matchAll(hostBranches)].map(match => match[0].trim()));
    for (const selector of selectors) {
      const remaining = allowed.get(selector) ?? 0;
      if (remaining) allowed.set(selector, remaining - 1);
      else findings.push(`hardcoded selector ${selector}`);
    }
    return [...new Set(findings)].map(finding => `${file}: ${finding}. Keep site rules in its adapter.`);
  });
}

function i18nSync() {
  const strings = readLocales();
  const full = fullLocaleSource(strings);
  const generated = { 'lib/i18n.js': full, 'lib/i18n_inline.js': inlineLocaleSource(strings, full) };
  const unregistered = fs.readdirSync(path.join(root, 'lib/locales'))
    .filter(file => file.endsWith('.json') && !Object.hasOwn(strings, file.slice(0, -5)));
  return [
    ...unregistered.map(file => `lib/locales/${file} is missing from the locale generator`),
    ...Object.entries(generated).filter(([file, expected]) => readSource(file) !== expected)
      .map(([file]) => `${file} is stale. Run npm run build --prefix ui.`),
  ];
}
// Every load path of the runtime resolves to a file, no runtime script is left unreferenced, and every test file of tests/ is named below: a move that edits only some consumers fails here.
function inventory(testFiles) {
  const problems = [];
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const referenced = new Set();
  const need = (file, from) => { referenced.add(file); if (!fs.existsSync(path.join(root, file))) problems.push(`${from} -> missing ${file}`); };
  need(manifest.background.service_worker, 'manifest service_worker');
  for (const file of manifest.content_scripts.flatMap(entry => entry.js)) need(file, 'manifest content script');
  for (const [, file] of read('offscreen.html').matchAll(/<script src="([^"]+)"/g)) need(file, 'offscreen.html');
  for (const [, file] of read('offscreen.js').matchAll(/getURL\('([^']+)'\)/g)) need(file, 'offscreen.js getURL');
  // Follow local module imports as well as classic scripts (the isolated MEGA Worker imports its client and bundled SDK).
  const modules = [...referenced];
  for (let i = 0; i < modules.length; i++) {
    const file = modules[i];
    if (!/\.(?:mjs|js)$/.test(file) || !fs.existsSync(path.join(root, file))) continue;
    for (const [,href] of read(file).matchAll(/getURL\('([^']+)'\)/g)) {
      const target=href.split(/[?#]/)[0];
      if (!referenced.has(target)) { need(target, file); modules.push(target); }
    }
    const source = read(file);
    for (const { href, classic } of source.includes('importScripts') ? scriptReferences(source, true) : []) {
      if (!classic) continue;
      const base = file.startsWith('worker/') || href.startsWith('/') ? '' : path.posix.dirname(file);
      const target=path.posix.normalize(path.posix.join(base,href.split(/[?#]/)[0])).replace(/^\//, '');
      if (!referenced.has(target)) { need(target, file); modules.push(target); }
    }
    for (const match of source.matchAll(/\bimport\s+(?:[^;'\"]*?\s+from\s+)?['\"](\.[^'\"]+)['\"]/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      if (!referenced.has(target)) { need(target, file); modules.push(target); }
    }
  }
  for (const dir of ['lib', 'worker', 'offscreen', 'content/inline', 'content/inline/sites']) {
    for (const file of fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js') || f.endsWith('.mjs'))) {
      if (`${dir}/${file}` !== 'lib/i18n_runtime.js' && !referenced.has(`${dir}/${file}`)) problems.push(`orphan runtime script ${dir}/${file}`);
    }
  }
  for (const file of fs.readdirSync(path.join(root, 'tests')).filter(f => /^test_.*\.js$/.test(f))) {
    if (!testFiles.includes(file)) problems.push(`test file not in the inventory: tests/${file}`);
  }
  for (const file of testFiles) if (!fs.existsSync(path.join(root, 'tests', file))) problems.push(`inventory names a missing test: tests/${file}`);
  const passed = problems.length === 0;
  results.push({ name: 'inventory', passed, exit: passed ? 0 : 1, signal: null, duration_ms: 0, error: passed ? undefined : problems.join('; ') });
  console.log(`${passed ? 'PASS' : 'FAIL'} inventory`);
  if (!passed) console.log(problems.join(String.fromCharCode(10)));
}
const syntaxFiles = new Set([
  manifest.background.service_worker,
  ...manifest.content_scripts.flatMap(entry => entry.js),
  'offscreen.js',
  // runtime scripts by execution context: shared by several contexts (lib/), the service worker (worker/), the offscreen document (offscreen/; its vendor/ is third-party)
  ...['lib', 'worker', 'offscreen'].flatMap(dir => fs.readdirSync(path.join(root, dir)).filter(file => file.endsWith('.js') || file.endsWith('.mjs')).map(file => `${dir}/${file}`)),
  ...fs.readdirSync(path.join(root, 'tools', 'fixtures')).filter(file => file.endsWith('.js')).map(file => `tools/fixtures/${file}`),
  'ui/public/assets/theme-init.js',
  'tools/verify.mjs',
  'tools/generate-toolbar-icons.mjs',
  'tools/package.mjs',
  'tools/minify-release.mjs',
  'tools/release-crx.mjs',
  'tools/release-identity.mjs',
  'tools/release-notes.mjs',
  'tools/store-bundle.mjs',
  'ui/scripts/inline-locales.mjs',
  'ui/scripts/build-locales.mjs',
  'tools/native/extension_http.mjs',
  'tools/native/history_storage.mjs',
  'tools/diagnostics/mv3-storage-acceptance.cjs',
  'tools/diagnostics/header-layout-acceptance.cjs',
  'tools/diagnostics/inline-spa-profile.cjs',
]);
if (!only) for (const file of syntaxFiles) run(`syntax-${file.replaceAll('/', '-')}`, ['--check', file]);

const tests = [
  'test_preview_server.js',
  'test_manifest_injection.js',
  'test_toolbar_badge.js', 'test_author_identity.js', 'test_mv3_storage_recovery.js',
  'test_worker_offscreen.js',
  'test_download_manager.js', 'test_thumbnails.js', 'test_media_search.js', 'test_similar_images.js', 'test_image_convert.js', 'test_image_conversion_staging.js', 'test_ui_workflow.js', 'test_history_improvements.js',
  'test_export_directory.js',
  'test_vk_posting.js', 'test_posting.js', 'test_posting_reuse.js', 'test_posting_selected.js', 'test_posting_ui199.js', 'test_posting_links212.js', 'test_posting_schedule212.js', 'test_posting_photo212.js', 'test_cloud_additions.js', 'test_telegram_channels.js', 'test_cloud_providers.js', 'test_cloud_accounts.js', 'test_cloud_store.js', 'test_cloud_manager.js', 'test_cloud_offscreen.js', 'test_cloud_ui.js', 'test_cloud_recovery.js', 'test_cloud_inline.js', 'test_saving_profiles.js',
  'test_folder_templates.js', 'test_share_links.js',
  'test_statistics.js', 'test_local_data.js', 'test_overview_pulse.js',
  'test_sankaku_original.js',
  'test_post_media.js', 'test_pixiv_saving.js', 'test_pixiv_inline.js', 'test_inline_scope.js', 'test_inline_feedback.js', 'test_copy_bindings.js', 'test_copy_links.js', 'test_vk_inline.js', 'test_provider_routing.js', 'test_social_video.js', 'test_tiktok_controls.js', 'test_instagram_controls.js', 'test_universal_selection.js',
  'test_zerochan_original.js', 'test_pinterest.js',
  'test_suite.js', 'test_animation_duration_policy.js', 'test_gif_worker_limit.js', 'test_gif_decode.js', 'test_context_target_avatar.js', 'test_debug_journal.js',
  'test_media_sources.js', 'test_resolver_metadata.js', 'test_booru_engines.js', 'test_generic_context_boundary.js', 'test_offscreen_resources.js', 'test_reddit_frame_lifecycle.js', 'test_video_frame.js',
  'test_reddit_inline_diagnostic.js', 'test_reddit_inline.js', 'test_redgifs_reinjection.js', 'test_redgifs_selected_target.js', 'test_redgifs_inline.js', 'test_reddit_hls.js',
  'test_first_run.js', 'test_release_check.js', 'test_release_runtime.js', 'test_package.js', 'test_ux_feedback.js', 'test_ux_ui.js', 'test_youtube_sharing.js', 'test_embed_sharing.js', 'test_verify_cli.js', 'test_architecture_guard.js',
];
const uiOnlyTests = ['test_ui_render.js', 'test_notifications.js']; // run by the --ui gates below
if (!only) inventory([...tests, ...uiOnlyTests]);
if (!only) run('shared-content-url-helpers', ['tools/generate-share-links.mjs', '--check']);
if (!only) {
  check('file-size-ratchet', fileSizeRatchet);
  check('core-isolation', coreIsolation);
  check('i18n-sync', i18nSync);
  check('architecture-guard', () => architectureGuard(root));
}
if (only && (!tests.includes(only) || withUi)) {
  console.error('--only must name an existing offline test from the list and cannot be combined with --ui.');
  process.exit(2);
}
for (const file of tests.filter(file => !only || file === only)) {
  // Inline suites include lifecycle waits; VK also covers playback and access-context transitions.
  run(file.slice(0, -3), [`tests/${file}`], { timeout: file === 'test_vk_inline.js' ? 120000 : file === 'test_reddit_inline.js' ? 90000 : file === 'test_package.js' ? 180000 : file === 'test_pixiv_saving.js' || file === 'test_pixiv_inline.js' ? 45000 : 30000 });
}
if (withUi) {
  const ui = path.join(root, 'ui');
  run('ui-typecheck', ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json'], { cwd: ui });
  run('download-contract-types', ['node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--allowJs', '--skipLibCheck', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'bundler', '../tests/download_contracts.types.ts'], { cwd: ui });
  run('ui-render', ['--expose-gc', 'tests/test_ui_render.js'], { timeout: 1200000 }); // The complete VM matrix can exceed 15 minutes; retain every scenario, cleanup check and assertion.
  run('ui-notifications', ['tests/test_notifications.js']);
  run('ui-built', ['scripts/check-built.mjs'], { cwd: ui, timeout: 120000 });
} else {
  console.log('UI typecheck, render and build parity: NOT RUN (use --ui after npm ci --prefix ui).');
}
// Real extension HTTP fixtures and private history migration/delta storage; needs MEDIALATCH_BROWSER and openssl.
if (withNative) run('native-extension-http', ['tools/native/extension_http.mjs', '--require-browser', '--out', path.join(logDir, 'native-extension-http.json')], { timeout: 300000 });
else console.log('Native extension HTTP/cache/Range check: NOT RUN (use --native with MEDIALATCH_BROWSER set).');
fs.writeFileSync(path.join(logDir, only ? `summary-${only}.json` : 'summary.json'), JSON.stringify({
  checked_at: new Date().toISOString(), manifest_version: manifest.version,
  ui_requested: withUi, native_requested: withNative, selected_test: only ?? null, browser_acceptance: 'not-run', results,
}, null, 2) + '\n');
console.log(`${results.filter(r => r.passed).length}/${results.length} checks passed; logs: ${logDir}`);
process.exitCode = results.every(r => r.passed) ? 0 : 1;
