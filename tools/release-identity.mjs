import assert from 'node:assert/strict';
import {extensionId, sha256} from './release-crx.mjs';

export const storeId = 'cimghidldpjhhhngdhigddjfpcofhbmh';
// Verified developer proof from the published Chrome Web Store CRX.
export const storeKey = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAy4dX9rjph0uPXUV5krKz/97wcJzEOpZw8721VvwvJvhEprhWExVyOxEoLrdMJs1LdQqIsNp/QEpT0yWbZuT+8ikhAYa2RUgOnpXXi4S4jLgzNSZ5OcnI9MSFWqN7qHs8rd60FoTKIQ/k12XK7VyCIOpu5uSyT4fKEWeyqKR2Zf34rz8IX3kxDQI/AXi6zISUfzmvQgp+8Gj2mxXTRYxnI8lHXWJn/xliFr1/z8+KIeHcDsIYeaQlaRocxPqPdLGvqoWFaRBcljwiWd8zmHN2n95ipsj0jKWPiQCVYyAZFUL12WFjXdmVcyF+S7so+TVLKpyGixltudw8RJTIsjGiTQIDAQAB';
const der = Buffer.from(storeKey, 'base64');
assert.equal(extensionId(der), storeId, 'Chrome Web Store public key and Extension ID disagree');
export const storeKeySha256 = sha256(der);
