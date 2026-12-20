// Package committed runtime files only. Review and accept the commit before invoking this command.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {checkArchive, readCrx, sha256 as hash, signCrx} from './release-crx.mjs';
import {storeId, storeKey, storeKeySha256} from './release-identity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
const fixed = new Set(['manifest.json', 'background.js', 'offscreen.js', 'offscreen.html', 'LICENSE', 'THIRD_PARTY_NOTICES.txt']);
const runtimeFile = file => !/(?:^|\/)graphify-out\//i.test(file) && (fixed.has(file) || /^content\/(?:content_[a-z_]+|inline\/(?:[a-z_]+|sites\/[a-z_]+))\.js$/.test(file) ||
  (/^(?:lib|worker|offscreen)\/.+\.(?:js|mjs)$/.test(file) && file !== 'lib/i18n_runtime.js' && !/\.local\./.test(file)) || /^(?:lib|offscreen)\/vendor\/.+\/(?:LICENSE|PROVENANCE\.json)$/.test(file) ||
  /^popup\/(?:[^/]+\.html|THIRD_PARTY_NOTICES\.txt|assets\/[^/]+\.(?:js|css|png|svg|woff2?|wasm))$/.test(file) ||
  /^icons\/[^/]+\.png$/.test(file) || /^_locales\/(?:en|ru|ja|zh_CN|ko|es|pt_BR)\/messages\.json$/.test(file));

