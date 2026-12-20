// Sets (or clears) the PUBLIC OAuth application identifiers of the cloud destinations. Public client IDs only: this tool refuses anything that is not
// shaped like one, never reads a secret or a key, and never touches a user's credentials. See docs/CLOUD.md.
//   node tools/configure_cloud.mjs --check
//   node tools/configure_cloud.mjs --google-client-id 123456-abc.apps.googleusercontent.com --yandex-client-id 0123456789abcdef0123456789abcdef
//   node tools/configure_cloud.mjs --clear-google --clear-yandex
//   node tools/configure_cloud.mjs --google-web-extension-id <extension-id> --google-web-client-id <public-web-client-id>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'manifest.json'), configPath = path.join(root, 'lib', 'cloud_config.js');
const GOOGLE = /^[0-9]{6,}-[a-z0-9]{8,}\.apps\.googleusercontent\.com$/, YANDEX = /^[0-9a-f]{32}$/, EXTENSION = /^[a-p]{32}$/;
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const args = process.argv.slice(2);
const value = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const known = new Set(['--check', '--google-client-id', '--google-web-client-id', '--google-web-extension-id', '--yandex-client-id', '--clear-google', '--clear-google-web', '--clear-yandex']);
const fail = message => { console.error('configure_cloud: ' + message); process.exit(2); };
for (const a of args) if (a.startsWith('--') && !known.has(a)) fail('unknown option ' + a);

const manifestText = fs.readFileSync(manifestPath, 'utf8'), manifest = JSON.parse(manifestText);
const eol = manifestText.includes('\r\n') ? '\r\n' : '\n', finalEol = /\r?\n$/.test(manifestText) ? eol : '';
let config = fs.readFileSync(configPath, 'utf8');
const currentYandex = /yandexClientId:'([^']*)'/.exec(config)?.[1];
const currentWeb = /googleWebClientId:'([^']*)'/.exec(config)?.[1];
if (currentYandex === undefined || currentWeb === undefined) fail('lib/cloud_config.js has an unexpected shape');
const webIdsPattern = /googleWebClientIds\s*:\s*(\{[^}]*\})/;
const webIdsMatch = webIdsPattern.exec(config);
if (/\bgoogleWebClientIds\s*:/.test(config) && !webIdsMatch) fail('the extension-specific Google Web client configuration must be a plain JSON object');
let webIds = {};
try { if (webIdsMatch) webIds = JSON.parse(webIdsMatch[1]); } catch { fail('the extension-specific Google Web client configuration is malformed'); }
if (!webIds || typeof webIds !== 'object' || Array.isArray(webIds) || Object.entries(webIds).some(([id, client]) => !EXTENSION.test(id) || typeof client !== 'string' || !GOOGLE.test(client))) fail('extension-specific Google Web clients must use valid extension IDs and public client IDs');

const google = value('--google-client-id'), web = value('--google-web-client-id'), extension = value('--google-web-extension-id'), yandex = value('--yandex-client-id');
if (args.includes('--google-client-id') && !GOOGLE.test(google || '')) fail('the Google client ID must look like 123456789-abcdefgh.apps.googleusercontent.com (a public OAuth client ID, never a secret)');
if (args.includes('--google-web-client-id') && !GOOGLE.test(web || '')) fail('the Google web client ID must be a public .apps.googleusercontent.com OAuth client ID');
if (args.includes('--google-web-extension-id') && (!EXTENSION.test(extension || '') || (!web && !args.includes('--clear-google-web')))) fail('--google-web-extension-id needs a 32-letter extension ID and --google-web-client-id or --clear-google-web');
if (args.includes('--yandex-client-id') && !YANDEX.test(yandex || '')) fail('the Yandex client ID must be 32 lowercase hexadecimal characters (the public ID, never the password/secret)');

let changed = false;
if (google) { manifest.oauth2 = { client_id: google, scopes: [DRIVE_FILE] }; changed = true; }
if (args.includes('--clear-google') && manifest.oauth2) { delete manifest.oauth2; changed = true; }
if (web) { if (extension) webIds[extension] = web; else config = config.replace(/googleWebClientId:'[^']*'/, `googleWebClientId:'${web}'`); changed = true; }
if (args.includes('--clear-google-web')) { if (extension) delete webIds[extension]; else { webIds = {}; config = config.replace(/googleWebClientId:'[^']*'/, "googleWebClientId:''"); } changed = true; }
if (yandex) { config = config.replace(/yandexClientId:'[^']*'/, `yandexClientId:'${yandex}'`); changed = true; }
if (args.includes('--clear-yandex')) { config = config.replace(/yandexClientId:'[^']*'/, "yandexClientId:''"); changed = true; }
if (webIdsPattern.test(config)) config = config.replace(webIdsPattern, `googleWebClientIds:${JSON.stringify(webIds)}`);
else if (Object.keys(webIds).length) config = config.replace('googleWebClientId:', `googleWebClientIds:${JSON.stringify(webIds)},\n    googleWebClientId:`);

if (changed) {
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2).replace(/\n/g, eol) + finalEol);
  fs.writeFileSync(configPath, config);
}
const state = { google: manifest.oauth2?.client_id || '', web: /googleWebClientId:'([^']*)'/.exec(config)[1], yandex: /yandexClientId:'([^']*)'/.exec(config)[1] };
const bad = (state.google && !GOOGLE.test(state.google)) || (state.web && !GOOGLE.test(state.web)) || (state.yandex && !YANDEX.test(state.yandex)) || (manifest.oauth2 && !(manifest.oauth2.scopes || []).includes(DRIVE_FILE));
console.log(`Google OAuth client ID: ${state.google || '(not configured)'}`);
console.log(`Google Web OAuth client ID: ${state.web || '(not configured; native Chrome identity)'}`);
for (const [id, client] of Object.entries(webIds)) console.log(`Google Web OAuth client ID for ${id}: ${client}`);
console.log(`Yandex OAuth client ID: ${state.yandex || '(not configured)'}`);
console.log('The access-token connection does not depend on either value.');
if (bad) fail('a configured value is malformed');
