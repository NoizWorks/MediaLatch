// Only encrypted credential envelopes enter chrome.storage.local. The non-exportable key lives in private IDB.
(function(root){
  const KEY='vkCredentialsV1';
  function create(storage,idb){
    let opening,keyPromise;
    const db=()=>opening || (opening=new Promise((resolve,reject)=>{const r=idb.open('medialatch-vk',1);r.onupgradeneeded=()=>r.result.createObjectStore('keys');r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();opening=null;};resolve(r.result);};r.onerror=()=>{opening=null;reject(Error('STORAGE_FAILED'));};r.onblocked=()=>{opening=null;reject(Error('STORAGE_BLOCKED'));};}));
    async function loadKey(){
      const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),database=await db();
      return new Promise((resolve,reject)=>{const tx=database.transaction('keys','readwrite'),s=tx.objectStore('keys'),r=s.get(KEY);let k;r.onsuccess=()=>{k=r.result || candidate;if(!r.result)s.put(k,KEY);};tx.oncomplete=()=>resolve(k);tx.onerror=tx.onabort=()=>reject(Error('STORAGE_FAILED'));});
    }
    const key=()=>keyPromise || (keyPromise=loadKey().catch(e=>{keyPromise=null;throw e;}));
    return {async get(){
      const value=(await storage.get(KEY))[KEY];if(!value)return null;
      try{if(value.v!==1||!Array.isArray(value.iv)||value.iv.length!==12||!Array.isArray(value.data)||value.data.length>4194304)throw Error();
        const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(value.iv),additionalData:new TextEncoder().encode(KEY)},await key(),new Uint8Array(value.data));
        return JSON.parse(new TextDecoder().decode(data));
      }catch{throw Error('VK_RECONNECT');}
    },async set(value){const iv=crypto.getRandomValues(new Uint8Array(12)),data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(KEY)},await key(),new TextEncoder().encode(JSON.stringify(value)));await storage.set({[KEY]:{v:1,iv:Array.from(iv),data:Array.from(new Uint8Array(data))}});},drop:()=>storage.remove(KEY)};
  }
  root.MediaLatchVKStore={create,KEY};
})(globalThis);
