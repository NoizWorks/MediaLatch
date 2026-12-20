// Isolated-profile CSP fixture. Not a runtime/package entry point and never contacts a provider.
import { encrypt, decrypt } from '../../lib/vendor/megajs/mega.mjs';
const collect = stream => new Promise((resolve, reject) => {
  const chunks = []; stream.on('data', v => chunks.push(...v)); stream.on('error', reject);
  stream.on('end', () => resolve(new Uint8Array(chunks)));
});
try {
  const source = new TextEncoder().encode('exact original bytes'), enc = encrypt(new Uint8Array(24).fill(9));
  const encrypted = collect(enc); enc.end(source); const bytes = await encrypted;
  const dec = decrypt(enc.key), decrypted = collect(dec); dec.end(bytes);
  if (new TextDecoder().decode(await decrypted) !== 'exact original bytes') throw Error('crypto mismatch');
  bytes[0] ^= 1;
  const bad = decrypt(enc.key), rejected = collect(bad); bad.end(bytes);
  let refused = false; try { await rejected; } catch { refused = true; }
  if (!refused) throw Error('tamper accepted');
  self.postMessage({ ok: true });
} catch (e) { self.postMessage({ ok: false, error: String(e.message) }); }
