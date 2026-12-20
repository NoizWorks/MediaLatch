import assert from 'node:assert/strict';
import {createHash, createPrivateKey, createPublicKey, sign, verify} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const idBytes = key => Buffer.from(sha256(key).slice(0, 32), 'hex');
export const extensionId = key => idBytes(key).toString('hex').replace(/./g, digit => 'abcdefghijklmnop'[parseInt(digit, 16)]);

export function checkArchive(bytes, inventory) {
  const python = process.env.MEDIALATCH_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const checker = fileURLToPath(new URL('./store-zip.py', import.meta.url));
  const result = spawnSync(python, [checker, '--check'], {
    encoding: 'utf8', input: JSON.stringify({archive: bytes.toString('base64'), inventory}),
  });
  assert(result.status === 0, `Release Sterility Gate failed: ${result.error?.message || result.stderr.trim()}`);
}

const magic = Buffer.from('Cr24');
const context = Buffer.from('CRX3 SignedData\0');
const uint32 = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
function varint(value) {
  const bytes = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  return Buffer.from([...bytes, value]);
}
const field = (tag, bytes) => Buffer.concat([varint(tag * 8 + 2), varint(bytes.length), bytes]);
const signedBytes = (data, zip) => Buffer.concat([context, uint32(data.length), data, zip]);

// CRX3 uses length-delimited protobuf fields for its proofs and signed header.
function fields(bytes) {
  let offset = 0;
  const integer = () => {
    let value = 0;
    for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
      const next = bytes[offset++];
      value += (next & 127) * 2 ** shift;
      if (next < 128 && value <= 0xffffffff) return value;
    }
    throw Error('Invalid CRX header varint');
  };
  const items = [];
  while (offset < bytes.length) {
    const tag = integer();
    assert(tag % 8 === 2 && tag >= 8, 'Invalid CRX header field');
    const length = integer();
    assert(length <= bytes.length - offset, 'Truncated CRX header field');
    items.push([tag >>> 3, bytes.subarray(offset, offset + length)]);
    offset += length;
  }
  return items;
}

export function readCrx(bytes) {
  assert(bytes.length > 12 && bytes.subarray(0, 4).equals(magic) && bytes.readUInt32LE(4) === 3, 'Expected CRX3');
  const size = bytes.readUInt32LE(8);
  assert(size <= 1024 * 1024 && size < bytes.length - 12, 'Invalid CRX3 header size');
  const header = fields(bytes.subarray(12, 12 + size));
  const signed = header.filter(([tag]) => tag === 10000);
  assert(signed.length === 1, 'Expected one CRX3 signed header');
  const data = signed[0][1], id = fields(data);
  assert(id.length === 1 && id[0][0] === 1 && id[0][1].length === 16, 'Invalid signed CRX Extension ID');
  const zip = bytes.subarray(12 + size);
  const proofs = header.filter(([tag]) => tag === 2 || tag === 3);
  let developerKey;
  for (const [tag, proof] of proofs) {
    const items = fields(proof), [key, signature] = [1, 2].map(number => items.filter(([name]) => name === number));
    assert(key.length === 1 && signature.length === 1 && items.length === 2, 'Invalid CRX3 key proof');
    const der = key[0][1];
    const publicKey = createPublicKey({key: der, format: 'der', type: 'spki'});
    assert(publicKey.asymmetricKeyType === (tag === 2 ? 'rsa' : 'ec') &&
      verify('sha256', signedBytes(data, zip), publicKey, signature[0][1]), 'Invalid CRX3 signature');
    if (id[0][1].equals(idBytes(der))) developerKey = der;
  }
  assert(developerKey, 'Missing CRX3 developer proof');
  return {zip, developerKey, signerId: extensionId(developerKey)};
}

export function signCrx(zip, pem, expectedId, excludedDirectories) {
  let key;
  try {
    const file = fs.realpathSync(pem);
    assert(path.extname(file).toLowerCase() === '.pem' && fs.statSync(file).isFile());
    assert(excludedDirectories.every(dir => {
      const relative = path.relative(dir, file);
      return path.isAbsolute(relative) || relative.startsWith('..' + path.sep);
    }));
    const bytes = fs.readFileSync(file);
    try { key = createPrivateKey(bytes); }
    finally { bytes.fill(0); }
  } catch {
    throw Error('Supply a readable owner PEM outside the source and artifact directories');
  }
  assert(key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength >= 2048, 'Expected an RSA signing key of at least 2048 bits');
  const publicKey = createPublicKey(key).export({format: 'der', type: 'spki'});
  assert.equal(extensionId(publicKey), expectedId, 'Owner signing key does not match the pinned signer ID');
  const data = field(1, idBytes(publicKey));
  const signature = sign('sha256', signedBytes(data, zip), key);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, publicKey), field(2, signature)])), field(10000, data)]);
  return Buffer.concat([magic, uint32(3), uint32(header.length), header, zip]);
}
