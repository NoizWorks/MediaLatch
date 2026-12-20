// Offline packaging regression: committed bytes, manifest references and exclusion of local/development material.
const REPO_ROOT = require('node:path').resolve(__dirname, '..');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { inflateRawSync } = require('node:zlib');
const { execFileSync, spawnSync } = require('node:child_process');
const { checkArchive, readCrx, signCrx, extensionId } = require('../tools/release-crx.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'image-saver-package-test-'));
const write = (file, body) => { const dest = path.join(root, file); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, body); };
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' }).toString().trim();
const sha = body => crypto.createHash('sha256').update(body).digest('hex');
function zipFile(bytes, filename) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert(end >= 0, 'ZIP directory is present');
  let cursor = bytes.readUInt32LE(end + 16);
  while (bytes.readUInt32LE(cursor) === 0x02014b50) {
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString();
    if (name === filename) {
      const local = bytes.readUInt32LE(cursor + 42);
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const body = bytes.subarray(start, start + bytes.readUInt32LE(cursor + 20));
      const method = bytes.readUInt16LE(cursor + 10);
      assert(method === 0 || method === 8, 'ZIP compression is supported');
      return method === 8 ? inflateRawSync(body) : body;
    }
    cursor += 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
  }
  assert.fail('Missing ZIP entry: ' + filename);
}
function checkStoreWorkerImports() {
  const { combineStoreScripts, removeBundledInputs } = require('../tools/store-bundle.mjs');
  const fixture = worker => new Map(Object.entries({
    'manifest.json': JSON.stringify({oauth2:{scopes:['https://www.googleapis.com/auth/drive.file']}}),
    'background.js': worker,
    'lib/cloud_config.js': fs.readFileSync(path.join(REPO_ROOT, 'lib/cloud_config.js'), 'utf8'),
    'worker/first.js': 'const first = 1;',
    'worker/second.js': 'const second = first + 1;',
    'offscreen.html': '<script src="worker/first.js"></script>\n<script src="offscreen.js"></script>',
    'offscreen.js': 'void first;',
  }).map(([name, source]) => [name, {after:Buffer.from(source)}]));
  const loader = "if (typeof importScripts === 'function') { importScripts('lib/cloud_config.js'); }\n";
  const files = fixture(loader + "importScripts('worker/first.js', 'worker/second.js');");
  const {absorbed} = combineStoreScripts(files);
  assert.match(files.get('background.js').after.toString(), /const first = 1;[\s;]+const second = first \+ 1;/);
  removeBundledInputs(files, absorbed);
  assert(!files.has('worker/first.js') && !files.has('worker/second.js'));
  assert.throws(() => combineStoreScripts(fixture(loader + "importScripts('worker/first.js', path);")), /Expected a literal worker path/);
  console.log('PASS Store bundler preserves order for grouped literal worker imports');
}
try {
  const storeDependencies = ['rolldown', 'postcss'].every(name => fs.existsSync(path.join(REPO_ROOT, 'ui/node_modules', name, 'package.json')));
  if (storeDependencies) checkStoreWorkerImports();
  else console.log('SKIP Store bundler fixture (UI dependencies are not installed)');
  git('init', '-q');
  for (const file of ['package.mjs', 'release-crx.mjs', 'release-identity.mjs', 'store-zip.py']) {
    write('tools/' + file, fs.readFileSync(path.join(REPO_ROOT, 'tools', file)));
  }
  const inlineModules = require('./helpers/inline.cjs').files('all').slice(1);
  const noticeScripts = ['lib/notice_renderer.js', 'content/content_notifications.js'];
  const frameScripts = ['lib/video_frame_capture.js','lib/video_frame_files.js','worker/video_frame_commands.js','content/inline/video_frame.js'];
  const manifest = { manifest_version: 3, version: '2.0.0.25', default_locale: 'en', description: '__MSG_extensionDescription__', background: { service_worker: 'background.js' },
    action: { default_popup: 'popup/quick.html' }, icons: { 128: 'icons/128.png' }, content_scripts: [{ js: ['lib/i18n.js', 'content/content_x.js', ...noticeScripts, ...inlineModules, frameScripts[3]] }] };
  write('manifest.json', JSON.stringify(manifest));
  const locales = ['en', 'ru', 'ja', 'zh_CN', 'ko', 'es', 'pt_BR'];
  for (const lang of locales) write(`_locales/${lang}/messages.json`, JSON.stringify({ extensionDescription: { message: 'Locale fixture: ' + lang } }));
  write('worker/media_format.js', '// worker module');
  write('graphify-out/GRAPH_REPORT.md', 'local graph');
  write('worker/graphify-out/graph.js', 'nested local graph');
  write('tests/test_example.js', '// development check');
  write('lib/i18n_runtime.js', '// locale build template');
  write('lib/locales/en.json', '{}');
  write('lib/telegram_app.local.json', JSON.stringify({apiId:12345678,apiHash:'a'.repeat(32)}));
  for (const file of ['background.js', 'content/content_x.js', 'offscreen.js', 'LICENSE', 'THIRD_PARTY_NOTICES.txt', 'offscreen/gifenc.js', 'lib/i18n.js',
    'popup/THIRD_PARTY_NOTICES.txt', 'popup/assets/app.js', 'icons/128.png']) write(file, 'committed');
  for (const file of [...noticeScripts, ...inlineModules, ...frameScripts]) write(file, '(() => {})();');
  write('background.js', "importScripts('worker/media_format.js');\n// committed\n// second line\n" + `importScripts(${frameScripts.slice(0,3).map(JSON.stringify).join(', ')});\n`);
  write('offscreen.html', '<script src="lib/video_frame_files.js"></script><script src="offscreen.js"></script>');
  write('popup/quick.html', '<script src="./assets/app.js"></script>');
  for (const file of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'local-notes/secret.txt', 'recovery/old.js', 'ui/src/dev.tsx', 'test_example.js']) write(file, 'local/development');
  git('add', '.');
  git('add', '-f', 'lib/telegram_app.local.json', 'graphify-out/GRAPH_REPORT.md', 'worker/graphify-out/graph.js');
  git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Fixture');
  const source = git('rev-parse', 'HEAD');
  git('config', 'core.autocrlf', 'true');
  write('background.js', 'dirty working bytes');
  write('icons/private.png', 'uncommitted');
  const run = (ref = 'HEAD') => spawnSync(process.execPath, ['tools/package.mjs', ref], { cwd: root, encoding: 'utf8' });
  const ok = run(); assert.equal(ok.status, 0, ok.stderr);
  const output = JSON.parse(ok.stdout);
  assert.equal(path.basename(output.archive), `MediaLatch-${manifest.version}-${source.slice(0, 12)}.zip`);
  const metadata = JSON.parse(fs.readFileSync(output.archive.replace(/\.zip$/, '.json')));
  assert.equal(metadata.source_commit, source);
  assert.equal(metadata.sha256, sha(fs.readFileSync(output.archive)));
  const entries = metadata.files.map(f => f.path);
  assert(entries.includes('manifest.json') && entries.includes('offscreen/gifenc.js'));
  for (const file of frameScripts) assert(entries.includes(file), file);
  assert(entries.includes('lib/i18n.js'), 'the interface catalogue referenced by the manifest ships in the runtime ZIP');
  assert(!entries.includes('lib/i18n_runtime.js') && !entries.includes('lib/locales/en.json'), 'locale build sources do not ship');
  assert(locales.every(lang => entries.includes(`_locales/${lang}/messages.json`)), 'all seven browser description locales ship');
  assert(entries.includes('content/content_x.js') && entries.includes('worker/media_format.js'), 'relocated scripts and worker imports ship');
  for (const file of [...noticeScripts, ...inlineModules]) assert(entries.includes(file), file + ' ships in the runtime ZIP');
  assert(!entries.includes('tests/test_example.js'), 'test directory is excluded');
  assert(!entries.some(f => f.includes('graphify-out/')), 'graph output is excluded even if committed under a runtime path');
  assert(!entries.includes('lib/telegram_app.local.json'), 'private Telegram config is excluded even if committed');
  assert(!entries.some(f => /AGENTS|CLAUDE|GEMINI|local-notes|recovery|^ui\/|^test_|private\.png/.test(f)));
  const zip = fs.readFileSync(output.archive);
  const python = process.env.MEDIALATCH_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const makeZip = 'import io, sys, zipfile\nb=io.BytesIO()\nwith zipfile.ZipFile(b,"w") as z: z.writestr(sys.argv[1], "fixture")\nsys.stdout.buffer.write(b.getvalue())';
  for (const name of ['private.PEM', 'a/private.key', 'a/app.map', '.envrc', 'a/local-notes/', 'tests/a.js',
    'a/tools/x.js', 'docs/', 'ui/src/x.js', '.agents/', '.codex/config.toml', 'AGENTS.md', 'GEMINI.md', 'DESIGN.md', 'changelog.MD', 'worker/Graphify-Out/graph.js']) {
    const malformed = execFileSync(python, ['-c', makeZip, name]);
    assert.throws(() => checkArchive(malformed, {files: [{path: name, bytes: 7, sha256: sha('fixture')}]}), /Unexpected development file/, name);
  }
  const incompleteStore = execFileSync(python, ['-c', makeZip, 'icons/128.png']);
  assert.throws(() => checkArchive(incompleteStore, {
    profile:'chrome-web-store', files:[{path:'icons/128.png', bytes:7, sha256:sha('fixture')}],
  }), /Store inventory must include the manifest and licences/);
  const signing = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
  const signerId = extensionId(signing.publicKey.export({format: 'der', type: 'spki'}));
  const pem = path.join(root, 'fixture.pem');
  fs.writeFileSync(pem, signing.privateKey.export({format: 'pem', type: 'pkcs8'}));
  assert.throws(() => signCrx(zip, pem, 'a'.repeat(32), []), /pinned signer ID/);
  assert.throws(() => signCrx(zip, pem, signerId, [root]), /outside the source and artifact directories/);
  const crx = signCrx(zip, pem, signerId, []);
  const proof = readCrx(crx);
  assert.equal(proof.signerId, signerId);
  assert.deepEqual(proof.zip, zip);
  checkArchive(proof.zip, metadata);
  crx[crx.length - 1] ^= 1;
  assert.throws(() => readCrx(crx), /Invalid CRX3 signature/);
  for (const entry of metadata.files) {
    const committed = execFileSync('git', ['cat-file', 'blob', source + ':' + entry.path], { cwd: root });
    const packaged = zipFile(zip, entry.path);
    assert.deepEqual(packaged, committed, entry.path + ': archive preserves committed bytes under autocrlf=true');
    assert.equal(entry.sha256, sha(packaged));
    assert.equal(entry.bytes, packaged.length);
  }
  // Archive attributes must not silently omit or rewrite files listed in the provenance.
  for (const [target, attribute] of [['offscreen.js', 'export-ignore'], ['popup', 'export-ignore'], ['popup/', 'export-ignore'], ['popup/assets/', 'export-ignore'], ['background.js', 'export-subst']]) {
    write('.gitattributes', `${target} ${attribute}\n`);
    git('add', '.gitattributes'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', `Archive attribute ${attribute} on ${target}`);
    const attributedSource = git('rev-parse', 'HEAD'), rejected = run(attributedSource);
    assert.equal(rejected.status, 1, `${target}: unsafe archive attribute must fail before packaging`);
    assert.match(rejected.stderr, /Runtime archive attribute/);
    assert(!fs.existsSync(path.join(root, 'local-notes/releases', `MediaLatch-${manifest.version}-${attributedSource.slice(0,12)}.zip`)), 'no invalid release ZIP is produced');
  }
  // The archive reads the selected commit, not dirty .gitattributes in the working tree.
  write('.gitattributes', '* export-ignore\n');
  assert.equal(run(source).status, 0, 'dirty archive attributes cannot replace selected-commit attributes');
  write('.git/info/attributes', 'icons/128.png export-ignore\n');
  const localAttribute = run(source);
  assert.equal(localAttribute.status, 1, 'local Git archive overrides are checked too');
  assert.match(localAttribute.stderr, /Runtime archive attribute/);
  write('.git/info/attributes', '');
  write('.gitattributes', '* text=auto\n');
  git('add', '.gitattributes'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Restore archive attributes');
  // A valid working copy must not hide missing locale data in the selected commit.
  write('_locales/en/messages.json', '{}');
  git('add', '_locales/en/messages.json'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Missing manifest message');
  const missingMessage = run(); assert.equal(missingMessage.status, 1); assert.match(missingMessage.stderr, /Missing manifest message: extensionDescription/);
  write('_locales/en/messages.json', JSON.stringify({ extensionDescription: { message: 'Restored description.' } }));
  git('add', '_locales/en/messages.json'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Restore message');
  manifest.default_locale = 'fr'; write('manifest.json', JSON.stringify(manifest));
  git('add', 'manifest.json'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Missing default locale');
  const missingLocale = run(); assert.equal(missingLocale.status, 1); assert.match(missingLocale.stderr, /Missing default locale: _locales\/fr\/messages.json/);
  manifest.default_locale = 'en'; write('manifest.json', JSON.stringify(manifest));
  git('add', 'manifest.json'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Restore default locale');
  // The accepted-commit API must also rebuild the pre-refactor encoder/vendor layout.
  for (const file of ['LICENSE', 'PROVENANCE.json', 'mp4box.all.js']) write('lib/vendor/mp4box/2.4.1/' + file, 'legacy-' + file);
  fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
  fs.renameSync(path.join(root, 'offscreen/gifenc.js'), path.join(root, 'lib/gifenc.js'));
  write('background.js', "importScripts('worker/media_format.js');\n");
  write('offscreen.html', '<script src="lib/gifenc.js"></script><script src="offscreen.js"></script>');
  git('add', '-A'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Legacy runtime layout fixture');
  const legacySource = git('rev-parse', 'HEAD');
  // Dirty files deliberately point at the other layout: only the requested commit may decide.
  write('offscreen.html', '<script src="offscreen/gifenc.js"></script>');
  const legacy = run(legacySource); assert.equal(legacy.status, 0, legacy.stderr);
  const legacyOutput = JSON.parse(legacy.stdout);
  const legacyMetadata = JSON.parse(fs.readFileSync(legacyOutput.archive.replace(/\.zip$/, '.json')));
  const legacyZip = fs.readFileSync(legacyOutput.archive);
  for (const file of ['lib/gifenc.js', 'lib/vendor/mp4box/2.4.1/LICENSE', 'lib/vendor/mp4box/2.4.1/PROVENANCE.json', 'lib/vendor/mp4box/2.4.1/mp4box.all.js']) {
    assert(legacyMetadata.files.some(f => f.path === file), file + ' ships from the selected legacy commit');
    assert.deepEqual(zipFile(legacyZip, file), execFileSync('git', ['cat-file', 'blob', legacySource + ':' + file], { cwd: root }));
  }
  assert.equal(run(source).status, 0, 'explicit modern commit still packages from the legacy working tree');
  write('background.js', "importScripts('lib/missing.js');\n");
  git('add', 'background.js'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Missing worker module');
  const missingModule = run(); assert.equal(missingModule.status, 1); assert.match(missingModule.stderr, /Missing worker import: lib\/missing\.js/);
  write('background.js', "importScripts('worker/media_format.js');\n");
  // A manifest reference absent from the admitted commit must fail before producing a package.
  manifest.icons[128] = 'icons/missing.png'; write('manifest.json', JSON.stringify(manifest));
  git('add', 'manifest.json', 'background.js'); git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Missing icon');
  const bad = run(); assert.equal(bad.status, 1); assert.match(bad.stderr, /Missing manifest reference: icons\/missing.png/);
  // A syntactically valid archive is not usable when deferred dependencies or the manifest are invalid.
  const missed = [];
  const packageCase = (name, alter, error, expected = 1) => {
    manifest.icons[128] = 'icons/128.png'; manifest.version = '2.0.0.25';
    write('background.js', "importScripts('worker/media_format.js');\n");
    write('offscreen.js', '// offscreen entry');
    write('offscreen/module.mjs', 'export const ready = true;');
    write('offscreen.html', '<script src="lib/gifenc.js"></script><script src="offscreen.js"></script>');
    alter(); write('manifest.json', JSON.stringify(manifest));
    git('add', 'manifest.json', 'background.js', 'offscreen.js', 'offscreen.html', 'offscreen/module.mjs');
    git('-c', 'user.name=Package test', '-c', 'user.email=test@localhost', 'commit', '-qm', name);
    const result = run();
    if (result.status !== expected || (expected === 1 && !error.test(result.stderr))) missed.push(`${name}: status=${result.status} ${result.stderr}`);
    else if (expected === 1) {
      const ref = git('rev-parse', 'HEAD');
      assert(!fs.existsSync(path.join(root, 'local-notes/releases', `MediaLatch-${manifest.version}-${ref.slice(0,12)}.zip`)), name + ': rejected before archive creation');
    }
  };
  packageCase('Missing dynamic HLS module', () => write('offscreen.js', "const load = () => import(chrome.runtime.getURL('offscreen/reddit_hls.mjs'));"), /Missing dynamic import: offscreen\/reddit_hls\.mjs/);
  packageCase('Missing nested dynamic dependency', () => {
    write('offscreen.js', "const load = () => import(chrome.runtime.getURL('offscreen/module.mjs'));");
    write('offscreen/module.mjs', "export const load = () => import('./vendor/missing.mjs');");
  }, /Missing dynamic import: offscreen\/vendor\/missing\.mjs/);
  for (const html of ["<script src='missing-script.js'></script>", '<script SRC = "missing-script.js"></script>', '<script src=missing-script.js></script>']) {
    packageCase('Missing HTML dependency ' + html, () => write('offscreen.html', html), /Missing page reference: offscreen\.html -> missing-script\.js/);
  }
  for (const version of ['0', '0.0.0.0']) packageCase('Invalid zero version ' + version, () => { manifest.version = version; }, /Invalid manifest version/);
  packageCase('Present deferred module', () => write('offscreen.js', "const load = () => import(chrome.runtime.getURL('offscreen/module.mjs'));"), null, 0);
  for (const html of ["<script src='offscreen.js'></script>", '<script SRC = "offscreen.js"></script>', '<script src=offscreen.js></script>']) {
    packageCase('Present HTML dependency ' + html, () => write('offscreen.html', html), null, 0);
  }
  for (const html of ["<div data-src='pending-preview.jpg'></div>", '<div data-src=pending-preview.jpg></div>', "<div data-href='future.html'></div>", '<div data-href=future.html></div>']) {
    packageCase('Custom attributes are not resource references ' + html, () => write('offscreen.html', '<script src="offscreen.js"></script>' + html), null, 0);
  }
  packageCase('Empty navigation href is not a missing file', () => write('offscreen.html', '<script src="offscreen.js"></script><a href="">Refresh</a>'), null, 0);
  for (const version of ['0.0.0.1', '65535.65535.0.1']) packageCase('Valid edge version ' + version, () => { manifest.version = version; }, null, 0);
  packageCase('Missing static Worker dependency',()=>write('offscreen/module.mjs',`import {run} from './missing-worker.mjs';`),/Missing static import: offscreen\/missing-worker\.mjs/);
  const telegramEntry='popup/assets/telegram-account.js',wasm=Buffer.from('0061736d01000000','hex');
  const sdk=()=>{
    write('worker/telegram_commands.js', "const action = 'CLOUD_CONNECT_TELEGRAM_ACCOUNT';");
    write('background.js', "importScripts('worker/telegram_commands.js');");
    git('add', 'worker/telegram_commands.js');
    write('offscreen.js',`const sdk=()=>import(chrome.runtime.getURL('${telegramEntry}'));`);
    manifest.content_security_policy={extension_pages:"script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"};
  };
  packageCase('Missing Telegram SDK entry',sdk,/Missing Telegram SDK entry/);
  write(telegramEntry,`const a='mtcute-Test.wasm',b='mtcute-simd-Test.wasm';`);
  write('popup/assets/mtcute-Test.wasm',wasm);
  git('add',telegramEntry,'popup/assets/mtcute-Test.wasm');
  packageCase('Missing Telegram SIMD WASM',sdk,/Missing Telegram WASM asset: mtcute-simd-Test.wasm/);
  write('popup/assets/mtcute-simd-Test.wasm','not wasm');git('add','popup/assets/mtcute-simd-Test.wasm');
  packageCase('Invalid Telegram SIMD WASM',sdk,/Invalid Telegram WASM asset/);
  write('popup/assets/mtcute-simd-Test.wasm',wasm);git('add','popup/assets/mtcute-simd-Test.wasm');
  packageCase('Missing WASM CSP',()=>{sdk();manifest.content_security_policy.extension_pages="script-src 'self'; object-src 'self'";},/requires extension-pages CSP/);
  packageCase('Missing Telegram SDK reference',()=>{sdk();write('offscreen.js','// SDK reference absent');},/Missing Telegram SDK reference/);
  packageCase('Complete Telegram runtime with user-supplied credentials',sdk,null,0);
  const validated=spawnSync(process.execPath,['tools/package.mjs','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(validated.status,0,validated.stderr);assert.equal(JSON.parse(validated.stdout).validated,true);
  assert.deepEqual(missed, [], 'all release input defects are refused: ' + missed.join('; '));
  console.log('PASS package uses committed bytes, verifies hashes/references and excludes local material');
} finally {
  // The only removed directory is the fixture created above under the system temporary directory.
  assert(path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('image-saver-package-test-'));
  fs.rmSync(root, { recursive: true, force: true });
}
