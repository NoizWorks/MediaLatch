// Google Drive client (scope drive.file): app-owned "MediaLatch" root, parent-scoped folders, resumable upload with a pre-generated file id.
// The id is created once per receipt, so a lost create/upload response is resolved by looking the id up, never by creating a second file.
// Contracts: developers.google.com/workspace/drive/api/guides/{manage-uploads,folder,create-file}.
(function(root){
  const FOLDER='application/vnd.google-apps.folder', CHUNK=16*262144;
  const esc=s=>s.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
  const reasonOf=b=>String(b?.error?.errors?.[0]?.reason || b?.error?.status || '');
  const QUOTA=/^(?:storageQuotaExceeded|quotaExceeded|teamDriveFileLimitExceeded|driveFileLimitExceeded)$/, RATE=/^(?:rateLimitExceeded|userRateLimitExceeded|sharingRateLimitExceeded)$/;
  function createDrive(d){
    const C=root.MediaLatchCloud,http=d.http,sleep=d.sleep || (ms=>new Promise(r=>setTimeout(r,ms)));
    const auth={scheme:'Bearer',token:force=>d.token(force)};
    const root_=d.cachePrefix+'root',key=(parent,name)=>`${d.cachePrefix}${parent}|${name}`;
    /** Maps a Drive error status to the catalogue (never the provider's text). */
    function fail(res,fallback){
      const reason=reasonOf(res.body);
      if(res.status===403)return Error(QUOTA.test(reason)?'CLOUD_QUOTA':RATE.test(reason)?'CLOUD_RATE_LIMIT':'CLOUD_AUTH_FAILED');
      if(res.status===429)return Error('CLOUD_RATE_LIMIT');
      if(res.status>=500)return Error('CLOUD_UNAVAILABLE');
      return Error(fallback);
    }
    async function api(method,path,o={}){
      for(let attempt=0;;attempt++){
        const res=await http.call({url:'https://www.googleapis.com/drive/v3/'+path+(o.query?'?'+new URLSearchParams(o.query):''),method,api:'google_drive',auth,signal:d.signal,headers:o.json?{'Content-Type':'application/json; charset=UTF-8'}:undefined,body:o.json?JSON.stringify(o.json):undefined});
        // Drive reports a per-user rate limit as 403 rateLimitExceeded: documented as retryable, bounded here.
        if(res.status===403 && RATE.test(reasonOf(res.body)) && attempt<3){await sleep(Math.min(8000,1000*2**attempt));continue;}
        return res;
      }
    }
    async function identity(){
      const res=await api('GET','about',{query:{fields:'user(permissionId,displayName,emailAddress)'}});
      const u=res.body?.user;
      if(res.status!==200 || !u || typeof u.permissionId!=='string' || !C.ACCOUNT.test(u.permissionId))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_AUTH_FAILED');
      return {id:u.permissionId,label:String(u.emailAddress || u.displayName || '').slice(0,120)};
    }
    async function begin(){if((await identity()).id!==d.account)throw Error('CLOUD_ACCOUNT_CHANGED');}
    /** Advisory account storage (about.storageQuota): limit - usage across all services, never usageInDrive. Sanitized to numbers and a state; a provider body never leaves.
     *  Its own request: a quota 403 is "denied" here, not the save path's auth failure, and a failed read is a state, not a throw. A genuine 401 still follows token(force). */
    async function capacity(){
      let res;
      try{res=await http.call({url:'https://www.googleapis.com/drive/v3/about?fields=storageQuota',api:'google_drive',auth,signal:d.signal,retry:false,timeout:15000});}
      catch(e){if(e.message==='CLOUD_UNAVAILABLE' || e.message==='CLOUD_RATE_LIMIT')return {state:'unavailable'};if(e.message==='CLOUD_PROTOCOL')return {state:'unknown'};throw e;}
      if(res.status===403)return {state:RATE.test(reasonOf(res.body))?'unavailable':'denied'};
      if(res.status===429 || res.status>=500)return {state:'unavailable'};
      const q=res.status===200?res.body?.storageQuota:null,used=q && typeof q==='object'?C.byteCount(q.usage,'string'):null;
      if(used===null)return {state:'unknown'};
      // No limit field at all is the provider's "no limit"; a present but malformed one is unknown, never unlimited.
      if(!Object.hasOwn(q,'limit'))return {state:'unlimited',used};
      const total=C.byteCount(q.limit,'string');
      return total===null?{state:'unknown'}:{state:'ok',used,total};
    }
    async function generateIds(count=1){
      const res=await api('GET','files/generateIds',{query:{count:String(count),space:'drive'}});
      const ids=res.body?.ids;
      if(res.status!==200 || !Array.isArray(ids) || ids.length<count || ids.some(id=>typeof id!=='string' || !/^[A-Za-z0-9_-]{10,100}$/.test(id)))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_FOLDER_FAILED');
      return ids;
    }
    async function folderOk(id,parent,name){
      const res=await api('GET','files/'+encodeURIComponent(id),{query:{fields:'id,name,mimeType,trashed,parents'}});
      if(res.status===404)return false;
      if(res.status!==200)throw fail(res,'CLOUD_FOLDER_FAILED');
      const b=res.body;return b?.id===id && b.mimeType===FOLDER && b.trashed!==true && (name===undefined || b.name===name) && (parent===null || Array.isArray(b.parents) && b.parents.includes(parent));
    }
    /** Folders of this app only (drive.file): parent-scoped lookup, oldest first, never a global name search. */
    async function findFolder(parent,name){
      const q=`name='${esc(name)}' and mimeType='${FOLDER}' and trashed=false and '${esc(parent)}' in parents`;
      const res=await api('GET','files',{query:{q,orderBy:'createdTime',pageSize:'10',fields:'files(id)',spaces:'drive'}});
      if(res.status!==200 || !Array.isArray(res.body?.files))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_FOLDER_FAILED');
      const hit=res.body.files.find(f=>typeof f?.id==='string' && /^[A-Za-z0-9_-]{10,100}$/.test(f.id));
      return hit?.id || '';
    }
    async function createFolder(parent,name){
      const [id]=await generateIds(1);
      const body={id,name,mimeType:FOLDER,...(parent?{parents:[parent]}:{})};
      let res;
      try{res=await api('POST','files',{json:body,query:{fields:'id'}});}
      catch(e){if(e.message!=='CLOUD_UNAVAILABLE')throw e;res=null;}
      // A lost response or a repeated create is resolved by the id we chose: it is ours only if it exists as a folder in this parent.
      if(!res || res.status===409){if(await folderOk(id,parent || null))return id;throw Error('CLOUD_FOLDER_FAILED');}
      if(res.status!==200 || res.body?.id!==id)throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_FOLDER_FAILED');
      return id;
    }
    // One resolve-or-create per (account, parent, name) at a time: concurrent saves into one new folder create it once.
    async function childFolder(parent,name,fresh){
      return d.serial(key(parent,name),async()=>{
        if(!fresh){const cached=await d.store.folder(key(parent,name));if(cached && await folderOk(cached.id,parent,name))return cached.id;}
        const id=await findFolder(parent,name) || await createFolder(parent,name);
        await d.store.setFolder({key:key(parent,name),id});return id;
      });
    }
    async function ensureRoot(fresh){
      return d.serial(root_,async()=>{
        // A live folder may have been moved out of My Drive; resolve the root's parent-scoped name again.
        const q=`name='${esc(C.ROOT.google_drive)}' and mimeType='${FOLDER}' and trashed=false and 'root' in parents`;
        const res=await api('GET','files',{query:{q,orderBy:'createdTime',pageSize:'10',fields:'files(id)',spaces:'drive'}});
        if(res.status!==200 || !Array.isArray(res.body?.files))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_FOLDER_FAILED');
        const hit=res.body.files.find(f=>typeof f?.id==='string' && /^[A-Za-z0-9_-]{10,100}$/.test(f.id));
        const id=hit?.id || await createFolder('',C.ROOT.google_drive);
        await d.store.setFolder({key:root_,id});return id;
      });
    }
    async function chain(segments,fresh){
      let parent=await ensureRoot(fresh);
      for(const name of segments)parent=await childFolder(parent,name,fresh);
      return parent;
    }
    /** The final stored name: the planned one unless a live file of that name already shares the folder (no overwrite, " (n)" like the browser). */
    async function freeName(parent,name,units){
      const dot=name.lastIndexOf('.'),stem=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):'';
      for(let n=0;n<50;n++){
        const candidate=d.FolderPath.fitName(stem,n?` (${n})${ext}`:ext,units);if(!candidate)break;
        if(d.claimed(parent,candidate))continue;
        const q=`name='${esc(candidate)}' and trashed=false and '${esc(parent)}' in parents`;
        const res=await api('GET','files',{query:{q,pageSize:'1',fields:'files(id)',spaces:'drive'}});
        if(res.status!==200 || !Array.isArray(res.body?.files))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_UPLOAD_FAILED');
        if(!res.body.files.length)return candidate;
      }
      throw Error('FILENAME_CONFLICT');
    }
    /** Resolves the folder chain and the free name; persisted in the receipt before any byte moves. */
    async function prepare(r,parts){
      const folders=parts.slice(0,-1);
      for(let attempt=0;;attempt++){
        r.parentId=await chain(folders,attempt>0);
        // Only the deepest folder is checked: Drive reports a folder trashed with its ancestors as trashed too.
        if(await folderOk(r.parentId,null))break;
        if(attempt)throw Error('CLOUD_FOLDER_FAILED');
        await d.store.dropFolders(d.cachePrefix);
      }
      const units=d.FolderPath.LIMITS.relativePath-folders.join('/').length-(folders.length?1:0);
      const name=await d.serial(`n|${r.parentId}`,async()=>{const n=await freeName(r.parentId,parts.at(-1),units);d.claim(r.parentId,n,r.id);return n;});
      r.name=name;r.filename=[...folders,name].join('/');
    }
    async function initiate(r,blob){
      const res=await http.call({url:'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',method:'POST',api:'google_drive',auth,signal:d.signal,
        headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':r.mime,'X-Upload-Content-Length':String(blob.size)},
        body:JSON.stringify({id:r.fileId,name:r.name,mimeType:r.mime,parents:[r.parentId]})});
      if(res.status===409)return '';
      const location=res.headers.get('location');
      if(res.status!==200 || !C.driveSession(location || ''))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_UPLOAD_FAILED');
      return location;
    }
    const sessionPut=(r,o)=>http.call({url:r.session,method:'PUT',session:true,auth,signal:d.signal,retry:false,timeout:o.timeout || 30000,headers:o.headers,body:o.body});
    const offsetOf=res=>{const m=/^bytes=0-(\d{1,15})$/.exec(res.headers.get('range') || '');return m?Number(m[1])+1:0;};
    /** Looks the pre-generated id up: complete (size, folder and ownership match), absent, or unknown when the lookup itself cannot be made. */
    async function reconcile(r,blob){
      if(!r.fileId)return 'absent';
      let res;
      try{res=await api('GET','files/'+encodeURIComponent(r.fileId),{query:{fields:'id,size,parents,trashed,ownedByMe,mimeType'}});}
      catch(e){if(e.message==='CANCELLED')throw e;return 'unknown';}
      if(res.status===404)return 'absent';
      if(res.status!==200)return 'unknown';
      const f=res.body;
      return f?.id===r.fileId && f.trashed===false && String(f.size)===String(blob.size) && Array.isArray(f.parents) && f.parents.includes(r.parentId) && f.ownedByMe===true && f.mimeType===r.mime?'complete':'unknown';
    }
    /** Streams the staged blob in bounded chunks; the server offset, not our own count, decides where the next chunk starts. */
    async function upload(r,blob,h){
      if(!r.fileId){[r.fileId]=await generateIds(1);await h.save();}
      for(let restarts=0;;){
        let created=false;
        if(!r.session){
          r.session=await initiate(r,blob);r.offset=0;created=true;
          if(!r.session){if(await reconcile(r,blob)==='complete')return;throw Error('CLOUD_UPLOAD_FAILED');}
          await h.save();
        }
        const status=async()=>{
          const res=await sessionPut(r,{headers:{'Content-Range':`bytes */${blob.size}`}});
          if(res.status===200 || res.status===201)return -1;
          if(res.status===308)return offsetOf(res);
          if(res.status===404 || res.status===410)throw Error('SESSION_EXPIRED');
          throw fail(res,'CLOUD_UPLOAD_FAILED');
        };
        try{
          // A session from an earlier run (or worker) first asks the server how much it holds.
          let offset=created?0:await status(),stalls=0;
          while(offset>=0 && offset<blob.size){
            const end=Math.min(offset+CHUNK,blob.size);let res;
            // The final chunk may commit the file before its answer arrives: from here a failure must be reconciled, not assumed.
            if(end===blob.size && !r.maybe){r.maybe=true;await h.save();}
            try{res=await sessionPut(r,{timeout:120000,headers:{'Content-Range':`bytes ${offset}-${end-1}/${blob.size}`},body:blob.slice(offset,end)});}
            catch(e){
              if(e.message!=='CLOUD_UNAVAILABLE' || ++stalls>4)throw e;
              await sleep(Math.min(8000,1000*2**stalls));offset=await status();continue;
            }
            if(res.status===200 || res.status===201){offset=-1;break;}
            if(res.status===308){const next=offsetOf(res);stalls=next>offset?0:stalls+1;if(stalls>4)throw Error('CLOUD_UPLOAD_FAILED');offset=next;r.offset=offset;h.progress(offset);await h.save();continue;}
            if(res.status===404 || res.status===410)throw Error('SESSION_EXPIRED');
            if(res.status>=500){if(++stalls>4)throw fail(res,'CLOUD_UPLOAD_FAILED');await sleep(Math.min(8000,1000*2**stalls));offset=await status();continue;}
            throw fail(res,'CLOUD_UPLOAD_FAILED');
          }
        }catch(e){
          if(e.message==='SESSION_EXPIRED'){if(++restarts>2)throw Error('CLOUD_UPLOAD_FAILED');r.session='';r.offset=0;await h.save();continue;}
          throw e;
        }
        break;
      }
      // Completion needs the provider's own record of this id: right size, right folder, owned by the account.
      const verdict=await reconcile(r,blob);
      if(verdict!=='complete')throw Error(verdict==='absent'?'CLOUD_UPLOAD_FAILED':'EXPORT_UNCERTAIN');
      h.progress(blob.size);
    }
    /** A fresh receipt resolves its folders and name first; a resumed one already has them (and re-claims its name in this process). */
    async function run(r,blob,h,parts){
      if(!r.parentId || !r.name){await prepare(r,parts);await h.save();}
      else d.claim(r.parentId,r.name,r.id);
      await upload(r,blob,h);
    }
    return {begin,identity,capacity,run,reconcile,chain};
  }
  root.MediaLatchCloudDrive={createDrive};
})(globalThis);
