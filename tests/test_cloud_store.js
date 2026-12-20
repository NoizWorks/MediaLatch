'use strict';
// Real Web Crypto with an event-driven IndexedDB double; native key serialization/transaction races are checked separately.
const assert=require('node:assert/strict'),idbDouble=require('./helpers/idb.cjs');
require('../lib/cloud_store.js');
const token='ya29.synthetic-private-credential-0123456789';
const account={provider:'google_drive',accountId:'owner-1',issuer:'123456-abcdefgh.apps.googleusercontent.com',method:'oauth',authFlow:'web',connectedAt:42,expiresAt:99999999,token};
const raw=(idb,store,mode,action)=>new Promise((resolve,reject)=>{const r=idb.open('medialatch-cloud',2);r.onsuccess=()=>{const tx=r.result.transaction(store,mode),q=action(tx.objectStore(store));tx.oncomplete=()=>resolve(q.result);tx.onabort=tx.onerror=()=>reject(tx.error);};r.onerror=()=>reject(r.error);});
const read=(idb,p=account.provider)=>raw(idb,'accounts','readonly',s=>s.get(p));
(async()=>{
 const idb=idbDouble(),store=MediaLatchCloudStore.database(idb);
 await store.setAccount(account);const first=await read(idb);
 assert(!Object.hasOwn(first,'token'));assert(!JSON.stringify(first).includes(token));assert.equal(first.credential.v,1);assert.equal(first.credential.iv.byteLength,12);
 assert.deepEqual(await store.account(account.provider),account);
 const key=await raw(idb,'keys','readonly',s=>s.get('accounts'));assert.equal(key.extractable,false);assert.equal(key.algorithm.name,'AES-GCM');await assert.rejects(crypto.subtle.exportKey('raw',key));
 await store.setAccount(account);const second=await read(idb);assert.notDeepEqual(first.credential.iv,second.credential.iv,'fresh nonce per write');
 assert.deepEqual(await MediaLatchCloudStore.database(idb).account(account.provider),account,'new worker instance reads the persisted CryptoKey');
 const tampered=structuredClone(second);new Uint8Array(tampered.credential.data)[0]^=1;
 await raw(idb,'accounts','readwrite',s=>s.put(tampered));let unavailable=await store.account(account.provider);assert.equal(unavailable.reconnect,true);assert(!unavailable.token && !unavailable.credential,'bad ciphertext returns no secret but permits explicit reconnection');
 assert.deepEqual(await read(idb),tampered,'bad ciphertext is never overwritten with plaintext or silently deleted');
 await raw(idb,'accounts','readwrite',s=>s.put({...second,accountId:'other-account'}));unavailable=await store.account(account.provider);assert.equal(unavailable.reconnect,true);assert(!unavailable.token,'account binding is authenticated');
 await store.setAccount(account);await store.dropAccount(account.provider);assert.equal(await store.account(account.provider),undefined);
 await raw(idb,'accounts','readwrite',s=>s.put(account));assert.deepEqual(await store.account(account.provider),account,'legacy plaintext is migrated without changing the account');assert(!Object.hasOwn(await read(idb),'token'));
 await raw(idb,'accounts','readwrite',s=>s.put(account));idb.fail=true;await assert.rejects(store.account(account.provider));assert.deepEqual(await read(idb),account,'migration abort preserves the legacy credential');
 assert.deepEqual(await store.account(account.provider),account,'migration retries after transient storage failure');assert(!Object.hasOwn(await read(idb),'token'));
 const native={provider:'google_drive',accountId:'owner-2',issuer:account.issuer,method:'oauth',connectedAt:43};await store.setAccount(native);assert.deepEqual(await read(idb),native,'native Chrome tokens are never added to our database');
 await assert.rejects(store.setAccount({...account,token:{toString:()=>token}}),/^Error: STORAGE_FAILED$/);assert.deepEqual(await store.account(account.provider),native,'invalid credential cannot replace a connection');
 const receipt={id:'cloud:example',exportUrl:'blob:owned',op:'op-1',state:'complete'};await store.put(receipt);assert.deepEqual(await store.byUrl(receipt.exportUrl),receipt);assert.deepEqual(await store.byOp(receipt.op),receipt);
 console.log('PASS cloud credentials: AES-GCM nonexportable persisted key, nonce uniqueness, restart, authenticated owner binding, tamper refusal, lossless/retryable migration, native-token absence and receipt compatibility');
})().catch(e=>{console.error(e);process.exitCode=1;});
