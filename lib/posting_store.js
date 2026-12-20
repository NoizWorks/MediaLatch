// Private local post drafts. Source metadata and OPFS ids never enter chrome.storage or backups.
(function(root){
  const LIMIT=20,MEDIA=10,BYTES=200000000,FILE=50000000,ID=/^post-[a-f0-9-]{36}$/;
  const error=code=>{throw Error(code);};
  const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const DEFAULT_FIELDS=['sourceTemplate','translator','signatureText','signatureUrl','authorLinkText','authorLinkTarget','embedTarget','embedUrl','embedSmall','embedAbove','vkNativeSource','vkSigned','includeSource','copySourceText','tags'];
  const PRESET_FIELDS=[...DEFAULT_FIELDS,'delivery','publishMode','creditMode','hideLinkPreview','spoiler','silent','vkCloseComments','telegramCaptionAbove','buttonText','buttonUrl','optimizePhotos','secondaryChannel'];
  const CHANNEL=/^(?:-(?:100[0-9]{3,16}|[1-9][0-9]{12,15})|vk:-?[1-9][0-9]{0,14})$/;
  const platform=channel=>channel?.startsWith('vk:')?'vk':'telegram';
  const draftTextLimit=channel=>platform(channel)==='vk'?15895:10000;
  const serverSchedule=target=>target?.provider==='vk'||target?.provider==='telegram'&&target.issuer?.startsWith('mtproto:');
  const scheduleTimeValid=(when,now)=>Number.isSafeInteger(when)&&when>=now+60000&&when<=now+366*86400000;
  const PRESET_ID=/^preset-[a-f0-9-]{36}$/;
  const BUILTIN_PRESETS=['standard','author','channel','spoiler'];
  function linkUrl(value){if(typeof value!=='string' || value.length>2048 || /[\x00-\x20\x7f]/.test(value))return '';try{const u=new URL(value);return u.protocol==='https:' && !u.username && !u.password?u.href:'';}catch{return '';}}
  const unescape=s=>s.replace(/&(?:amp|lt|gt|quot|#39|#x[0-9a-f]+|#\d+);/gi,e=>{const n=/^&#/i.test(e)?parseInt(e.slice(/^&#x/i.test(e)?3:2,-1),/^&#x/i.test(e)?16:10):null;return n!==null?Number.isInteger(n)&&n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):e:({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}[e.toLowerCase()] || e);});
  const vkMentions=input=>Array.from(input.matchAll(/\[((?:id|club|public)[1-9][0-9]*)\|([^\[\]|\r\n]+)\]/g),m=>({start:m.index,end:m.index+m[0].length,text:m[2],url:'https://vk.ru/'+m[1],wire:m[0]}));
  // Flat HTTPS links, plus native mentions when editing a VK post.
  function inline(value,vk=false){
    const input=String(value || ''),parts=[],matches=[];
    const htmlRe=/<a href="([^"<>]*)">([^<>]*)<\/a>/g;
    const markdownRe=/\[([^\[\]\r\n]*)\]\((https:\/\/[^()\s<>]+)\)/g;
    const nested=label=>/<a href="|\[[^\[\]\r\n]*\]\([^\)\r\n]*\)/.test(label);
    const nestedMarkdown=(start,end)=>{const prefix=input.slice(0,start);return prefix.lastIndexOf('[')>prefix.lastIndexOf(']') && /^]\(/.test(input.slice(end));};
    for(const m of input.matchAll(htmlRe)){
      const prefix=input.slice(0,m.index);
      if(nested(m[2]) || nestedMarkdown(m.index,m.index+m[0].length) || prefix.lastIndexOf('<a href="')>prefix.lastIndexOf('</a>'))continue;
      const url=linkUrl(unescape(m[1]));if(!url)continue;
      matches.push({start:m.index,end:m.index+m[0].length,text:unescape(m[2]),url});
    }
    for(const m of input.matchAll(markdownRe)){
      const prefix=input.slice(0,m.index);
      if(nested(m[1]) || nestedMarkdown(m.index,m.index+m[0].length) || prefix.lastIndexOf('<a href="')>prefix.lastIndexOf('</a>'))continue;
      const url=linkUrl(m[2]);if(!url)continue;
      matches.push({start:m.index,end:m.index+m[0].length,text:m[1],url});
    }
    if(vk)matches.push(...vkMentions(input));
    matches.sort((a,b)=>a.start-b.start || a.end-b.end);
    let at=0;
    for(const match of matches){
      if(match.start<at)continue;
      if(match.start>at)parts.push({text:input.slice(at,match.start)});
      parts.push(match);at=match.end;
    }
    if(at<input.length)parts.push({text:input.slice(at)});
    return {parts,text:parts.map(p=>p.text).join(''),html:parts.map(p=>p.url?'<a href="'+escape(p.url)+'">'+escape(p.text)+'</a>':escape(p.text)).join('')};
  }
  function wrapLink(text,start,end,url,label,vk=false){
    const target=linkUrl(url);if(!target || typeof text!=='string' || !Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>text.length||typeof label!=='string'||!label)error('POST_LINK_INVALID');
    for(const p of inline(text,vk).parts)if(p.url && (start<p.end&&end>p.start || start===end&&start>p.start&&start<p.end))error('POST_LINK_INVALID');
    const markup='<a href="'+escape(target)+'">'+escape(label)+'</a>',value=text.slice(0,start)+markup+text.slice(end);if(value.length>10000)error('POST_TEXT_LIMIT');return {value,caret:start+markup.length};
  }
  function extractTags(value,linked=false){
    const tags=[],take=text=>text.replace(/#[\p{L}\p{N}_]+/gu,tag=>{tags.push(tag);return '';});
    const text=linked?inline(value).parts.map(p=>p.url?'<a href="'+escape(p.url)+'">'+escape(p.text)+'</a>':take(p.text)).join(''):take(value);
    return {text:text.trim(),tags:[...new Set(tags)]};
  }
  function mergeTags(...values){
    const tags=new Map();
    for(const value of values)for(const tag of String(value || '').match(/#[\p{L}\p{N}_]+/gu) || []){
      const key=tag.toLowerCase();
      if(!tags.has(key))tags.set(key,tag);
    }
    const result=[];
    let length=0;
    for(const tag of tags.values()){
      length+=tag.length+Number(result.length>0);
      if(length>1000)break;
      result.push(tag);
    }
    return result.join(' ');
  }
  function sourceTextEdit(d,enabled){
    return {copySourceText:enabled,...typeof d.originalText==='string'&&d.sourceTextManaged!==false?
      {text:enabled?d.originalText:'',textFormat:'plain'}:{}};
  }
  function authorTarget(d){return d.authorLinkTarget==='profile'?linkUrl(d.authorProfile)||source(d.source):d.authorLinkTarget==='share'?linkUrl(d.shareSource)||source(d.source):source(d.source);}
  function signatureLinks(d){
    const links=inline(d.signatureText).parts.filter(p=>p.url),unique=links.filter((p,i)=>links.findIndex(x=>x.url===p.url)===i);
    return unique.length?unique.map((p,i)=>({key:'signature:'+i,text:p.text,url:p.url})):d.signatureText&&linkUrl(d.signatureUrl)?[{key:'signature',text:d.signatureText,url:linkUrl(d.signatureUrl)}]:[];
  }
  function previewOptions(d,paragraphs){
    if(!paragraphs)return render(d).linkPreview;
    const target=d.embedTarget ?? (d.hideLinkPreview===false?'source':'none'),links=signatureLinks(d),url=target==='author'?linkUrl(d.authorProfile):target==='signature'?links[0]?.url:target.startsWith('signature:')?links.find(p=>p.key===target)?.url:target==='source'?source(d.source):target==='custom'?linkUrl(d.embedUrl):'';
    // Telegram accepts an explicit preview URL independently of the message's visible links.
    return url&&!sourceEmbedDisabled(d,target)?{is_disabled:false,url,prefer_small_media:d.embedSmall!==false,prefer_large_media:d.embedSmall===false,show_above_text:d.embedAbove===true}:{is_disabled:true};
  }
  const sourceEmbedDisabled=(d,target)=>d.includeSource===false&&(target==='source'||target==='author');
  function render(d){
    const ru=d.language==='ru',url=authorTarget(d),author=d.author || '',lines=[],html=[],parts=[];
    const line=(text,markup,tokens=[{text}])=>{lines.push(text);html.push(markup===undefined?escape(text):markup);parts.push(tokens);};
    if(d.fandom)line('FD: '+d.fandom);
    const postUrl=source(d.source),template=typeof d.sourceTemplate==='string'?d.sourceTemplate.trim():'';
    if(d.includeSource===false && author.trim()){
      const label=[d.authorLinkText,template.includes('{source}')?'':template].find(value=>value?.includes('{author}'));
      const credit=label?.split('{author}').join(author).trim();
      line(credit || (ru?'Автор: ':'Author: ')+author);
    }else if(d.includeSource && postUrl && template){
      const value=author?template:(ru?'Источник: {source}':'Source: {source}'),tokens=[];
      for(const part of value.split(/(\{author\}|\{source\})/))if(part)tokens.push(part==='{author}'?{text:author}:part==='{source}'?{text:postUrl,url:postUrl}:{text:part});
      line(tokens.map(p=>p.text).join(''),tokens.map(p=>p.url?'<a href="'+escape(p.url)+'">'+escape(p.text)+'</a>':escape(p.text)).join(''),tokens);
    }else if(d.includeSource && url && !template){
      if(d.authorLinkText || d.creditMode==='linked_author' && author){const prefix=ru?'Автор: ':'Author: ',custom=typeof d.authorLinkText==='string'&&d.authorLinkText,anchor=custom?custom.split('{author}').join(author):author,label=custom?anchor:prefix+author;line(label,(custom?'':escape(prefix))+'<a href="'+escape(url)+'">'+escape(anchor)+'</a>',custom?[{text:anchor,url}]:[{text:prefix},{text:author,url}]);}
      else line(url,undefined,[{text:url,url}]);
    }
    if(d.translator)line((ru?'Перевод: ':'Credit: ')+d.translator);
    const text=d.textFormat==='links'?inline(d.text):{text:d.text || '',html:escape(d.text || ''),parts:[{text:d.text || ''}]};
    const signatureInput=d.signatureText || '',parsedSignature=inline(signatureInput),hasInlineSignature=parsedSignature.parts.some(p=>p.url);
    const signature=hasInlineSignature?parsedSignature:{text:signatureInput,html:escape(signatureInput),parts:[{text:signatureInput}]};
    const signatureUrl=hasInlineSignature?'':linkUrl(d.signatureUrl);
    const sections=[text.text,lines.join('\n'),d.tags || '',signature.text].filter(Boolean),markup=[text.html,html.join('\n'),escape(d.tags || ''),signatureUrl&&signature.text?'<a href="'+escape(signatureUrl)+'">'+escape(signature.text)+'</a>':signature.html].filter(Boolean);
    const paragraphs=[];if(text.text)paragraphs.push(text.parts);if(lines.length)paragraphs.push(parts.flatMap((p,i)=>i?[{text:'\n'},...p]:p));if(d.tags)paragraphs.push([{text:d.tags}]);if(signature.text)paragraphs.push(hasInlineSignature?signature.parts.map(p=>p.url?{text:p.text,url:p.url,start:p.start,end:p.end}:{text:p.text}):[{text:signature.text,...signatureUrl?{url:signatureUrl}:{}}]);
    return {text:sections.join('\n\n'),html:markup.join('\n\n'),paragraphs,linkPreview:previewOptions(d,paragraphs)};
  }
  function vkCaptionParts(d){
    const native=d.vkNativeSource&&source(d.source);
    return render({...d,sourceTemplate:''}).paragraphs.map(row=>row.flatMap(p=>{
      if(!p.url){
        const parts=[];let start=0;
        for(const match of vkMentions(p.text)){
          if(match.start>start)parts.push({text:p.text.slice(start,match.start)});
          parts.push(match);
          start=match.end;
        }
        if(start<p.text.length)parts.push({text:p.text.slice(start)});
        return parts;
      }
      if(p.url===native)return p.text.trim()===p.url?[]:[{text:p.text}];
      const label=p.text.trim();if(label===p.url)return [{text:p.url,url:p.url}];
      const vk=/^https:\/\/(?:vk\.com|vk\.ru)\/(id|club|public)([1-9][0-9]*)\/?$/.exec(p.url);
      if(vk&&label&&!/[\[\]|\r\n]/.test(p.text)&&!/^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)/i.test(label))return [{...p,wire:'['+(vk[1]==='id'?'id':'club')+vk[2]+'|'+p.text+']'}];
      return [{text:p.text+' ('},{text:p.url,url:p.url},{text:')'}];
    })).filter(row=>row.length);
  }
  const vkCaption=d=>vkCaptionParts(d).map(row=>row.map(part=>part.wire??part.text).join('')).join('\n\n');
  const caption=d=>platform(d.channel)==='vk'?vkCaption(d):render(d).text;
  const selectedItems=d=>d.items.filter(i=>!d.excludedItems?.includes(i.id));
  function publication(d,target,formatted=render(d)){
    const vk=target.provider==='vk',textOnly=d.publishMode==='text';
    const items=textOnly?[]:selectedItems(d),text=vk?vkCaption(d):formatted.text;
    const limit=vk?15895:textOnly?4096:1024;
    let error='';
    if(!textOnly&&!items.length)error='POST_NO_MEDIA';
    else if(items.length>MEDIA)error='POST_ALBUM_LIMIT';
    else if(items.some(i=>i.state!=='ready'))error='POST_BUSY';
    else if(textOnly&&!text.trim())error='POST_TEXT_REQUIRED';
    else if(text.length>limit)error='POST_TEXT_LIMIT';
    else if(vk&&d.delivery==='media'&&items.some(i=>!/\.gif$/i.test(i.name)&&!['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'].includes(i.mime)))error='POST_FILE_INVALID';
    else if(!vk){
      if(formatted.html.length>30000)error='POST_FORMAT_LIMIT';
      else if(textOnly&&(d.embedTarget??'none')!=='none'&&!sourceEmbedDisabled(d,d.embedTarget)&&formatted.linkPreview.is_disabled)error='POST_EMBED_INVALID';
      else if(d.buttonText&&target.issuer?.startsWith('mtproto:'))error='POST_BUTTON_ACCOUNT';
      else if(d.buttonText&&items.length>1)error='POST_BUTTON_ALBUM';
    }
    return {items,text,limit,error};
  }
  function source(value){if(!value)return '';const known=root.ImageSaverFeedback?.safePostUrl(value);if(known)return known;try{const u=new URL(value);if(!['http:','https:'].includes(u.protocol) || u.username || u.password)throw Error();u.hash='';const query=u.searchParams,picture=u.pathname.endsWith('/picture.php')&&/^[?][/]?[0-9]+(?=[/]|&|$)/.exec(u.search);u.search=picture?picture[0]:u.pathname.endsWith('/picture.php')&&/^[0-9]+$/.test(query.get('id')||'')?'?id='+query.get('id'):u.pathname==='/index.php'&&query.get('page')==='post'&&query.get('s')==='view'&&/^\d+$/.test(query.get('id')||'')?'?page=post&s=view&id='+query.get('id'):'';return u.href.length<=2048?u.href:'';}catch{return '';}}
  function edits(v){
    if(!v || typeof v.text!=='string' || typeof v.includeSource!=='boolean' || !['document','media'].includes(v.delivery) || typeof v.channel!=='string' || v.channel && !CHANNEL.test(v.channel) || v.text.length>draftTextLimit(v.channel))error('POST_INVALID');
    if(v.platform!==undefined&&v.platform!==platform(v.channel))error('POST_INVALID');
    const out={text:v.text,includeSource:v.includeSource,delivery:v.delivery,channel:v.channel,platform:platform(v.channel)};
    for(const key of ['copySourceText','sourceTextManaged','tagsEdited']){
      if(v[key]!==undefined&&typeof v[key]!=='boolean')error('POST_INVALID');
      if(v[key]!==undefined)out[key]=v[key];
    }
    if(v.excludedItems!==undefined && (!Array.isArray(v.excludedItems)||v.excludedItems.length>MEDIA||new Set(v.excludedItems).size!==v.excludedItems.length||v.excludedItems.some(id=>typeof id!=='string'||!/^job-post-[a-f0-9-]{36}$/.test(id)||Array.isArray(v.items)&&!v.items.some(i=>i.id===id))))error('POST_INVALID');
    out.excludedItems=v.excludedItems?.slice() || [];
    if(v.secondaryChannel!==undefined && (typeof v.secondaryChannel!=='string'||v.secondaryChannel && (!CHANNEL.test(v.secondaryChannel)||v.secondaryChannel===v.channel)))error('POST_INVALID');out.secondaryChannel=v.secondaryChannel || '';
    for(const [key,max] of [['sourceTemplate',1000],['author',128],['fandom',160],['translator',160],['tags',1000],['authorLinkText',160],['signatureText',4096],['signatureUrl',2048],['embedUrl',2048],['buttonText',64],['buttonUrl',2048]]){if(v[key]!==undefined && (typeof v[key]!=='string' || v[key].length>max))error('POST_INVALID');out[key]=v[key] || '';}
    if(/[{}]/.test(out.sourceTemplate.replace(/\{(?:author|source)\}/g,'')))error('POST_INVALID');
    if(out.signatureUrl && !linkUrl(out.signatureUrl))error('POST_LINK_INVALID');
    if(out.embedUrl && !linkUrl(out.embedUrl))error('POST_LINK_INVALID');
    if(out.buttonUrl && !linkUrl(out.buttonUrl) || !!out.buttonText.trim()!==!!out.buttonUrl)error('POST_BUTTON_INVALID');
    for(const [key,allowed,fallback] of [['authorLinkTarget',['post','profile','share'],'post'],['embedTarget',['none','author','source','signature','custom'],v.hideLinkPreview===false?'source':'none'],['publishMode',['media','text'],'media'],['textFormat',['plain','links'],'plain']]){if(v[key]!==undefined && !allowed.includes(v[key]) && !(key==='embedTarget'&&typeof v[key]==='string'&&/^signature:[0-9]{1,3}$/.test(v[key])))error('POST_INVALID');out[key]=v[key] ?? fallback;}
    if(v.language!==undefined && !['en','ru'].includes(v.language))error('POST_INVALID');
    if(v.creditMode!==undefined && !['linked_author','raw_url'].includes(v.creditMode))error('POST_INVALID');
    Object.assign(out,{creditMode:out.authorLinkText?'linked_author':v.creditMode || 'raw_url',language:v.language==='ru'?'ru':'en'});
    for(const key of ['hideLinkPreview','spoiler','silent','vkNativeSource','vkSigned','vkCloseComments','telegramCaptionAbove']){if(v[key]!==undefined && typeof v[key]!=='boolean')error('POST_INVALID');out[key]=v[key]===undefined?key==='hideLinkPreview':v[key];}
    for(const key of ['embedSmall','embedAbove']){if(v[key]!==undefined && typeof v[key]!=='boolean')error('POST_INVALID');out[key]=v[key] ?? key==='embedSmall';}
    if(v.optimizePhotos!==undefined&&typeof v.optimizePhotos!=='boolean')error('POST_INVALID');out.optimizePhotos=v.optimizePhotos!==false;
    return out;
  }
  function defaults(value){const clean=edits({text:'',includeSource:true,delivery:'media',channel:'',...value});return Object.fromEntries(DEFAULT_FIELDS.filter(k=>clean[k]!==undefined).map(k=>[k,clean[k]]));}
  function presetFormat(value){
    const clean=edits({text:'',includeSource:true,delivery:'media',channel:'',...value});
    // An older preset inherits the source template. An explicitly saved empty template clears it.
    const optional=['sourceTemplate','tags','copySourceText'];
    return Object.fromEntries(PRESET_FIELDS.filter(key=>!optional.includes(key)||value?.[key]!==undefined).map(key=>[key,clean[key]]));
  }
  function builtinPreset(id,value){
    if(!BUILTIN_PRESETS.includes(id))error('POST_PRESET_INVALID');
    const base={...presetFormat(value),includeSource:true,authorLinkText:'*****',creditMode:'linked_author',delivery:'media',publishMode:'media',embedTarget:'none',hideLinkPreview:true,spoiler:false};
    if(id==='spoiler')base.spoiler=true;
    if(id==='author'||id==='channel')Object.assign(base,{publishMode:'text',embedTarget:id==='author'?'author':'signature',hideLinkPreview:false});
    return base;
  }
  function presetLibrary(value){
    if(value===undefined)return {items:[],defaults:{}};
    if(!value||!Array.isArray(value.items)||!value.defaults||typeof value.defaults!=='object'||Array.isArray(value.defaults))error('POST_PRESET_INVALID');
    const items=value.items.map(p=>{
      if(!p||typeof p.id!=='string'||!PRESET_ID.test(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>64||/[\x00-\x1f\x7f]/.test(p.name)||typeof p.channel!=='string'||!CHANNEL.test(p.channel)||!p.format||typeof p.format!=='object'||Array.isArray(p.format))error('POST_PRESET_INVALID');
      if(p.platform!==undefined&&p.platform!==platform(p.channel))error('POST_PRESET_INVALID');return {id:p.id,name:p.name.trim(),channel:p.channel,platform:platform(p.channel),format:presetFormat({...p.format,channel:p.channel,platform:platform(p.channel)})};
    });
    if(new Set(items.map(p=>p.id)).size!==items.length||Object.keys(value.defaults).length>20)error('POST_PRESET_INVALID');
    const targets={};
    for(const [channel,id]of Object.entries(value.defaults)){
      if(!CHANNEL.test(channel)||typeof id!=='string'||!items.some(p=>p.id===id&&p.channel===channel))error('POST_PRESET_INVALID');
      targets[channel]=id;
    }
    return {items,defaults:targets};
  }
  const RECEIPTS='post-receipts-v1',RECEIPT_TTL=180*86400000,RECEIPT_LIMIT=2000;
  function receiptSource(value){
    const url=(root.ImageSaverFeedback || root.MediaLatchShareLinks)?.safePostUrl(value) || '';
    return url.replace(/^https:\/\/x\.com\/.+\/status\/(\d+)$/,'https://x.com/i/web/status/$1');
  }
  function retainedReceipts(row,now){
    return Array.isArray(row?.value)?row.value.filter(r=>r && typeof r.source==='string' && typeof r.channel==='string' && CHANNEL.test(r.channel) && Number.isSafeInteger(r.at) && r.at>now-RECEIPT_TTL):[];
  }
  function database(idb,changed){
    let opening;
    const open=()=>opening || (opening=new Promise((resolve,reject)=>{const r=idb.open('medialatch-posts',2);let blocked=false;
      r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('drafts'))r.result.createObjectStore('drafts',{keyPath:'id'});if(!r.result.objectStoreNames.contains('preferences'))r.result.createObjectStore('preferences',{keyPath:'id'});};
      r.onblocked=()=>{blocked=true;opening=null;reject(Error('STORAGE_BLOCKED'));};r.onerror=()=>{opening=null;reject(Error('STORAGE_FAILED'));};
      r.onsuccess=()=>{if(blocked){r.result.close();return;}r.result.onversionchange=()=>{r.result.close();opening=null;};resolve(r.result);};
    }));
    const all=()=>open().then(db=>new Promise((resolve,reject)=>{const tx=db.transaction('drafts','readonly'),r=tx.objectStore('drafts').getAll();tx.oncomplete=()=>resolve(r.result);tx.onabort=tx.onerror=()=>reject(Error('STORAGE_FAILED'));}));
    const change=(id,fn,confirmedAt)=>open().then(db=>new Promise((resolve,reject)=>{if(!ID.test(id))return reject(Error('POST_INVALID'));const tx=db.transaction(confirmedAt===undefined?'drafts':['drafts','preferences'],'readwrite'),s=tx.objectStore('drafts'),r=s.getAll();let result,failure;
      r.onsuccess=()=>{try{
        const rows=r.result,d=rows.find(d=>d.id===id),revision=d?.revision,state=d?.state;
        let sibling;
        result=fn(d,rows,(key,replacement)=>{
          if(key===id||sibling||!rows.some(row=>row.id===key&&row.state==='draft')||replacement!==null&&replacement?.id!==key)error('POST_CHANGED');
          sibling={key,replacement};
        });
        if(result?.id===id && (Number.isSafeInteger(revision) && (!Number.isSafeInteger(result.revision) || result.revision<revision) || state==='published' && !['published','deleting'].includes(result.state)))error('POST_CHANGED');
        if(result===null)s.delete(id);else if(result)s.put(result);
        if(sibling){if(sibling.replacement===null)s.delete(sibling.key);else s.put(sibling.replacement);}
        const secondary=result?.secondary;
        const confirmedChannel=result?.state==='published' && secondary?.state==='published' && (secondary.publishedAt===confirmedAt || secondary.manualPublishedAt===confirmedAt)?secondary.channel:
          result?.state==='published' && (result.publishedAt===confirmedAt || result.manualPublishedAt===confirmedAt)?result.channel:'';
        if(confirmedAt!==undefined && confirmedChannel){
          const source=receiptSource(result.source),channel=confirmedChannel;
          if(source&&CHANNEL.test(channel)){
            const preferences=tx.objectStore('preferences'),request=preferences.get(RECEIPTS);
            request.onsuccess=()=>{
              try{
                const retained=retainedReceipts(request.result,confirmedAt),match=retained.find(row=>row.source===source&&row.channel===channel);
                const value=retained.filter(row=>row!==match);
                value.push({source,channel,at:Math.max(match?.at || 0,confirmedAt)});
                value.sort((a,b)=>b.at-a.at || a.source.localeCompare(b.source) || a.channel.localeCompare(b.channel));
                preferences.put({id:RECEIPTS,value:value.slice(0,RECEIPT_LIMIT)});
              }catch(e){failure=e;tx.abort();}
            };
          }
        }
      }catch(e){failure=e;tx.abort();}};
      tx.oncomplete=()=>{resolve(result);if(result===null || result?.id===id)try{changed?.();}catch(_) {}};tx.onabort=tx.onerror=()=>reject(failure || Error('STORAGE_FAILED'));
    }));
    const translator=(channel,value)=>open().then(db=>new Promise((resolve,reject)=>{if(!CHANNEL.test(channel))return resolve(null);const tx=db.transaction('preferences',value===undefined?'readonly':'readwrite'),s=tx.objectStore('preferences'),r=value===undefined?s.get(channel):s.put({id:channel,value:String(value).slice(0,160)});tx.oncomplete=()=>resolve(value===undefined?r.result?.value ?? null:value);tx.onabort=tx.onerror=()=>reject(Error('STORAGE_FAILED'));}));
    const presets=fn=>open().then(db=>new Promise((resolve,reject)=>{
      const tx=db.transaction('preferences',fn?'readwrite':'readonly'),s=tx.objectStore('preferences'),r=s.get('post-presets-v1');let result,failure;
      r.onsuccess=()=>{try{const value=presetLibrary(r.result?.value);result=fn?presetLibrary(fn(value)):value;if(fn)s.put({id:'post-presets-v1',value:result});}catch(e){failure=e;tx.abort();}};
      tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(failure||Error('STORAGE_FAILED'));
    }));
    const channelDefaults=fn=>open().then(db=>new Promise((resolve,reject)=>{
      const tx=db.transaction('preferences',fn?'readwrite':'readonly'),s=tx.objectStore('preferences'),id='post-defaults-v1',r=s.get(id);
      let value,failure;
      r.onsuccess=()=>{try{value=fn?fn(r.result?.value):r.result?.value;if(fn)s.put({id,value});}catch(e){failure=e;tx.abort();}};
      tx.oncomplete=()=>resolve(value);tx.onabort=tx.onerror=()=>reject(failure || Error('STORAGE_FAILED'));
    }));
    const priorPublication=(value,channel,now)=>open().then(db=>new Promise((resolve,reject)=>{
      const source=receiptSource(value);
      if(!source || !CHANNEL.test(channel))return resolve(null);
      const tx=db.transaction('preferences','readonly'),r=tx.objectStore('preferences').get(RECEIPTS);
      tx.oncomplete=()=>resolve(retainedReceipts(r.result,now).find(row=>row.source===source&&row.channel===channel)?.at ?? null);
      tx.onabort=tx.onerror=()=>reject(Error('STORAGE_FAILED'));
    }));
    const get=id=>open().then(db=>new Promise((resolve,reject)=>{
      const tx=db.transaction('drafts','readonly'),r=tx.objectStore('drafts').get(id);
      tx.oncomplete=()=>resolve(r.result);tx.onabort=tx.onerror=()=>reject(Error('STORAGE_FAILED'));
    }));
    return {all,change,translator,presets,channelDefaults,priorPublication,get};
  }
  function recyclable(post){
    const confirmed=post.state==='remote_scheduled'||post.state==='published'&&(!post.secondary||post.secondary.state==='published');
    return confirmed&&!post.vkEdit&&post.target?.root===post.channel&&Array.isArray(post.messageIds)&&post.messageIds.some(id=>Number.isSafeInteger(id)&&id>0);
  }
  root.MediaLatchPosts={database,platform,draftTextLimit,serverSchedule,scheduleTimeValid,vkCaption,vkCaptionParts,caption,render,publication,source,edits,defaults,presetFormat,builtinPreset,presetLibrary,PRESET_FIELDS,PRESET_ID,BUILTIN_PRESETS,inline,wrapLink,extractTags,mergeTags,sourceTextEdit,linkUrl,escape,authorTarget,signatureLinks,previewOptions,selectedItems,recyclable,LIMIT,MEDIA,BYTES,FILE,ID,CHANNEL};
})(globalThis);
