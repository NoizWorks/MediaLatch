'use strict';
// Fake HTTP servers and stores for the cloud suites. They implement the documented contracts of the two providers closely enough to exercise the
// production clients; no network, no credential. Every request is logged so a suite can assert exactly who received an Authorization header.
const memoryStore=()=>{
  const accounts=new Map(),receipts=new Map(),folders=new Map();
  return {accounts,receipts,folders,
    account:async p=>accounts.get(p) && structuredClone(accounts.get(p)),setAccount:async a=>{accounts.set(a.provider,structuredClone(a));},dropAccount:async p=>{accounts.delete(p);},
    receipt:async id=>receipts.get(id) && structuredClone(receipts.get(id)),put:async r=>{receipts.set(r.id,structuredClone(r));},
    byUrl:async url=>[...receipts.values()].find(r=>r.exportUrl===url),byOp:async op=>[...receipts.values()].find(r=>r.op===op),forget:async id=>{receipts.delete(id);},
    folder:async k=>folders.get(k),setFolder:async f=>{folders.set(f.key,structuredClone(f));},dropFolders:async prefix=>{for(const k of [...folders.keys()])if(k.startsWith(prefix))folders.delete(k);}};
};
const json=(status,body,headers={})=>new Response(body===undefined?null:JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
const unq=s=>s.replace(/\\(['\\])/g,'$1');

/** Google Drive v3 + resumable upload. `hook(req)` may return a Response (or throw) to inject a fault; `sessions` keep the received byte ranges. */
function driveServer(o={}){
  const s={files:new Map(),sessions:new Map(),log:[],ids:0,hook:null,permission:o.permission||'perm-1',tokeninfo:o.tokeninfo,chunks:[]};
  const next=()=>'gen'+String(++s.ids).padStart(10,'0');
  const folder=(name,parents)=>{const f={id:next(),name,mimeType:'application/vnd.google-apps.folder',parents,trashed:false,ownedByMe:true};s.files.set(f.id,f);return f;};
  s.folder=folder;
  s.fetch=async(url,init={})=>{
    const u=new URL(url),req={method:init.method||'GET',url:u.href,path:u.pathname,query:u.searchParams,headers:Object.fromEntries(Object.entries(init.headers||{}).map(([k,v])=>[k.toLowerCase(),v])),body:init.body,credentials:init.credentials,redirect:init.redirect,signal:init.signal};
    s.log.push(req);
    if(init.signal?.aborted)throw Object.assign(Error('aborted'),{name:'AbortError'});
    if(s.hook){const r=await s.hook(req,()=>handle(req,u));if(r)return r;}
    return handle(req,u);
  };
  const handle=async(req,u)=>{
    if(u.origin==='https://oauth2.googleapis.com'&&u.pathname==='/tokeninfo')return s.tokeninfo?json(s.tokeninfo.status||200,s.tokeninfo.body):json(400,{error:'invalid_token'});
    if(u.origin==='https://oauth2.googleapis.com'&&u.pathname==='/revoke')return json(200,{});
    if(u.origin!=='https://www.googleapis.com')return json(404,{});
    if(!req.headers.authorization||!/^Bearer \S{10,}$/.test(req.headers.authorization))return json(401,{error:{code:401}});
    // about?fields=storageQuota answers `s.quota` (a status or a body); anything else keeps the identity shape. Both are logged by the caller.
    if(u.pathname==='/drive/v3/about'&&u.searchParams.get('fields')==='storageQuota')return s.quota?.status?json(s.quota.status,s.quota.body):json(200,{storageQuota:s.quota??{limit:'16000000000',usage:'4000000000',usageInDrive:'1'}});
    if(u.pathname==='/drive/v3/about')return json(200,{user:{permissionId:s.permission,emailAddress:'owner@example.test',displayName:'Owner'}});
    if(u.pathname==='/drive/v3/files/generateIds')return json(200,{ids:Array.from({length:Number(u.searchParams.get('count'))},next),space:'drive'});
    if(u.pathname==='/drive/v3/files'&&req.method==='GET'){
      const q=u.searchParams.get('q')||'',name=/name='((?:\\.|[^'\\])*)'/.exec(q),parent=/'((?:\\.|[^'\\])*)' in parents/.exec(q),folderOnly=q.includes('mimeType=');
      const files=[...s.files.values()].filter(f=>!f.trashed&&(!name||f.name===unq(name[1]))&&(!parent||(f.parents||['root']).includes(unq(parent[1])))&&(!folderOnly||f.mimeType==='application/vnd.google-apps.folder'));
      return json(200,{files:files.slice(0,Number(u.searchParams.get('pageSize')||100)).map(f=>({id:f.id}))});
    }
    if(u.pathname==='/drive/v3/files'&&req.method==='POST'){
      const m=JSON.parse(req.body);if(s.files.has(m.id))return json(409,{error:{code:409}});
      s.files.set(m.id,{id:m.id,name:m.name,mimeType:m.mimeType,parents:m.parents||['root'],trashed:false,ownedByMe:true});return json(200,{id:m.id});
    }
    const one=/^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if(one&&req.method==='GET'){const f=s.files.get(decodeURIComponent(one[1]));return f?json(200,{...f,size:f.size===undefined?undefined:String(f.size)}):json(404,{error:{code:404}});}
    if(u.pathname==='/upload/drive/v3/files'&&req.method==='POST'&&u.searchParams.get('uploadType')==='resumable'){
      const meta=JSON.parse(req.body),id='A'.repeat(20)+(s.sessions.size+1)+'_'.repeat(10)+'Z'.repeat(80);
      s.sessions.set(id,{meta,total:Number(req.headers['x-upload-content-length']),received:0});
      // Recorded live header shape; synthetic values only. Google includes session_crd in addition to the public documentation's sample.
      return new Response(null,{status:200,headers:{location:`https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${id}&session_crd=${'c'.repeat(83)}`}});
    }
    if(u.pathname==='/upload/drive/v3/files'&&req.method==='PUT'){
      const sess=s.sessions.get(u.searchParams.get('upload_id'));if(!sess)return json(404,{});
      const range=req.headers['content-range'],m=/^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(range);
      const reply=()=>sess.received>=sess.total?(()=>{const f={id:sess.meta.id,name:sess.meta.name,mimeType:sess.meta.mimeType,parents:sess.meta.parents,trashed:false,ownedByMe:true,size:sess.total};s.files.set(f.id,f);return json(200,{id:f.id,name:f.name});})():new Response(null,{status:308,headers:sess.received?{range:`bytes=0-${sess.received-1}`}:{}});
      if(!m[1])return sess.done?json(200,{id:sess.meta.id}):reply();
      const start=Number(m[1]),end=Number(m[2]);if(start!==sess.received)return reply();
      sess.received=end+1;s.chunks.push([start,end,sess.total]);return reply();
    }
    return json(404,{});
  };
  return s;
}

/** Yandex Disk: app-folder resources, upload links and the one-time uploader address. */
function yandexServer(o={}){
  const s={resources:new Map(),log:[],puts:[],hook:null,clientId:o.clientId||'a'.repeat(32),uid:o.uid||'ya-1',links:0};
  s.fetch=async(url,init={})=>{
    const u=new URL(url),req={method:init.method||'GET',url:u.href,path:u.pathname,query:u.searchParams,headers:Object.fromEntries(Object.entries(init.headers||{}).map(([k,v])=>[k.toLowerCase(),v])),body:init.body,credentials:init.credentials,redirect:init.redirect,signal:init.signal};
    s.log.push(req);
    if(s.hook){const r=await s.hook(req,()=>handle(req,u));if(r)return r;}
    return handle(req,u);
  };
  const handle=async(req,u)=>{
    if(u.origin==='https://login.yandex.ru'&&u.pathname==='/info'){
      return req.headers.authorization==='OAuth '+(o.token||'y0_valid_token_value_1234567890')?json(200,{id:s.uid,login:'owner',default_email:'owner@yandex.test',client_id:s.clientId,psuid:'x'}):json(401,{});
    }
    if(u.origin!=='https://cloud-api.yandex.net')return json(404,{});
    if(!/^OAuth \S{10,}$/.test(req.headers.authorization||''))return json(401,{});
    const path=u.searchParams.get('path');
    if(u.pathname==='/v1/disk/'&&req.method==='GET')return s.disk?.status?json(s.disk.status,s.disk.body):json(200,s.disk??{total_space:10000000000,used_space:2500000000,trash_size:1,user:{uid:'LEAK'}});
    if(u.pathname==='/v1/disk/resources'&&req.method==='PUT'){
      if(s.resources.has(path))return json(409,{error:'DiskPathPointsToExistentDirectoryError'});
      const parent=path.replace(/\/[^/]+$/,'');if(parent!=='app:'&&parent!=='app:/'&&!s.resources.has(parent))return json(409,{error:'DiskPathDoesntExistsError'});
      s.resources.set(path,{type:'dir'});return json(201,{href:'x',method:'GET',templated:false});
    }
    if(u.pathname==='/v1/disk/resources'&&req.method==='GET'){
      if(path==='app:/')return json(200,{path,type:'dir'});
      const r=s.resources.get(path);return r?json(200,{type:r.type,size:r.size,sha256:r.sha256,created:'2026-10-29T10:00:00+00:00'}):json(404,{error:'DiskNotFoundError'});
    }
    if(u.pathname==='/v1/disk/resources/upload'&&req.method==='GET'){
      if(s.resources.has(path)&&u.searchParams.get('overwrite')==='false')return json(409,{error:'DiskResourceAlreadyExistsError'});
      const parent=path.replace(/\/[^/]+$/,'');if(parent!=='app:'&&parent!=='app:/'&&!s.resources.has(parent))return json(409,{error:'DiskPathDoesntExistsError'});
      return json(200,{href:o.href||`https://uploader1d.dst.yandex.net/upload-target/${++s.links}?path=${encodeURIComponent(path)}`,method:'PUT',templated:false});
    }
    return json(404,{});
  };
  return s;
}
module.exports={memoryStore,driveServer,yandexServer,json};