function handleCrx(args) {
  const [mode, artifactArg, receiptArg, expectedId, pem] = args;
  const signing = mode === '--sign';
  assert(args.length === (signing ? 5 : 4) && /^[a-p]{32}$/.test(expectedId ?? ''),
    'Usage: node tools/package.mjs --sign <CWS.zip> <zip.inventory.json> <pinned-signer-id> <owner.pem> | --verify-crx <signed.crx> <zip.inventory.json> <pinned-signer-id>');
  const artifact = fs.realpathSync(artifactArg);
  const receipt = JSON.parse(fs.readFileSync(receiptArg, 'utf8'));
  assert(receipt.profile === 'chrome-web-store' && receipt.store_extension_id === storeId &&
    receipt.store_public_key_sha256 === storeKeySha256 && /^[a-f0-9]{40}$/.test(receipt.source_commit) &&
    /^[a-f0-9]{64}$/.test(receipt.sha256), 'Expected a canonical Store ZIP inventory');
  const input = fs.readFileSync(artifact);
  if (signing) {
    assert.equal(hash(input), receipt.sha256, 'CWS ZIP does not match its receipt');
    checkArchive(input, receipt);
  }
  const output = signing ? artifact.replace(/\.zip$/i, '.crx') : artifact;
  assert(signing ? output !== artifact : /\.crx$/i.test(output), 'Expected a .zip or .crx artifact');
  if (signing) assert(!fs.existsSync(output) && !fs.existsSync(output + '.provenance.json'), 'CRX or its receipt already exists');
  const bytes = signing ? signCrx(input, pem, expectedId, [fs.realpathSync(root), path.dirname(artifact)]) : input;
  const proof = readCrx(bytes);
  assert.equal(proof.signerId, expectedId, 'CRX signer does not match the pinned signer ID');
  checkArchive(proof.zip, receipt);
  if (signing) {
    assert(proof.zip.equals(input), 'CRX ZIP payload does not match the Store ZIP');
    fs.writeFileSync(output, bytes, {flag: 'wx'});
    try {
      const written = fs.readFileSync(output);
      assert(written.equals(bytes), 'Written CRX differs from verified bytes');
    }
    catch (error) {
      fs.unlinkSync(output);
      throw error;
    }
  }
  const report = {archive: output, bytes: bytes.length, sha256: hash(bytes), source_commit: receipt.source_commit,
    manifest_version: receipt.manifest_version, store_extension_id: storeId, store_public_key_sha256: storeKeySha256,
    signer_extension_id: proof.signerId, signer_public_key_sha256: hash(proof.developerKey), payload_sha256: hash(proof.zip),
    store_zip_sha256: receipt.sha256, exact_zip_payload: hash(proof.zip) === receipt.sha256};
  if (signing) fs.writeFileSync(output + '.provenance.json', JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
  console.log(JSON.stringify(report, null, 2));
}

function packageCommit(args) {
  const check=args[0]==='--check';
  if(check)args.shift();
  assert(args.length<=1 && !args[0]?.startsWith('-'), 'Usage: node tools/package.mjs [--check] [accepted-commit]');
  const source = git('rev-parse', '--verify', '--end-of-options', `${args[0] || 'HEAD'}^{commit}`).toString().trim();
  const entries = git('ls-tree', '-rz', '--full-tree', source).toString().split('\0').filter(Boolean).map(row => {
    const [meta, file] = row.split('\t');
    const [mode, type, blob] = meta.split(' ');
    return { file, mode, type, blob };
  }).filter(entry => runtimeFile(entry.file));
  const files = new Map();
  for (const entry of entries) {
    assert(entry.type === 'blob' && /^100(?:644|755)$/.test(entry.mode), `Runtime must be a regular file: ${entry.file}`);
    files.set(entry.file, git('cat-file', 'blob', entry.blob));
  }
  for (const file of fixed) assert(files.has(file), `Missing runtime file: ${file}`);
  const manifest = JSON.parse(files.get('manifest.json').toString());
  assert(manifest.manifest_version === 3, 'Manifest V3 required');
  assert(manifest.key === undefined || manifest.key === storeKey, 'Wrong Chrome Web Store manifest public key');
  assert(typeof manifest.version === 'string' && /^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(manifest.version) &&
    manifest.version.split('.').every(p => Number(p) <= 65535 && (p === '0' || p[0] !== '0')) &&
    manifest.version.split('.').some(p => Number(p) > 0), 'Invalid manifest version');
  if (manifest.default_locale) {
    const defaultMessages = `_locales/${manifest.default_locale}/messages.json`;
    assert(files.has(defaultMessages), `Missing default locale: ${defaultMessages}`);
    const messages = JSON.parse(files.get(defaultMessages).toString());
    for (const [, key] of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
      assert(typeof messages[key]?.message === 'string' && messages[key].message, `Missing manifest message: ${key}`);
    }
  }
  const references = [manifest.background?.service_worker, manifest.action?.default_popup,
    ...Object.values(manifest.icons || {}), ...Object.values(manifest.action?.default_icon || {}),
    ...(manifest.content_scripts || []).flatMap(item => [...(item.js || []), ...(item.css || [])])];
  for (const file of references) assert(typeof file === 'string' && files.has(file), `Missing manifest reference: ${file}`);
  const worker = files.get(manifest.background.service_worker).toString();
  const telegramAccountAction = 'CLOUD_CONNECT_TELEGRAM_ACCOUNT';
  let hasTelegramAccount = worker.includes(telegramAccountAction);
  for (const call of worker.matchAll(/\bimportScripts\(([^)]*)\)/g)) {
    for (const ref of call[1].matchAll(/['"]([^'"]+)['"]/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(manifest.background.service_worker), ref[1]));
      const script = files.get(target);
      assert(script, `Missing worker import: ${ref[1]}`);
      hasTelegramAccount ||= script.includes(telegramAccountAction);
    }
  }
  assert(['lib/gifenc.js', 'offscreen/gifenc.js'].some(file => files.has(file)), 'Missing bundled dependency: gifenc.js');
  for (const file of ['popup/THIRD_PARTY_NOTICES.txt']) assert(files.has(file), `Missing bundled dependency/notice: ${file}`);
  const offscreen=files.get('offscreen.js').toString();
  const telegramEntry='popup/assets/telegram-account.js';
  assert(!files.has('lib/telegram_app.local.json'), 'Private Telegram app configuration cannot be packaged');
  if(offscreen.includes(telegramEntry) || hasTelegramAccount){
    assert(files.has(telegramEntry), 'Missing Telegram SDK entry: '+telegramEntry);
    assert(offscreen.includes(telegramEntry), 'Missing Telegram SDK reference in offscreen.js');
    const entry=files.get(telegramEntry).toString();
    const wasm=[...new Set(entry.match(/mtcute(?:-simd)?-[A-Za-z0-9_-]+\.wasm/g) || [])];
    assert(wasm.some(name=>name.startsWith('mtcute-simd-')) && wasm.some(name=>!name.startsWith('mtcute-simd-')), 'Telegram SDK must reference standard and SIMD WASM assets');
    for(const name of wasm){
      const asset=files.get('popup/assets/'+name);
      assert(asset, 'Missing Telegram WASM asset: '+name);
      assert(WebAssembly.validate(asset), 'Invalid Telegram WASM asset: '+name);
    }
    const policy=Object.fromEntries(String(manifest.content_security_policy?.extension_pages || '').split(';').map(rule=>rule.trim().split(/\s+/)).filter(([name])=>name).map(([name,...values])=>[name,values]));
    assert(policy['script-src']?.includes("'self'") && policy['script-src'].includes("'wasm-unsafe-eval'") &&
      policy['script-src'].every(value=>["'self'","'wasm-unsafe-eval'"].includes(value)) && policy['object-src']?.includes("'self'"),
      'Telegram SDK requires extension-pages CSP with local scripts and wasm-unsafe-eval');
  }
  if(offscreen.includes('offscreen/mega_worker.mjs'))assert(files.has('offscreen/mega_worker.mjs'),'Missing MEGA module Worker');
  for (const [file, bytes] of files) {
    if (/\.(?:js|mjs)$/.test(file)) {
      const script = bytes.toString();
      // Local ESM specifiers include Vite chunks and vendored module Workers.
      for(const match of script.matchAll(/\b(?:from\s*|import\s*)(['"])(\.{1,2}\/[^'"\s]+)\1/g)){
        const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),match[2].split(/[?#]/)[0]));
        assert(files.has(target), 'Missing static import: '+target);
      }
      for(const match of script.matchAll(/new URL\(\s*(['"])(\.{1,2}\/[^'"\s]+\.(?:m?js|wasm))\1\s*,\s*import\.meta\.url/g)){
        const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),match[2]));
        assert(files.has(target), 'Missing module asset: '+target);
      }
      for (const match of script.matchAll(/\bimport\s*\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)) {
        const ref=match[2].split(/[?#]/)[0];
        if(!/\.(?:m?js|json|wasm|css)$/.test(ref))continue;
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file),ref));
        assert(files.has(target), `Missing dynamic import: ${target}`);
      }
      for (const match of script.matchAll(/\bimport\s*\(\s*chrome\.runtime\.getURL\(\s*(['"])([^'"]+)\1\s*\)\s*\)/g)) {
        const target = match[2].split(/[?#]/)[0];
        assert(files.has(target), `Missing dynamic import: ${target}`);
      }
    }
    if (file.endsWith('.html')) {
      for (const match of bytes.toString().matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi)) {
        const ref = match[1] ?? match[2] ?? match[3];
        if (/^(?:https?:|#)/.test(ref)) continue;
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), ref.split(/[?#]/)[0]));
        assert(files.has(target), `Missing page reference: ${file} -> ${ref}`);
      }
    }
  }
  const names = [...files.keys()].sort();
  // git archive can omit a whole directory or rewrite blobs despite the explicit file list.
  const attributePaths = new Set(names);
  for (const file of names) for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) attributePaths.add(dir + '/');
  const attributes = git('check-attr', '--source=' + source, '-z', 'export-ignore', 'export-subst', '--', ...attributePaths).toString().split('\0');
  for (let i = 0; i < attributes.length - 1; i += 3) {
    assert(['unspecified', 'unset'].includes(attributes[i + 2]), `Runtime archive attribute ${attributes[i + 1]} on ${attributes[i]}`);
  }
  if(check){
    console.log(JSON.stringify({source_commit:source,manifest_version:manifest.version,files:names.length,validated:true}));
    return;
  }
  const name = `MediaLatch-${manifest.version}-${source.slice(0, 12)}`;
  const directory = path.join(root, 'local-notes', 'releases');
  fs.mkdirSync(directory, { recursive: true });
  const archive = path.join(directory, name + '.zip');
  // Archive committed bytes even when the user's Windows checkout converts text to CRLF.
  const bytes = git('-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=zip', source, '--', ...names);
  const archiveHash = hash(bytes);
  const metadata = {
    source_commit: source, manifest_version: manifest.version, archive: path.basename(archive), sha256: archiveHash,
    browser_acceptance: 'not-established-by-packaging',
    files: names.map(file => ({ path: file, bytes: files.get(file).length, sha256: hash(files.get(file)) })),
  };
  checkArchive(bytes, metadata);
  if (fs.existsSync(archive)) assert(fs.readFileSync(archive).equals(bytes), 'Existing ZIP differs from the verified archive');
  else fs.writeFileSync(archive, bytes, {flag: 'wx'});
  fs.writeFileSync(path.join(directory, name + '.json'), JSON.stringify(metadata, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, name + '.sha256'), `${archiveHash}  ${path.basename(archive)}\n`);
  console.log(JSON.stringify({ archive, source_commit: source, manifest_version: manifest.version, bytes: bytes.length, sha256: archiveHash, files: names.length }, null, 2));
}

try {
  const args = process.argv.slice(2);
  if (['--sign', '--verify-crx'].includes(args[0])) handleCrx(args);
  else packageCommit(args);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
