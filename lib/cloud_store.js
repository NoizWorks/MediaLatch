// Private durable cloud state (IndexedDB "medialatch-cloud"): connected accounts with their credentials, upload receipts and the folder-id cache.
// Never chrome.storage (content scripts can observe storage changes) and never a public diagnostic: only sanitized fields ever leave through the worker.
(function(root){
  function database(idb){
    let opening;
    const open=()=>opening || (opening=new Promise((resolve,reject)=>{
      const r=idb.open('medialatch-cloud',2);
      r.onupgradeneeded=()=>{
        if(!r.result.objectStoreNames.contains('accounts')){r.result.createObjectStore('accounts',{keyPath:'provider'});const s=r.result.createObjectStore('receipts',{keyPath:'id'});s.createIndex('url','exportUrl');s.createIndex('op','op');r.result.createObjectStore('folders',{keyPath:'key'});}
        if(!r.result.objectStoreNames.contains('keys'))r.result.createObjectStore('keys');
      };
      let blocked=false;r.onblocked=()=>{blocked=true;opening=null;reject(Error('STORAGE_BLOCKED'));};
      r.onerror=()=>{opening=null;reject(r.error);};
      r.onsuccess=()=>{if(blocked){r.result.close();return;}r.result.onversionchange=()=>{r.result.close();opening=null;};resolve(r.result);};
    }));
    const run=(store,mode,action)=>open().then(db=>new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),r=action(tx.objectStore(store));tx.oncomplete=()=>resolve(r.result);tx.onabort=tx.onerror=()=>reject(tx.error || Error('STORAGE_FAILED'));}));
    // The key is not exportable or bundled. Same-origin malicious code can still use it: this is protection against plaintext disclosure, not a compromised profile/OS.
    let keyPromise;
    async function key(create){
      if(keyPromise)return keyPromise;
      const load=(async()=>{
        const stored=await run('keys','readonly',s=>s.get('accounts'));
        if(stored)return stored;
        if(!create)throw Error('STORAGE_FAILED');
        const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),db=await open();
        // Competing worker/offscreen instances must commit the same key before encrypting anything.
        return new Promise((resolve,reject)=>{const tx=db.transaction('keys','readwrite'),s=tx.objectStore('keys'),r=s.get('accounts');let chosen;
          r.onsuccess=()=>{chosen=r.result || candidate;if(!r.result)s.put(candidate,'accounts');};
          tx.oncomplete=()=>resolve(chosen);tx.onabort=tx.onerror=()=>reject(Error('STORAGE_FAILED'));
        });
      })();
      keyPromise=load;try{return await load;}catch(_){if(keyPromise===load)keyPromise=null;throw Error('STORAGE_FAILED');}
    }
    const aad=a=>new TextEncoder().encode(JSON.stringify([a.provider,a.accountId,a.issuer,a.method,a.authFlow || '',a.connectedAt]));
    async function seal(a){
      const record={...a};delete record.credential;
      if(a.token===undefined)return record;
      if(typeof a.token!=='string' || a.token.length<10 || a.token.length>4096)throw Error('STORAGE_FAILED');
      try{
        const k=await key(true),iv=crypto.getRandomValues(new Uint8Array(12));
        const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(a)},k,new TextEncoder().encode(a.token));
        delete record.token;record.credential={v:1,iv,data};return record;
      }catch(_){throw Error('STORAGE_FAILED');}
    }
    async function account(provider){
      const a=await run('accounts','readonly',s=>s.get(provider));if(!a)return a;
      if(a.credential){
        try{
          if(a.credential.v!==1 || a.credential.iv?.byteLength!==12 || !a.credential.data || a.credential.data.byteLength>4200)throw Error();
          const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:a.credential.iv,additionalData:aad(a)},await key(false),a.credential.data);
          const token=new TextDecoder('utf-8',{fatal:true}).decode(clear);if(token.length<10 || token.length>4096)throw Error();
          const result={...a,token};delete result.credential;return result;
        }catch(_){const result={...a,reconnect:true};delete result.credential;delete result.token;return result;}
      }
      if(a.token===undefined)return a;
      const sealed=await seal(a),db=await open();
      // Migrate only the record we read. A concurrent reconnect/disconnect wins over this legacy read.
      const migrated=await new Promise((resolve,reject)=>{const tx=db.transaction('accounts','readwrite'),s=tx.objectStore('accounts'),r=s.get(provider);let same=false;
        r.onsuccess=()=>{same=JSON.stringify(r.result)===JSON.stringify(a);if(same)s.put(sealed);};
        tx.oncomplete=()=>resolve(same);tx.onabort=tx.onerror=()=>reject(Error('STORAGE_FAILED'));
      });
      return migrated?a:account(provider);
    }
    return {
      account,
      setAccount:async a=>{const record=await seal(a);return run('accounts','readwrite',s=>s.put(record));},
      dropAccount:provider=>run('accounts','readwrite',s=>s.delete(provider)),
      receipt:id=>run('receipts','readonly',s=>s.get(id)),
      put:r=>run('receipts','readwrite',s=>s.put(r)),
      byUrl:url=>run('receipts','readonly',s=>s.index('url').get(url)),
      byOp:op=>run('receipts','readonly',s=>s.index('op').get(op)),
      forget:id=>run('receipts','readwrite',s=>s.delete(id)),
      folder:key=>run('folders','readonly',s=>s.get(key)),
      setFolder:f=>run('folders','readwrite',s=>s.put(f)),
      // Every cached folder of one account (a prefix of the key): used when a cached id proves stale or the account is disconnected.
      dropFolders:prefix=>run('folders','readwrite',s=>s.delete(IDBKeyRange.bound(prefix,prefix+'￿')))
    };
  }
  root.MediaLatchCloudStore={database};
})(globalThis);
