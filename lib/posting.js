// Offscreen posting engine: staged bytes and a durable uncertain-result barrier for each destination.
(function(root){
  function create(d){
    const P=root.MediaLatchPosts,active=new Map(),preparing=new Map(),imports=new Set(),now=d.now || Date.now;
    const update=(id,fn,confirmedAt)=>d.store.change(id,p=>{if(!p)throw Error('POST_MISSING');fn(p);p.updatedAt=now();p.revision=(p.revision || 0)+1;return p;},confirmedAt);
    const recover=(snapshot,fn)=>d.store.change(snapshot.id,p=>{
      if(!p || p.revision!==snapshot.revision || fn(p)===false)return;
      p.updatedAt=now();p.revision=(p.revision || 0)+1;return p;
    });
    const usedBytes=rows=>rows.reduce((n,r)=>n+[...r.items,...(r.garbage || []),...(r.append || []),...(r.upload?[r.upload]:[])].reduce((m,i)=>m+(i.cap || i.size || 0),0),0);
    async function prepare(id,job){
      const fileId='job-post-'+(d.id?d.id():crypto.randomUUID());
      const row=await d.store.change(id,(p,rows)=>{
        if(!p || p.state!=='draft' || !p.collecting || p.items.length>=P.MEDIA)throw Error('POST_BUSY');
        const cap=Math.min(P.FILE,P.BYTES-usedBytes(rows));
        if(cap<=0)throw Error('POST_LIMIT');
        const index=job.index===undefined?p.items.length:job.index;
        if(!Number.isSafeInteger(index) || index<0 || index>=P.MEDIA || p.items.some(i=>i.index===index))throw Error('POST_INVALID');
        p.items.push({id:fileId,index,name:job.filename.split(/[\\/]/).at(-1),state:'preparing',cap});p.items.sort((a,b)=>a.index-b.index);p.updatedAt=now();p.revision=(p.revision || 0)+1;return p;
      });
      const item=row.items.find(i=>i.id===fileId);preparing.set(fileId,id);
      try{
        const result=await d.stage({...job,id:fileId,maxBytes:Math.min(item.cap,job.maxBytes || item.cap)});
        await update(id,p=>{const i=p.items.find(i=>i.id===fileId);if(!i || !p.collecting)throw Error('CANCELLED');Object.assign(i,{state:'ready',size:result.size,mime:result.mime});delete i.cap;});
        return fileId;
      }catch(e){
        await d.remove(fileId).catch(()=>{});await update(id,p=>{const i=p.items.find(i=>i.id===fileId);if(i){i.state='failed';i.error=root.MediaLatchCloud.code(e,'STAGING_FAILED');delete i.cap;}}).catch(()=>{});throw e;
      }finally{preparing.delete(fileId);}
    }
    async function stop(id){
      await Promise.all([...preparing].filter(([,p])=>p===id).map(([file])=>d.stop(file)));
    }
    let recovery=Promise.resolve();
    function list(live=[],abandoned){
      const pending=recovery.then(()=>recoverList(live,abandoned));
      recovery=pending.catch(()=>{});
      return pending;
    }
    async function recoverList(live,abandoned){
      const snapshot=await d.store.all();let recheck=false;
      const abandonedRevisions=abandoned===undefined?null:new Map(abandoned);
      for(const p of snapshot){
        if(imports.has(p.id))continue;
        if(p.upload && !live.includes(p.id) && now()-p.upload.createdAt>900000){
          recheck=true;
          const claimed=await d.store.change(p.id,r=>{if(!r || r.revision!==p.revision || r.upload?.id!==p.upload.id || imports.has(p.id) || now()-r.upload.createdAt<=900000)return;r.upload.cleaning=true;r.revision++;return r;});
          if(claimed){await d.remove(p.upload.id);await update(p.id,r=>{if(r.upload?.id===p.upload.id && r.upload.cleaning){delete r.upload;r.error='POST_INTERRUPTED';}});}
        }
        if(p.garbage?.length){recheck=true;for(const i of p.garbage){await d.remove(i.id);await update(p.id,r=>{r.garbage=r.garbage.filter(x=>x.id!==i.id);});}}
        if(p.state==='sending' && !active.has(p.id)){
          recheck=true;
          await recover(p,r=>{
            if(r.state!=='sending' || active.has(p.id))return false;
            r.state=r.maybe?'uncertain':'draft';r.error=r.maybe?'EXPORT_UNCERTAIN':'POST_INTERRUPTED';
            if(!r.maybe)delete r.scheduledAt;
          });
        }
        if(p.secondary?.state==='sending' && !active.has(p.id)){
          recheck=true;
          await recover(p,r=>{
            if(r.secondary?.state!=='sending' || active.has(p.id))return false;
            r.secondary.state=r.secondary.maybe?'uncertain':'failed';
            r.secondary.error=r.secondary.maybe?'EXPORT_UNCERTAIN':'POST_INTERRUPTED';
          });
        }
        if(p.append && !imports.has(p.id)){
          recheck=true;imports.add(p.id);
          try{await discardAppend(p.id,p.append,p.revision);}finally{imports.delete(p.id);}
        }else if(p.collecting && !live.includes(p.id) && !imports.has(p.id) &&
          (!abandonedRevisions || abandonedRevisions.has(p.id) && abandonedRevisions.get(p.id)===p.revision)){
          recheck=true;
          const recovered=await recover(p,r=>{
            if(!r.collecting || r.append || imports.has(p.id))return false;
            r.collecting=false;r.error='POST_INTERRUPTED';if(r.captureIndex!==undefined){r.excludedItems=r.items.filter(i=>i.index!==r.captureIndex).map(i=>i.id);delete r.captureIndex;}for(const i of r.items)if(i.state==='preparing'){i.state='failed';delete i.cap;}
          });
          if(recovered)await stop(p.id);
        }
      }
      return (recheck?await d.store.all():snapshot).sort((a,b)=>b.updatedAt-a.updatedAt);
    }
    const sameTarget=(a,b)=>a&&b&&['provider','account','issuer','root','delivery'].every(k=>a[k]===b[k]);
    const targetFor=(target,channel,delivery)=>target?.root===channel&&target.provider===P.platform(channel)&&(target.delivery || 'document')===delivery;
    function validate(p,target,caption){
      const publication=P.publication(p,target,caption);
      if(publication.error)throw Error(publication.error);
      return {...publication,caption};
    }
    async function preparePublication(p,target,{items,caption,text},signal,copies){
      const vk=target.provider==='vk';
      const binding=item=>({account:target.account,root:target.root,delivery:p.delivery,size:item.size,mime:item.mime});
      const files=[],uploads=[],optimized=[];
      for(const item of items){
        if(!await d.verify({...item,vkDocument:vk&&item.vkDocument}))throw Error('PREPARED_FILE_MISSING');
        const blob=await d.file(item.id),file={blob,name:item.name,mime:item.mime},cached=item.vkUploaded;
        // Older caches can point to a derived upload. Only reuse the original.
        if(vk&&!cached?.transform&&typeof cached?.attachment==='string'&&/^(?:photo|doc|video)-?\d+_\d+(?:_[a-zA-Z0-9_-]+)?$/.test(cached.attachment)&&Object.entries(binding(item)).every(([k,v])=>cached[k]===v))file.vkAttachment=cached.attachment;
        files.push(file);
        const photo=['image/png','image/jpeg','image/webp'].includes(item.mime);
        const optimize=!vk&&p.optimizePhotos!==false&&(item.mime==='image/webp'||blob.size>10000000);
        let copy;
        if(p.delivery==='media'&&photo&&optimize&&d.optimizePhoto){
          if(!copies.has(item.id))copies.set(item.id,await d.optimizePhoto(new Blob([blob],{type:item.mime})));
          copy=copies.get(item.id);
        }
        const jpeg=copy?.type==='image/jpeg'&&copy.size>0&&copy.size<=9500000;
        if(jpeg){
          uploads.push({...file,blob:copy,mime:'image/jpeg',name:file.name.replace(/\.[^.]+$/,'')+'.jpg'});
          optimized.push({id:item.id,size:copy.size});
        }else uploads.push(file);
      }
      // For automatic photo optimization, preserve an album's originals if Telegram will send documents.
      if(!vk&&uploads.length>1&&uploads.some(f=>!(f.mime==='video/mp4'||['image/png','image/jpeg'].includes(f.mime)&&f.blob.size<=10000000))){
        uploads.splice(0,uploads.length,...files);optimized.length=0;
      }
      const client=vk?d.vk(target,signal):root.MediaLatchCloudTelegram.createTelegram({http:d.http,fetch:d.fetch,telegram:d.telegram,issuer:target.issuer,token:force=>d.token(target,force),root:target.root,account:target.account,delivery:p.delivery,signal});
      if(client.identity){await client.identity();await client.channel(target.root,target.account);}
      return {items,uploads,optimized,binding,client,caption,text};
    }
    async function sendPublication(p,target,prepared,secondary,publishAt){
      const {items,uploads,binding,client,caption,text}=prepared,vk=target.provider==='vk';
      const changeLeg=fn=>update(p.id,r=>{
        const leg=secondary?r.secondary:r;
        if(leg?.state!=='sending'||!sameTarget(leg.target,target))throw Error('POST_CHANGED');
        fn(r,leg);
      });
      // VK retries the same draft leg with one wall.post GUID, including across worker restarts.
      const options={delivery:p.delivery,guid:secondary?p.id+'-2':p.id,signed:p.vkSigned,copyright:p.includeSource&&p.vkNativeSource?P.source(p.source):'',publishDate:publishAt?Math.floor(publishAt/1000):undefined,url:vk?p.buttonUrl:undefined,html:caption.html,linkPreview:caption.linkPreview,hideLinkPreview:p.hideLinkPreview,silent:p.silent,spoiler:p.spoiler,...p.buttonText?{button:{text:p.buttonText,url:p.buttonUrl}}:{}};
      if(vk&&p.vkCloseComments)options.closeComments=true;
      if(!vk&&p.telegramCaptionAbove)options.captionAbove=true;
      if(vk)options.onAttachment=(index,attachment)=>changeLeg(r=>{
        const item=items[index],current=r.items.find(i=>i.id===item.id);
        if(current?.state!=='ready'||current.size!==item.size||current.mime!==item.mime)throw Error('POST_CHANGED');
        current.vkUploaded={...binding(item),attachment};
      });
      const ids=await client.publish(uploads,text,()=>changeLeg((_,leg)=>{leg.maybe=true;}),options);
      if(!Array.isArray(ids)||ids.length!==(vk?1:Math.max(1,uploads.length))||new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<=0))throw Error('CLOUD_PROTOCOL');
      const confirmedAt=now();
      return update(p.id,r=>{
        const leg=secondary?r.secondary:r;
        if(leg?.state!=='sending'||!leg.maybe||!sameTarget(leg.target,target))throw Error('POST_CHANGED');
        leg.state=publishAt?'remote_scheduled':'published';leg.messageIds=ids;leg.error='';
        if(!publishAt||vk)leg.publishedAt=confirmedAt;
        if(!secondary&&r.secondary)r.secondary.state='sending';
      },confirmedAt);
    }
    async function publish(id,target,revision,scheduledAt,publishAt,secondaryTarget){
      if(active.has(id))throw Error('POST_BUSY');
      const control=new AbortController();active.set(id,{control});
      let committed=false,second=false,primaryPlan,secondaryPlan;
      try{
        const p=await update(id,r=>{
          if(r.revision!==revision||!targetFor(target,r.channel,r.delivery))throw Error('POST_CHANGED');
          if(r.collecting||r.upload||r.vkEdit)throw Error('POST_BUSY');
          if(r.secondaryChannel){
            if(scheduledAt!==undefined||publishAt!==undefined)throw Error('POST_SCHEDULE_INVALID');
            if(r.secondaryChannel===r.channel||!targetFor(secondaryTarget,r.secondaryChannel,r.delivery))throw Error('POST_CHANGED');
          }else if(secondaryTarget)throw Error('POST_CHANGED');
          if(r.state==='published'){
            if(!r.secondary||!['pending','failed'].includes(r.secondary.state))throw Error('POST_BUSY');
            if(r.secondary.channel!==r.secondaryChannel||!sameTarget(r.secondary.target,secondaryTarget)||!sameTarget(r.target,target))throw Error('CLOUD_ACCOUNT_CHANGED');
            secondaryPlan=validate(r,secondaryTarget,P.render(r));
            r.secondary.state='sending';r.secondary.error='';r.secondary.maybe=false;
            return;
          }
          const scheduled=scheduledAt!==undefined;
          if(scheduled&&(r.state!=='scheduled'||r.scheduledAt!==scheduledAt||!Number.isSafeInteger(scheduledAt)||scheduledAt>now()||!sameTarget(r.scheduleTarget,target)))throw Error('POST_CHANGED');
          if(!scheduled&&r.state!=='draft')throw Error('POST_BUSY');
          Object.assign(r,P.edits(r));
          const caption=P.render(r);
          primaryPlan=validate(r,target,caption);
          if(secondaryTarget)secondaryPlan=validate(r,secondaryTarget,caption);
          if(publishAt!==undefined&&(scheduled||!P.serverSchedule(target)||!Number.isSafeInteger(publishAt)||publishAt<now()+60000||publishAt>now()+366*86400000))throw Error('POST_SCHEDULE_INVALID');
          r.state='sending';r.target={...target};r.maybe=false;r.error='';
          delete r.scheduleTarget;delete r.scheduledAt;
          if(publishAt!==undefined)r.scheduledAt=publishAt;
          if(secondaryTarget)r.secondary={channel:r.secondaryChannel,target:{...secondaryTarget},state:'pending',maybe:false,error:''};
        });
        committed=true;second=p.state==='published';
        const copies=new Map(),signal=control.signal;
        const secondary=secondaryPlan?await preparePublication(p,secondaryTarget,secondaryPlan,signal,copies):null;
        if(!second){
          const primary=await preparePublication(p,target,primaryPlan,signal,copies);
          await update(id,r=>{r.optimizedPhotos=primary.optimized;});
          const result=await sendPublication(p,target,primary,false,publishAt);
          if(!secondary)return result;
          second=true;
        }
        return await sendPublication(p,secondaryTarget,secondary,true);
      }catch(e){
        if(!committed)throw e;
        return await update(id,r=>{
          const leg=second?r.secondary:r;
          const uncertain=leg.maybe&&!e?.notSent;
          leg.state=uncertain?'uncertain':second?'failed':'draft';
          leg.error=uncertain?'EXPORT_UNCERTAIN':root.MediaLatchCloud.code(e,'CLOUD_UPLOAD_FAILED');
          if(!second&&!uncertain){
            delete r.secondary;
            if(target.provider!=='vk'||leg.error!=='VK_AUTH')delete r.scheduledAt;
          }
        });
      }finally{active.delete(id);}
    }
    async function remove(id,revision,expectedState){
      const p=await d.store.change(id,r=>{
        if(!r){if(revision!==undefined)throw Error('POST_CHANGED');return;}
        const complete=r.state==='published'&&(!r.secondary||r.secondary.state==='published');
        const eligible=expectedState==='settled'?P.recyclable(r):expectedState==='published'?complete:expectedState==='any'||['draft','deleting'].includes(r.state);
        if(revision!==undefined&&(r.revision!==revision||!eligible))throw Error('POST_CHANGED');
        if(r.state==='sending' || r.secondary?.state==='sending' || active.has(id) || r.collecting || r.upload || r.vkEdit)throw Error('POST_BUSY');
        r.state='deleting';r.updatedAt=now();r.revision++;return r;
      });
      if(!p)return;
      for(const i of p.items)await d.remove(i.id);
      for(const i of [...(p.garbage || []),...(p.upload?[p.upload]:[])])await d.remove(i.id);
      await d.store.change(id,r=>{if(r?.state==='sending' || r?.collecting)throw Error('POST_BUSY');return null;});
    }
    async function reserve(id,file,revision,collecting=false){
      if(!file || !Number.isSafeInteger(file.size) || file.size<1 || file.size>P.FILE || (typeof file.mime!=='string'||file.mime.length>127||file.mime&&!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(file.mime)) || typeof file.name!=='string' || !file.name || file.name.length>240 || /[\\/\x00-\x1f]/.test(file.name))throw Error('POST_INVALID');
      return d.store.change(id,(p,rows)=>{
        if(!p || p.state!=='draft' || !!p.collecting!==collecting || p.upload || p.revision!==revision)throw Error('POST_CHANGED');
        if(P.platform(p.channel)!=='vk'&&!['image/png','image/jpeg','image/gif','image/webp','video/mp4'].includes(file.mime))throw Error('POST_FILE_INVALID');
        if(file.replace && !p.items.some(i=>i.id===file.replace))throw Error('POST_INVALID');
        if(!file.replace && p.items.length>=P.MEDIA)throw Error('POST_LIMIT');
        if(usedBytes(rows)+file.size>P.BYTES)throw Error('POST_LIMIT');
        p.upload={id:'job-post-'+(d.id?d.id():crypto.randomUUID()),name:file.name,size:file.size,mime:file.mime || 'application/octet-stream',vkDocument:P.platform(p.channel)==='vk',replace:file.replace || '',createdAt:now()};p.revision++;p.updatedAt=now();return p;
      });
    }
    async function commit(id,fileId,cancel=false,savedRef){
      const p=await d.store.get(id),u=p?.upload;
      if(!u || u.id!==fileId || u.cleaning || p.state!=='draft')throw Error('POST_CHANGED');
      if(cancel || !await d.verify(u)){
        await d.remove(u.id);await update(id,r=>{if(r.state!=='draft' || r.upload?.id!==u.id)throw Error('POST_CHANGED');delete r.upload;});
        if(!cancel)throw Error('POST_FILE_INVALID');return d.store.get(id);
      }
      await update(id,r=>{
        if(r.state!=='draft' || r.upload?.id!==u.id || r.upload.cleaning)throw Error('POST_CHANGED');
        const old=r.items.find(i=>i.id===u.replace),item={id:u.id,name:u.name,size:u.size,mime:u.mime,...u.vkDocument?{vkDocument:true}:{},state:'ready',index:old?.index ?? r.items.length,...savedRef?{savedRef}:{}};
        if(old){r.items[r.items.indexOf(old)]=item;r.excludedItems=r.excludedItems?.map(id=>id===old.id?item.id:id) || [];(r.garbage || (r.garbage=[])).push({id:old.id,size:old.size || 0});}else r.items.push(item);
        delete r.upload;r.error='';
      });
      // Old bytes remain charged and referenced until cleanup succeeds; failed replacement never loses the original.
      const old=p.items.find(i=>i.id===u.replace);if(old){try{await d.remove(old.id);await update(id,r=>{r.garbage=r.garbage.filter(i=>i.id!==old.id);});}catch{}}
      return d.store.get(id);
    }
    async function fromSaves(id,checks){
      if(!Array.isArray(checks) || !checks.length || checks.length>P.MEDIA)throw Error('POST_LIMIT');
      if(imports.has(id))throw Error('POST_BUSY');
      imports.add(id);let lease,index=0;
      try{
        const p=await d.store.get(id);
        if(!p || p.state!=='draft' || !p.collecting || p.items.length || p.upload || p.expected!==checks.length)throw Error('POST_CHANGED');
        for(index=0;index<checks.length;index++){
          const check=checks[index],blob=await savedBlob(check);
          const current=await d.store.get(id),reserved=await reserve(id,{name:check.name,size:blob.size,mime:blob.type},current.revision,true);
          lease=reserved.upload;
          await d.write(lease.id,blob);
          await commit(id,lease.id,false,{jobId:check.id,op:check.op});lease=null;
        }
      }catch(e){
        if(lease)await commit(id,lease.id,true).catch(()=>{});
        if(e.name==='QuotaExceededError')e=Error('STORAGE_QUOTA');
        e.failedIndex=index;throw e;
      }finally{imports.delete(id);}
    }
    async function savedBlob(check){
      const blob=await d.original(check);
      if(!blob || blob.type!==check.mime || !blob.size)throw Error('POST_FILE_INVALID');
      if(Number.isSafeInteger(check.size)&&blob.size!==check.size)throw Error('POST_ORIGINAL_UNVERIFIED');
      if(blob.size>P.FILE)throw Error('POST_LIMIT');
      return blob;
    }
    async function savedEligible(checks){
      const eligible=[];
      for(const check of checks){
        const row={id:check.id,op:check.op,name:check.name};
        try{
          const meta=await d.inspectOriginal(check);
          if(meta && meta.type===check.mime && meta.size>0 && meta.size<=P.FILE)eligible.push({...row,...meta.unverified||Number.isSafeInteger(check.size)&&meta.size!==check.size?{unverified:true}:{}});
        }
        catch(e){if(e?.message==='POST_ORIGINAL_UNVERIFIED')eligible.push({...row,unverified:true});}
      }
      return eligible;
    }
    async function discardAppend(id,lease,revision){
      // The list snapshot can still contain the lease after its files became draft items.
      const current=await d.store.get(id);
      if(current?.append?.[0]?.id!==lease[0].id || revision!==undefined && current.revision!==revision)return;
      for(const item of lease)await d.remove(item.id);
      await d.store.change(id,p=>{
        if(!p || p.append?.[0]?.id!==lease[0].id)return;
        delete p.append;p.collecting=false;return p;
      });
    }
    async function appendSaves(id,revision,checks,credit){
      if(!Array.isArray(checks) || !checks.length || checks.length>P.MEDIA)throw Error('POST_LIMIT');
      if(imports.has(id))throw Error('POST_BUSY');
      imports.add(id);let lease;
      try{
        const admissible=p=>{
          if(!p || p.state!=='draft' || p.collecting || p.upload || p.revision!==revision)throw Error('POST_CHANGED');
          if(p.items.length+checks.length>P.MEDIA)throw Error('POST_LIMIT');
        };
        admissible(await d.store.get(id));
        const blobs=[];for(const check of checks)blobs.push(await savedBlob(check));
        const reserved=await d.store.change(id,(p,rows)=>{
          admissible(p);
          if(usedBytes(rows)+blobs.reduce((n,b)=>n+b.size,0)>P.BYTES)throw Error('POST_LIMIT');
          p.append=checks.map((check,i)=>({id:'job-post-'+(d.id?d.id():crypto.randomUUID()),name:check.name,size:blobs[i].size,mime:blobs[i].type}));
          p.collecting=true;return p;
        });
        lease=reserved.append;
        for(let i=0;i<lease.length;i++){
          await d.write(lease[i].id,blobs[i]);
          if(!await d.verify(lease[i]))throw Error('POST_FILE_INVALID');
        }
        return await update(id,p=>{
          if(p.state!=='draft' || p.revision!==revision || p.append?.[0]?.id!==lease[0].id)throw Error('POST_CHANGED');
          p.items=[...p.items,...lease.map((item,i)=>({...item,state:'ready',savedRef:{jobId:checks[i].id,op:checks[i].op}}))].map((item,index)=>({...item,index}));
          if(credit?.source && !p.source && !p.author && !p.authorLinkText && !p.fandom && !p.translator && !p.tags)Object.assign(p,credit);
          delete p.append;p.collecting=false;p.error='';
        });
      }catch(e){
        if(lease)await discardAppend(id,lease).catch(()=>{});
        throw e.name==='QuotaExceededError'?Error('STORAGE_QUOTA'):e;
      }finally{imports.delete(id);}
    }
    return {prepare,stop,list,publish,remove,reserve,commit,fromSaves,savedEligible,appendSaves,active};
  }
  root.MediaLatchPosting={create};
})(globalThis);
