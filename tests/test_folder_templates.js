const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {pathToFileURL}=require('node:url');
require('../lib/folder_path.js');require('../lib/sites.js');
const F=globalThis.ImageSaverFolderPath;
let checks=0;
const ok=(value,message)=>{assert(value,message);checks++;};
const at=Date.UTC(2026,9,21,18,35,12),old=Date.UTC(2020,0,2);
const base={root:'Media',site:'x',author:'owner',type:'pic',ext:'.jpg',createdAt:at};
const dirs=opts=>F.resolveFolderSegments({...base,...opts}).join('/');
ok(F.templateName('opaque.jpg','site-original',{site:'pixiv',index:2})==='pixiv_002.jpg','proven batch position survives replacing the original stem');
ok(F.templateName('opaque.jpg','original',{site:'pixiv',index:2})==='opaque.jpg','original-name preference stays unchanged');
for(const [name,safe] of [['COM0.jpg','COM0_.jpg'],['LPT¹.png','LPT¹_.png'],['desktop.ini','desktop.ini_'],['Thumbs.db','Thumbs.db_'],['CONIN$','CONIN$_'],['conout$','conout$_']]){
  ok(F.joinPath([],name,'original',{})===safe,'original final leaf is portable: '+name);
  ok(F.joinPath([],name,'author-original',{site:'x',services:[],author:'artist'})===safe,'disabled service still validates: '+name);
  ok(F.joinPath([],name,'author-original',{})===safe,'missing author still validates: '+name);
}
ok(F.joinPath([], 'Котик 🐈.jpg','original',{})==='Котик 🐈.jpg','safe Unicode original stays unchanged');
ok(F.joinPath(['r'.repeat(120)],'漢'.repeat(100)+'.jpg','original',{}).endsWith('.jpg') && F.joinPath(['r'.repeat(120)],'漢'.repeat(100)+'.jpg','original',{}).length<=F.LIMITS.relativePath,'long original still fits and keeps its extension');
ok(F.joinPath([],'COM0.jpg','site-original',{site:'pixiv'})==='pixiv.jpg','active template still replaces the original stem');
assert.throws(()=>F.joinPath([], '...','original',{}),/INVALID_FILENAME/);checks++;
ok(F.templateName('opaque.jpg','site-original',{site:'pixiv',index:null})==='pixiv.jpg','single saves have no invented position');
ok(F.templateName('opaque.jpg','site-original',{site:'pixiv',index:100},12).endsWith('_100.jpg'),'path shortening retains batch index');
const albumNames=Array.from({length:100},(_,i)=>F.templateName('opaque.jpg','site-original',{site:'pixiv',index:i+1}));
ok(JSON.stringify(albumNames.slice().sort())===JSON.stringify(albumNames),'the maximum-size album sorts in page order, including items 10 and 100');
ok(dirs({folderOrganizationMode:'single'})==='Media/owner','legacy single author');
ok(dirs({folderOrganizationMode:'by_site_and_type'})==='Media/x/owner/Image','legacy site-author-type');
ok(dirs({folderOrganizationMode:'by_site_type_author'})==='Media/x/Image/owner','ordered preset');
ok(dirs({folderOrganizationMode:'by_type_and_site'})==='Media/Image/x/owner','type first');
ok(dirs({folderOrganizationMode:'by_date_and_site'})==='Media/2026-10/x/owner','fixed creation fallback');
ok(dirs({folderOrganizationMode:'custom',customFolderTemplate:'Art/{type}/{year}/{month}/{date}/{site}/{ext}',publishedAt:old})==='Media/Art/Image/2020/2020-01/2020-01-02/x/jpg','static, composed tokens, UTC publication');
ok(dirs({folderOrganizationMode:'custom',customFolderTemplate:'Art/{site}/{author}',author:'',siteSubfolderOverrides:{x:'Twitter'}})==='Media/Art/Twitter','unknown author omitted, site replacement');
for(const author of ['owner','']){
  const segmentTokens=[];
  const levels=F.resolveFolderSegments({...base,author,folderOrganizationMode:'custom',customFolderTemplate:'Art/{author}-{site}/{year}-{type}',segmentTokens});
  assert.deepEqual(levels,author?['Media','Art','owner-x','2026-Image']:['Media','Art','2026-Image']);
  assert.deepEqual(segmentTokens,author?['subfolder','','author site','year type']:['subfolder','','year type']);
  checks++;
}
for(const site of ['danbooru','e621','konachan'])ok(dirs({site,folderOrganizationMode:'by_site_author',siteSubfolderOverrides:{booru:'Artwork'}})===`Media/Artwork/owner`,'canonical Booru family '+site);
for(const site of ['x','reddit'])ok(dirs({site,folderOrganizationMode:'by_site_author',siteSubfolderOverrides:{booru:'Artwork'}})===`Media/${site}/owner`,'family does not rename '+site);
ok(dirs({site:'danbooru',folderOrganizationMode:'by_site_author',siteSubfolderOverrides:{booru:'Artwork',danbooru:'Legacy'}})==='Media/Legacy/owner','imported exact override has precedence over family');
ok(dirs({site:'danbooru',folderOrganizationMode:'by_site_author',siteSubfolderOverrides:{}})==='Media/danbooru/owner','cleared family uses canonical board name');
ok(F.joinPath(F.resolveFolderSegments({...base,site:'danbooru',folderOrganizationMode:'by_site_author',siteSubfolderOverrides:{booru:'Artwork'}}),'original.jpg','site-original',{site:'danbooru'})==='Media/Artwork/owner/danbooru.jpg','family changes folder label without renaming filename site identity');
const canonicalSites=globalThis.MediaLatchSites;
globalThis.MediaLatchSites={...canonicalSites,SITES:[...canonicalSites.SITES,{id:'future-board',booru:true}]};
ok(dirs({site:'future-board',folderOrganizationMode:'by_site_author',siteSubfolderOverrides:{booru:'Artwork'}})==='Media/Artwork/owner','new canonical family member inherits without another list');
globalThis.MediaLatchSites=canonicalSites;
for(const bad of ['{unknown}','{author','author}','{site}//{type}','/absolute','../escape','A/../B','C:/drive','A\\B','{Site}','NUL','{site}/'+Array(11).fill('level').join('/')])ok(F.parseFolderTemplate(bad)===null,'refuse '+bad);
ok(F.normalizeSiteOverrides(JSON.parse('{"__proto__":"escape"}'))===null,'prototype key refused');
ok(dirs({folderOrganizationMode:'by_site_author',site:'constructor'})==='Media/constructor/owner','prototype-named site stays literal');
for(const v of [{x:'../escape'},{x:'a/b'},{x:'NUL'},{x:'a'.repeat(51)},[],null])ok(F.normalizeSiteOverrides(v)===null,'invalid override');
// Per-media-type folder names: independent labels for the {type} level only.
const names={pic:'Pictures',video:'Clips',gif:'Loops'};
ok(Object.isFrozen(F.TYPE_DEFAULT_NAMES) && JSON.stringify(F.TYPE_DEFAULT_NAMES)==='{"pic":"Image","video":"Videos","gif":"GIF"}','shared defaults use the requested spelling and case without changing type IDs');
for(const [type,label] of [['pic','Image'],['video','Videos'],['gif','GIF']]){
  ok(dirs({type,folderOrganizationMode:'by_site_and_type'})===`Media/x/owner/${label}`,'new saves default to '+label);
  ok(dirs({type,folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:{[type]:type==='video'?'vid':type}})===`Media/x/owner/${type==='video'?'vid':type}`,'explicit legacy/custom name stays unchanged for '+type);
}
ok(dirs({type:'constructor',folderOrganizationMode:'by_site_and_type'})==='Media/x/owner/constructor','prototype keys cannot become default folder labels');
ok(dirs({folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:{}})==='Media/x/owner/Image' && dirs({folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:undefined})==='Media/x/owner/Image' && dirs({folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:null})==='Media/x/owner/Image','absent or empty type names keep the exact defaults');
for(const type of ['pic','video','gif']){
  ok(dirs({type,folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:names})===`Media/x/owner/${names[type]}`,'renamed '+type);
  const others=Object.fromEntries(Object.entries(names).filter(([k])=>k!==type));
  ok(dirs({type,folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:others})==='Media/x/owner/'+F.TYPE_DEFAULT_NAMES[type],'a name for another type does not touch '+type);
  ok(dirs({type,folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:{[type]:names[type]}})===`Media/x/owner/${names[type]}`,'a single renamed type works alone '+type);
}
ok(dirs({type:'unknown-type',folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:names})==='Media/x/owner/unknown-type','non-media routing is never renamed');
ok(dirs({type:'video',folderOrganizationMode:'by_type_and_site',typeSubfolderOverrides:names})==='Media/Clips/x/owner','preset order keeps the renamed level first');
ok(dirs({type:'gif',folderOrganizationMode:'custom',customFolderTemplate:'Art/pic/{type}/{year}-{type}',publishedAt:old,typeSubfolderOverrides:names})==='Media/Art/pic/Loops/2020-Loops','custom template: static levels stay literal, every {type} follows the label');
ok(dirs({type:'pic',ext:'.jpg',folderOrganizationMode:'custom',customFolderTemplate:'{ext}/{type}',typeSubfolderOverrides:{pic:'jpg'}})==='Media/jpg/jpg','the label does not alias the {ext} token');
ok(dirs({type:'video',folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:{pic:'Same',video:'Same'}})==='Media/x/owner/Same','two types may share one label');
ok(dirs({type:'video',folderOrganizationMode:'single',typeSubfolderOverrides:names})==='Media/owner','a template without {type} ignores the labels');
ok(F.joinPath(F.resolveFolderSegments({...base,type:'video',folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:names}),'original.mp4','site-original',{site:'x'})==='Media/x/owner/Clips/x.mp4','the label changes only the folder, never the filename');
ok(F.normalizeTypeOverrides({}) && Object.keys(F.normalizeTypeOverrides({})).length===0 && JSON.stringify(F.normalizeTypeOverrides({video:'b',pic:'a'}))==='{"pic":"a","video":"b"}','type names normalize to a stable order');
for(const bad of ['../x','..','.','a/b','a\\b','/abs','C:','C:\\x','NUL','con.txt','trail.',' lead','a<b','tab\tname','','x'.repeat(51),'漢'.repeat(51),'link.lnk','a\u200bb',null,5,{}])ok(F.normalizeTypeOverrides({pic:bad})===null,'refuse type name '+JSON.stringify(bad));
for(const bad of [{'unknown-type':'x'},{site:'x'},{__proto__x:'x'},JSON.parse('{"__proto__":"escape"}'),[],'pic',null,undefined,{pic:'ok',video:'../no'}])ok(F.normalizeTypeOverrides(bad)===null,'refuse type overrides '+JSON.stringify(bad));
assert.throws(()=>dirs({type:'pic',folderOrganizationMode:'by_site_and_type',typeSubfolderOverrides:{pic:'../escape'}}),/INVALID_FOLDER_TEMPLATE/);checks++;
ok(dirs({root:'a/b/c/d/e/f/g/h',folderOrganizationMode:'by_site_and_type'})==='a/b/c/d/e/f/g/h/x/owner/Image','accepted legacy eight-level root remains valid');
ok(dirs({folderOrganizationMode:'by_date_and_site',createdAt:Number.MAX_SAFE_INTEGER})==='Media/x/owner','invalid creation date omitted safely');
assert.throws(()=>dirs({root:Array(11).fill('a').join('/')}),/INVALID_FOLDER_TEMPLATE/);checks++;
assert.throws(()=>dirs({folderOrganizationMode:'custom',customFolderTemplate:'{author}',author:'漢'.repeat(100)}),/INVALID_FOLDER_TEMPLATE/);checks++;
const budgetDirs=custom=>F.resolveFolderSegments({root:'r'.repeat(120),folderOrganizationMode:'custom',customFolderTemplate:custom});
ok(F.joinPath(budgetDirs('t'.repeat(109)),'f.jpg').length===236,'valid directory230 has no arbitrary ten-character reserve');
ok(F.joinPath(budgetDirs('t'.repeat(113)),'f.jpg').length===240,'exact path budget uses actual short filename');
assert.throws(()=>F.joinPath(budgetDirs('t'.repeat(114)),'f.jpg'),/INVALID_FILENAME/);checks++;
const expanded=F.resolveFolderSegments({root:'',site:'x',folderOrganizationMode:'custom',customFolderTemplate:'{site}{site}{site}',siteSubfolderOverrides:{x:'s'.repeat(50)}});
ok(expanded[0].length===150 && F.joinPath(expanded,'f.jpg').length===156,'expanded level follows component byte budget, not root-input length');
assert.throws(()=>F.resolveFolderSegments({site:'x',folderOrganizationMode:'custom',customFolderTemplate:'{site}'.repeat(5),siteSubfolderOverrides:{x:'s'.repeat(50)}}),/INVALID_FOLDER_TEMPLATE/);checks++;
const local={folderOrganizationMode:'custom',customFolderTemplate:'{site}/{type}/{author}/{date}/{ext}',booruAuthorFolders:true,xAuthorFolders:true,siteSubfolderOverrides:{x:'Twitter'}};
const sb={URL,console,Date,ImageSaverFolderPath:F,FolderPath:F,MediaLatchSites:globalThis.MediaLatchSites,chrome:{storage:{local:{get:async defaults=>({...defaults,...local})}}},feedbackTracker:{get:async()=>({createdAt:at})}};
vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../worker/booru_resolvers.js'),'utf8'),sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../worker/download_paths.js'),'utf8'),sb);
(async()=>{
 const settings=await sb.getSavingSettings('op-created');ok(settings.createdAt===at && settings.booruAuthorFolders && settings.xAuthorFolders && settings.saveDirectoryId==='','complete settings shared');
 sb.downloadManager={batchPosition:op=>op==='op-page'?{batch:'batch-pages',batchIndex:2}:null,batchSummary:async id=>({count:id==='batch-pages'?3:1})};
 const sequenceSettings=await sb.getSavingSettings('op-page');
 for(const [source,expected] of [['COM0.jpg','_COM0.webp'],['LPT¹.jpg','_LPT¹.webp'],['desktop.ini','desktop.webp'],['Котик.jpg','Котик.webp']]){
  const url='https://cdn.example/'+encodeURIComponent(source)+'?sig=a.b';
  ok(sb.buildFinalFilename(url,'.webp','',{filenameTemplate:'author-original',filenameServices:[],pageUrl:'https://example.com/p'})===expected,'worker final filename and verified extension: '+source);
 }
 ok(sb.resolveDownloadPath({filename:'desktop.ini',subfolder:'',filenameTemplate:'original'})==='desktop.ini_','worker direct path validates shell name');
 ok(sequenceSettings.filenameIndex===3,'filename position comes from the admitted operation batch');
 ok(sb.buildFinalFilename('https://cdn.example/opaque.jpg','.jpg','',{...sequenceSettings,filenameTemplate:'site-original',pageUrl:'https://www.pixiv.net/artworks/123',folderOrganizationMode:'single'}).split('/').pop()==='pixiv_003.jpg','real settings and path builder preserve the selected batch order');
 const routed=sb.resolveDownloadPath({...settings,filename:'cdn-id.jpg',resolvedUrl:'https://pbs.twimg.com/file.jpg',xAuthor:'Owner',pageUrl:'https://x.com/owner/status/123'});
 ok(routed==='SavedImages/Twitter/Image/owner/2026-10-21/jpg/cdn-id.jpg','runtime shared settings and ordered author');
 ok(sb.resolveDownloadPath({...settings,filename:'cdn.mp4',xAuthor:'Owner',pageUrl:'https://x.com/owner/status/123',isConvertedGif:true,resolvedExtension:'.gif',filenamePublishedAt:old}).includes('/GIF/owner/2020-01-02/gif/'),'converted media type/ext and proven date');
 ok(sb.resolveDownloadPath({...settings,filename:'file.jpg',resolvedUrl:'https://cdn.donmai.us/file.jpg',pageUrl:'https://danbooru.donmai.us/posts/123',filenameAuthor:'Uploader'}).includes('/danbooru/Image/Uploader/'),'booru opted-in uploader naming');
 ok(!sb.resolveDownloadPath({...settings,booruAuthorFolders:false,filename:'file.jpg',resolvedUrl:'https://cdn.donmai.us/file.jpg',pageUrl:'https://danbooru.donmai.us/posts/123',filenameAuthor:'Uploader'}).includes('/Uploader/'),'booru folder opt-out');
 const md5='a'.repeat(32);sb.fetchResolverMetadata=async()=>[{id:123,md5,created_at:'2020-01-02T00:00:00Z',uploader:{name:'MatchedUploader'},tag_string_artist:'NotAnAccount'}];
 const naming=await sb.selectedBooruNaming('https://cdn.donmai.us/original/'+md5+'.jpg','https://danbooru.donmai.us/posts/123','original',{booruAuthorFolders:true,folderOrganizationMode:'by_date_and_site'});
 ok(naming.filenameAuthor==='MatchedUploader' && naming.filenamePublishedAt===old,'booru metadata fetched for folders with original filename mode; artist tags ignored');
 // Worker runtime: the stored labels reach the shared resolver through settings load, the generic builder and a converted-GIF save.
 ok(JSON.stringify(settings.typeSubfolderOverrides)==='{}' && sb.resolveDownloadPath({...settings,filename:'a.mp4',resolvedExtension:'.mp4',pageUrl:'https://x.com/owner/status/1',xAuthor:'owner'}).includes('/Videos/'),'worker load default keeps the standard type names');
 local.typeSubfolderOverrides=names;
 const typed=await sb.getSavingSettings('op-created');
 ok(typed.typeSubfolderOverrides.video==='Clips','worker settings load returns the stored type names');
 const typedPath=extra=>sb.resolveDownloadPath({...typed,filename:'media.mp4',resolvedExtension:'.mp4',pageUrl:'https://x.com/owner/status/1',xAuthor:'owner',...extra});
 ok(typedPath()==='SavedImages/Twitter/Clips/owner/2026-10-21/mp4/media.mp4','native download path uses the video label');
 ok(typedPath({filename:'media.gif',resolvedExtension:'.gif',isConvertedGif:true}).includes('/Loops/') && !typedPath({filename:'media.gif',resolvedExtension:'.gif',isConvertedGif:true}).includes('/GIF/owner'),'converted animation uses the gif label');
 ok(typedPath({filename:'a.png',resolvedExtension:'.png',contentType:'image/png'}).includes('/Pictures/') && typedPath({contentType:'text/html'}).includes('/unknown-type/'),'picture label applies, non-media stays unknown-type');
 ok(sb.buildFinalFilename('https://cdn.example/clip.mp4','.mp4','SavedImages',{...typed,mediaType:'video',pageUrl:'https://x.com/owner/status/1',xAuthor:'owner'}).includes('/Clips/'),'generic final-name builder forwards the labels');
 local.typeSubfolderOverrides={pic:'../x',video:'Clips'};
 const corrupt=await sb.getSavingSettings('op-created');
 ok(JSON.stringify(corrupt.typeSubfolderOverrides)==='{}' && sb.resolveDownloadPath({...corrupt,filename:'a.png',resolvedExtension:'.png',contentType:'image/png',pageUrl:'https://x.com/owner/status/1',xAuthor:'owner'}).includes('/Image/'),'corrupt stored type names fall back to the standard names instead of failing the save');
 local.typeSubfolderOverrides=names;
 // One projection feeds every worker path builder (UNIV152): the preferences and proven name metadata reach the real builder, anything else is dropped.
 const policy={folderOrganizationMode:'custom',customFolderTemplate:'{site}/{type}/{author}',siteSubfolderOverrides:{x:'Twitter'},typeSubfolderOverrides:names,booruAuthorFolders:false,createdAt:at,filenameTemplate:'date+time+site+author',filenameServices:['x'],filenameDateSource:'publication',filenameIndex:2,filenameAuthor:'Artist',filenamePublishedAt:old,xAuthor:'owner'};
 const projected=sb.savingPathOptions({...policy,owningSite:'evil',mediaType:'gif',resolvedUrl:'https://evil.example/a.mp4',pageUrl:'https://evil.example/',filename:'evil.png',subfolder:'Elsewhere',group:{provider:'evil'},saveDirectoryId:'private'});
 ok(JSON.stringify(Object.keys(projected).sort())===JSON.stringify(Object.keys(policy).concat('author').sort()) && Object.entries(policy).every(([k,v])=>projected[k]===v) && projected.author===undefined,'path projection carries exactly the folder/name preferences and proven metadata');
 const viaBuilder=sb.buildFinalFilename('https://cdn.example/opaque.jpg?sig=keep','.webp','SavedImages',{...policy,pageUrl:'https://x.com/owner/status/1'});
 ok(viaBuilder==='SavedImages/Twitter/Pictures/owner/2020-01-02_00-00-00_x_Artist_002.webp' && sb.savingPathOptions(null).filenameTemplate===undefined,'generic builder: shared projection, canonical extension, shared preferences only: '+viaBuilder);
 delete local.typeSubfolderOverrides;
 const {createSettings}=await import(pathToFileURL(path.join(__dirname,'../ui/src/core/settings.js')).href);
 let stored={...local,subfolder:'Media'},writes=[];
 const chrome={storage:{local:{get:async d=>Array.isArray(d)?Object.fromEntries(d.map(k=>[k,stored[k]])):{...d,...stored},set:async p=>{writes.push(p);Object.assign(stored,p);}}},runtime:{}};
 const c=createSettings({chrome,FolderPath:F,setTimeout:()=>0,clearTimeout(){}});await c.load();
 ok(!c.store.getState().dirty,'object settings clean on load');
 c.setField('siteSubfolderOverrides',{x:'Twitter'});ok(!c.store.getState().dirty,'semantic object equality');
 c.setField('customFolderTemplate','{type}/{site}/{author}');ok(c.preview('en').text==='Downloads/Media/Image/Twitter/username/photo.jpg','preview calls shared exact resolver');
 c.setField('customFolderTemplate','../escape');ok(!await c.save() && writes.length===0,'unsafe draft never saved');
 c.setField('customFolderTemplate','{type}/{site}/{author}');stored.ttShareHost='tiktok.com';ok(await c.save() && stored.ttShareHost==='tiktok.com','another tab unrelated preference retained');
 c.setField('siteSubfolderOverrides',{booru:'Artwork',danbooru:'Legacy',x:'Twitter'});ok(await c.save() && stored.siteSubfolderOverrides.booru==='Artwork' && stored.siteSubfolderOverrides.danbooru==='Legacy','family and imported exact choices save together');
 ok(c.preview('en',c.store.getState(),'danbooru').text==='Downloads/Media/Image/Legacy/uploader/photo.jpg','group control preview uses representative proven uploader source');
 ok(c.preview('en',c.store.getState(),'konachan').text==='Downloads/Media/Image/Artwork/uploader/photo.jpg','preview and runtime share family fallback');
 c.setField('filenameTemplate','author-original');
 for(const lang of ['en','ru'])for(const enabled of [true,false]){
  c.setField('booruAuthorFolders',enabled);
  ok(c.preview(lang,c.store.getState(),'danbooru').text.endsWith(enabled?'/Media/Image/Legacy/uploader/uploader.jpg':'/Media/Image/Legacy/uploader.jpg'),'same Booru author sample for folder and filename, independently opted '+lang+' '+enabled);
 }
 c.setField('filenameTemplate','original');c.setField('booruAuthorFolders',true);c.setField('subfolder','r'.repeat(120));c.setField('customFolderTemplate','t'.repeat(109));
 ok(!c.preview('en').error && c.preview('en').text.slice('Downloads/'.length).length===240 && await c.save(),'production settings preview and Save accept exact240 path');
 const savedWrites=writes.length;c.setField('customFolderTemplate','t'.repeat(114));
 ok(c.preview('en').error && !await c.save() && writes.length===savedWrites,'real combined overflow refuses without truncating selected dirs or writing');
 c.setField('subfolder','Media');c.setField('customFolderTemplate','{type}/{site}/{author}');ok(await c.save(),'restore portable template after boundary regression');
 const text=await c.exportPortable();ok(text && !/saveDirectoryId|saveDirectoryNativePath|nativeRootId/.test(text),'portable excludes private mappings');
 ok(await c.prepareImport(text) && JSON.parse(text).settings.siteSubfolderOverrides.booru==='Artwork' && JSON.parse(text).settings.siteSubfolderOverrides.danbooru==='Legacy','family and legacy exact choices portable roundtrip');
 for(const patch of [{customFolderTemplate:'{wat}'},{siteSubfolderOverrides:{x:'../outside'}},{saveDirectoryNativePath:'D:\\private'},{customFolderTemplate:'{site}/'.repeat(11)}])ok(!await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:patch})),'strict import');
 // Settings controller: draft, explicit Save, failure, discard, reopen, invalid stored data, portable roundtrip.
 const rest=await c.exportPortable();ok(JSON.parse(rest).settings.typeSubfolderOverrides && Object.keys(JSON.parse(rest).settings.typeSubfolderOverrides).length===0,'default type names export as an empty object');
 ok(c.store.getState().typeSubfolderOverrides && Object.keys(c.store.getState().typeSubfolderOverrides).length===0 && !c.store.getState().dirty,'type names default to empty and clean');
 c.setField('typeSubfolderOverrides',{video:'Clips',gif:'Loops'});
 ok(c.store.getState().dirty && c.store.getState().dirtySections.includes('saving'),'typing a name makes the Saving draft dirty');
 ok(c.preview('en',c.store.getState(),'','video').text==='Downloads/Media/Clips/Twitter/username/photo.mp4' && c.preview('en',c.store.getState(),'','gif').text==='Downloads/Media/Loops/Twitter/username/photo.gif' && c.preview('en').text==='Downloads/Media/Image/Twitter/username/photo.jpg','preview shows each type independently through the shared resolver');
 const beforeTypeWrites=writes.length;
 ok(stored.typeSubfolderOverrides===undefined || Object.keys(stored.typeSubfolderOverrides).length===0,'nothing stored before Save');
 c.discard();ok(!c.store.getState().dirty && Object.keys(c.store.getState().typeSubfolderOverrides).length===0 && writes.length===beforeTypeWrites,'discard restores the stored names without a write');
 c.setField('typeSubfolderOverrides',{pic:'../outside',video:'Clips'});
 ok(c.preview('en').error && !await c.save() && writes.length===beforeTypeWrites && c.store.getState().status.message==='saving.typeNameInvalid' && c.store.getState().status.type==='error' && c.store.getState().dirty,'invalid name: visible error, nothing written, draft kept');
 c.setField('typeSubfolderOverrides',{video:'Clips',gif:'Loops'});
 const realSet=chrome.storage.local.set;chrome.storage.local.set=async()=>{throw Error('QUOTA_BYTES');};
 const quiet=console.error;console.error=()=>{};
 ok(!await c.save() && c.store.getState().dirty && c.store.getState().status.message==='settings.saveFailed' && !stored.typeSubfolderOverrides?.video,'failed storage write keeps the draft dirty and stores nothing');
 console.error=quiet;chrome.storage.local.set=realSet;
 stored.igShareHost='instagram.com'; // another settings tab changed an unrelated preference after this page loaded
 ok(await c.save() && JSON.stringify(stored.typeSubfolderOverrides)==='{"gif":"Loops","video":"Clips"}' && stored.igShareHost==='instagram.com' && Object.keys(writes.at(-1)).join()==='typeSubfolderOverrides','explicit Save writes only the changed key and keeps the other tab\'s edit');
 const reopened=createSettings({chrome,FolderPath:F,setTimeout:()=>0,clearTimeout(){}});await reopened.load();
 ok(JSON.stringify(reopened.store.getState().typeSubfolderOverrides)==='{"gif":"Loops","video":"Clips"}' && !reopened.store.getState().dirty && reopened.store.getState().subfolder==='Media','reopened page shows the saved names, other preferences intact');
 const portableText=await reopened.exportPortable();
 ok(JSON.parse(portableText).settings.typeSubfolderOverrides.gif==='Loops','portable export carries the type names');
 reopened.dispose();
 stored.typeSubfolderOverrides={pic:'../x',video:'Clips'};
 const repaired=createSettings({chrome,FolderPath:F,setTimeout:()=>0,clearTimeout(){}});await repaired.load();
 ok(Object.keys(repaired.store.getState().typeSubfolderOverrides).length===0 && repaired.store.getState().subfolder==='Media' && repaired.store.getState().customFolderTemplate==='{type}/{site}/{author}' && !repaired.store.getState().dirty,'invalid stored names fall back to defaults without touching other preferences');
 repaired.dispose();
 stored.typeSubfolderOverrides={video:'Clips',gif:'Loops'};
 for(const patch of [{typeSubfolderOverrides:{pic:'../outside'}},{typeSubfolderOverrides:{pic:'a/b'}},{typeSubfolderOverrides:{audio:'Sounds'}},{typeSubfolderOverrides:{'unknown-type':'x'}},{typeSubfolderOverrides:[]},{typeSubfolderOverrides:'pic'},{typeSubfolderOverrides:{pic:'x'.repeat(51)}},{typeSubfolderOverrides:{pic:'NUL'}}])ok(!await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:patch})),'strict import refuses '+JSON.stringify(patch));
 ok(await c.prepareImport(portableText) && await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{typeSubfolderOverrides:{pic:'Pictures'}}})) && c.store.getState().transfer.preview.changes.some(x=>x.key==='typeSubfolderOverrides'),'valid import previews the type-name change');
 ok(await c.applyImport() && JSON.stringify(stored.typeSubfolderOverrides)==='{"pic":"Pictures"}' && stored.subfolder==='Media' && stored.igShareHost==='instagram.com','applied import changes only the imported key');
 // NAME151: naming scope and date source. Runtime path builder (same code as the worker), settings load, Booru lookups, controller and preset.
 {
  const dt='2026-10-21_18-35-12',base2={filename:'opaque.jpg',subfolder:'',folderOrganizationMode:'single',createdAt:at,filenameTemplate:'date+time+site+author',filenameAuthor:'artist'};
  const nm=o=>sb.resolveDownloadPath({...base2,...o});
  const dl={filenameDateSource:'download'};
  const pages={pixiv:'https://www.pixiv.net/artworks/1',reddit:'https://www.reddit.com/r/a/comments/1/x/',redgifs:'https://www.redgifs.com/watch/abc',vk:'https://vk.com/photo1_2',instagram:'https://www.instagram.com/p/abc/',tiktok:'https://www.tiktok.com/@a/video/1',x:'https://x.com/a/status/1',danbooru:'https://danbooru.donmai.us/posts/1',e621:'https://e621.net/posts/1','example.com':'https://example.com/gallery'};
  for(const [site,pageUrl] of Object.entries(pages)){
   ok(nm({pageUrl,...dl})===`${dt}_${site}_artist.jpg`,'download date, site and available author for '+site);
   ok(nm({pageUrl,...dl,filenamePublishedAt:old})===`${dt}_${site}_artist.jpg`,'download mode never uses the publication date: '+site);
  }
  ok(nm({pageUrl:pages.pixiv})==='pixiv_artist.jpg' && nm({pageUrl:pages.pixiv,filenameDateSource:'publication'})==='pixiv_artist.jpg','publication mode (default) omits an unknown date instead of inventing one');
  ok(nm({pageUrl:pages.x,filenamePublishedAt:old})==='2020-01-02_00-00-00_x_artist.jpg','publication mode keeps the confirmed post time');
  ok(nm({pageUrl:pages.pixiv,filenameTemplate:'time+site',...dl})==='opaque.jpg' && nm({pageUrl:pages.pixiv,filenameTemplate:'time',...dl})==='opaque.jpg','time without date is not a valid selection: original name');
  ok(nm({pageUrl:pages.pixiv,filenameTemplate:'date',...dl})==='2026-10-21.jpg' && nm({pageUrl:pages.pixiv,filenameTemplate:'date+site',...dl})==='2026-10-21_pixiv.jpg','date-only names');
  ok(nm({pageUrl:pages.pixiv,filenameTemplate:'original',...dl})==='opaque.jpg','opt-out keeps the original basename');
  ok(nm({pageUrl:pages.pixiv,createdAt:null,filenameTemplate:'date+site',...dl})==='pixiv.jpg' && nm({pageUrl:pages.pixiv,createdAt:Number.MAX_SAFE_INTEGER,filenameTemplate:'date+site',...dl})==='pixiv.jpg','a missing or invalid operation time omits the date');
  ok(nm({pageUrl:pages.pixiv,filenameIndex:3,...dl})===`${dt}_pixiv_artist_003.jpg`,'album index survives the new date source');
  // scope: all / subset / explicit empty / malformed
  const scoped=(pageUrl,filenameServices)=>nm({pageUrl,filenameServices,...dl});
  for(const services of [undefined,'all','bogus',['nope'],['x','x'],5,null])ok(scoped(pages.pixiv,services)===`${dt}_pixiv_artist.jpg`,'missing or malformed scope keeps all services: '+JSON.stringify(services));
  ok(scoped(pages.pixiv,[])==='opaque.jpg' && scoped(pages.danbooru,[])==='opaque.jpg','explicit empty scope is naming off, not all');
  ok(scoped(pages.pixiv,['pixiv'])===`${dt}_pixiv_artist.jpg` && scoped(pages.x,['pixiv'])==='opaque.jpg' && scoped(pages['example.com'],['pixiv'])==='opaque.jpg','single service subset');
  ok(scoped(pages.danbooru,['booru'])===`${dt}_danbooru_artist.jpg` && scoped(pages.e621,['booru'])===`${dt}_e621_artist.jpg` && scoped(pages.pixiv,['booru'])==='opaque.jpg','Booru is one family choice');
  ok(scoped(pages['example.com'],['other'])===`${dt}_example.com_artist.jpg` && scoped('https://www.google.com/search',['other'])===`${dt}_google_artist.jpg` && scoped(pages.pixiv,['other'])==='opaque.jpg' && scoped(pages.danbooru,['other'])==='opaque.jpg','other and unknown sites are their own choice');
  ok(scoped(pages.x,['pixiv','booru','other'])==='opaque.jpg' && scoped(pages.x,['x'])===`${dt}_x_artist.jpg`,'a service outside the subset keeps the original name');
  // the canonical extension and the signed URL: only the path is built, nothing about the source URL changes
  const signed='https://cdn.example/opaque.jpg?X-Amz-Signature=abc&Expires=9';
  const built=sb.buildFinalFilename(signed,'.webp','',{createdAt:at,filenameTemplate:'date+site',filenameDateSource:'download',filenameServices:['other'],pageUrl:'https://example.com/p',folderOrganizationMode:'single'});
  ok(built==='2026-10-21_example.com.webp' && !/Signature|Expires|\?/.test(built),'builder: canonical extension, no signed URL text in the name');
  ok(sb.buildFinalFilename(signed,'.webp','',{createdAt:at,filenameTemplate:'date+site',filenameDateSource:'download',filenameServices:['x'],pageUrl:'https://example.com/p',folderOrganizationMode:'single'})==='opaque.webp','builder: opt-out keeps the original basename with the canonical extension');
  // worker settings load: defaults and normalization of stored values
  delete local.filenameServices;delete local.filenameDateSource;
  const defaults=await sb.getSavingSettings('op-created');
  ok(defaults.filenameServices==='all' && defaults.filenameDateSource==='publication' && defaults.createdAt===at,'missing choices load as all services and publication date, with the operation time');
  for(const [stored1,expected] of [['bogus','all'],[['x','x'],'all'],[['pixiv','x'],['x','pixiv']],[[],[]],[F.nameServiceList(),'all']]){
   local.filenameServices=stored1;ok(JSON.stringify((await sb.getSavingSettings('op-created')).filenameServices)===JSON.stringify(expected),'stored scope normalizes: '+JSON.stringify(stored1));
  }
  local.filenameDateSource='download';ok((await sb.getSavingSettings('op-created')).filenameDateSource==='download','stored download date source loads');
  local.filenameDateSource='tomorrow';ok((await sb.getSavingSettings('op-created')).filenameDateSource==='publication','invalid date source falls back to publication');
  delete local.filenameServices;delete local.filenameDateSource;
  // Booru metadata is fetched only for fields that will be used
  const lookups=[];
  const lookup=(n,template,extra)=>{const md5=String(n).repeat(32);sb.fetchResolverMetadata=async url=>{lookups.push(url);return [{id:5,md5,created_at:'2020-01-02T00:00:00Z',uploader:{name:'Up'}}];};return sb.selectedBooruNaming('https://cdn.donmai.us/original/'+md5+'.jpg','https://danbooru.donmai.us/posts/5',template,{folderOrganizationMode:'single',...extra});};
  let r=await lookup(1,'date+author',{});ok(r.filenamePublishedAt===old && r.filenameAuthor==='Up' && lookups.length===1,'default: publication date and uploader fetched');
  r=await lookup(2,'date+author',{filenameDateSource:'download'});ok(r.filenamePublishedAt===undefined && r.filenameAuthor==='Up' && lookups.length===2,'download date: no publication date requested for the name');
  const n0=lookups.length;r=await lookup(3,'date+time',{filenameDateSource:'download'});ok(JSON.stringify(r)==='{}' && lookups.length===n0,'download date only: no Booru lookup');
  r=await lookup(4,'date+author',{filenameServices:['x']});ok(JSON.stringify(r)==='{}' && lookups.length===n0,'Booru outside the naming scope: no lookup');
  r=await lookup(5,'date+author',{filenameServices:['booru']});ok(r.filenameAuthor==='Up' && lookups.length===n0+1,'Booru inside the scope: lookup');
  r=await lookup(6,'date',{filenameDateSource:'download',folderOrganizationMode:'by_date_and_site'});ok(r.filenamePublishedAt===old,'folder {date} still gets the publication evidence');
 // the generic builder honours both choices (the animation, HLS and fallback builders are covered through their real paths in the animation and worker suites)
 for(const [source,dateSource] of [['all','publication'],[['x'],'download']])ok(sb.buildFinalFilename('https://cdn.example/a.jpg','.jpg','',{createdAt:at,filenameTemplate:'date+site',filenameServices:source,filenameDateSource:dateSource,filenamePublishedAt:old,pageUrl:'https://x.com/o/status/1',folderOrganizationMode:'single'})===(dateSource==='download'?'2026-10-21_x.jpg':'2020-01-02_x.jpg'),'generic builder forwards services and date source: '+dateSource);
 }
 // NAME151: controller draft/save/discard/reopen/import and the Universal setup
 {
  const {UNIVERSAL_SETUP}=await import(pathToFileURL(path.join(__dirname,'../ui/src/core/settings.js')).href);
  let st={subfolder:'Mine',saveDirectoryId:'directory-test-1',siteSubfolderOverrides:{x:'Twitter'},typeSubfolderOverrides:{pic:'Pictures'},customFolderTemplate:'Art/{site}',folderOrganizationMode:'custom',xShareHost:'fixupx.com',filenameTemplate:'site-original'};
  const wr=[];let failWrite=false;
  const cr={storage:{local:{get:async d=>Array.isArray(d)?Object.fromEntries(d.map(k=>[k,st[k]])):{...d,...st},set:async p=>{if(failWrite)throw Error('QUOTA_BYTES');wr.push(p);Object.assign(st,p);}}},runtime:{}};
  const mk=()=>createSettings({chrome:cr,FolderPath:F,now:()=>Date.UTC(2026,9,22,9,5,3),setTimeout:()=>0,clearTimeout(){}});
  const n=mk();ok(!n.applyUniversalSetup(),'preset waits for loaded settings');await n.load();
  const g=()=>n.store.getState();
  ok(g().filenameServices==='all' && g().filenameDateSource==='publication' && !g().dirty,'new preferences default cleanly');
  n.setField('filenameServices',['x','pixiv']);n.setField('filenameDateSource','download');
  ok(g().dirty && g().dirtySections.includes('saving') && st.filenameServices===undefined && wr.length===0,'draft only before Save');
  n.discard();ok(g().filenameServices==='all' && g().filenameDateSource==='publication' && !g().dirty,'Discard restores both');
  n.setField('filenameServices',['x','pixiv']);n.setField('filenameDateSource','download');
  failWrite=true;const quiet2=console.error;console.error=()=>{};ok(!await n.save() && g().dirty && JSON.stringify(g().filenameServices)==='["x","pixiv"]' && st.filenameServices===undefined,'failed save keeps the draft');console.error=quiet2;failWrite=false;
  ok(await n.save() && JSON.stringify(st.filenameServices)==='["x","pixiv"]' && st.filenameDateSource==='download' && !g().dirty,'Save stores scope and date source');
  const again=mk();await again.load();ok(JSON.stringify(again.store.getState().filenameServices)==='["x","pixiv"]' && again.store.getState().filenameDateSource==='download' && !again.store.getState().dirty,'reload retains both');again.dispose();
  // explicit empty is saved as empty (naming off), not as all
  n.setField('filenameServices',[]);ok(await n.save() && Array.isArray(st.filenameServices) && st.filenameServices.length===0,'empty scope stored');
  const empty=mk();await empty.load();ok(JSON.stringify(empty.store.getState().filenameServices)==='[]','empty scope survives reload');empty.dispose();
  n.setField('filenameServices','all');ok(await n.save() && st.filenameServices==='all','all stored again');
  // invalid and aliased stored values
  st.filenameServices='bogus';st.filenameDateSource='x';const bad=mk();await bad.load();ok(bad.store.getState().filenameServices==='all' && bad.store.getState().filenameDateSource==='publication' && !bad.store.getState().dirty,'invalid stored values load as defaults');bad.dispose();
  st.filenameServices=F.nameServiceList();st.filenameDateSource='download';const alias=mk();await alias.load();ok(alias.store.getState().filenameServices==='all' && !alias.store.getState().dirty,'a complete list is the same choice as all');alias.dispose();
  st.filenameServices='all';
  // preview follows the same policy as the runtime
  n.setField('subfolder','Media');n.setField('folderOrganizationMode','single');n.setField('saveDirectoryId','');n.setField('filenameTemplate','date+time+site+author');
  const pv=(over,site='x')=>n.preview('en',{...g(),...over},site).text;
  ok(pv({filenameDateSource:'publication',filenameServices:'all'}).endsWith('/2026-10-21_09-05-03_x_username.jpg'),'preview: publication date');
  ok(pv({filenameDateSource:'download',filenameServices:'all'}).endsWith('/2026-10-22_09-05-03_x_username.jpg'),'preview: download date');
  ok(pv({filenameDateSource:'download',filenameServices:['pixiv']}).endsWith('/photo.jpg') && pv({filenameDateSource:'download',filenameServices:[]}).endsWith('/photo.jpg'),'preview: opt-out keeps the original name');
  ok(pv({filenameDateSource:'download',filenameServices:['x']}).endsWith('/2026-10-22_09-05-03_x_username.jpg') && pv({filenameDateSource:'download',filenameServices:['booru']}).endsWith('/photo.jpg'),'preview: subset');
  ok(pv({filenameDateSource:'download',filenameServices:['booru']},'danbooru').includes('/2026-10-22_09-05-03_danbooru_'),'preview: Booru family choice');
  // backup export/import
  ok(await n.save(),'save before transfer');
  const text=await n.exportPortable();const doc=JSON.parse(text);ok(doc.settings.filenameServices==='all' && doc.settings.filenameDateSource==='download' && !('saveDirectoryId' in doc.settings),'export carries both and no destination grant');
  const imp=s=>JSON.stringify({kind:'MediaLatch settings',version:1,settings:s});
  const big=Array.from({length:100},()=>'x');
  for(const patch of [{filenameServices:'none'},{filenameServices:['zzz']},{filenameServices:5},{filenameServices:null},{filenameServices:['x','x']},{filenameServices:big},{filenameServices:{x:true}},{filenameDateSource:'today'},{filenameDateSource:true},{filenameDateSource:' download'},{filenameServices:'ALL'}])ok(!await n.prepareImport(imp(patch)),'invalid import refused '+JSON.stringify(patch).slice(0,50));
  ok(await n.prepareImport(imp({filenameServices:F.nameServiceList(),filenameDateSource:'publication'})) && n.store.getState().transfer.preview.patch.filenameServices==='all','a complete list imports as all');
  ok(await n.prepareImport(imp({filenameServices:['other','x'],filenameDateSource:'publication'})) && await n.applyImport() && JSON.stringify(st.filenameServices)==='["x","other"]' && st.filenameDateSource==='publication' && !('saveDirectoryId' in wr.at(-1)) && st.subfolder==='Media','valid import changes only the imported choices and grants no destination');
  // an older backup without the new keys leaves them alone
  ok(await n.prepareImport(imp({xShareHost:'x.com'})) && await n.applyImport() && JSON.stringify(st.filenameServices)==='["x","other"]','a backup without the new keys keeps them');
  // Universal setup
  st={...st,subfolder:'Mine',saveDirectoryId:'directory-test-1',siteSubfolderOverrides:{x:'Twitter'},typeSubfolderOverrides:{pic:'Pictures'},customFolderTemplate:'Art/{site}',folderOrganizationMode:'custom',xShareHost:'fixupx.com',filenameTemplate:'site-original',filenameServices:['x'],filenameDateSource:'publication',booruAuthorFolders:false,xAuthorFolders:false,pixivAuthorFolders:true};
  const u=mk();await u.load();const h=()=>u.store.getState(),writesBefore=wr.length,keep=['subfolder','saveDirectoryId','siteSubfolderOverrides','typeSubfolderOverrides','customFolderTemplate','xShareHost'];
  const kept=Object.fromEntries(keep.map(k=>[k,h()[k]]));
  ok(!h().dirty && u.applyUniversalSetup() && h().dirty,'preset makes a draft');
  for(const [k,v] of Object.entries(UNIVERSAL_SETUP))ok(JSON.stringify(h()[k])===JSON.stringify(v),'preset sets '+k);
  ok(UNIVERSAL_SETUP.folderOrganizationMode==='by_site_and_type' && UNIVERSAL_SETUP.filenameTemplate==='date+time+site+author' && UNIVERSAL_SETUP.filenameDateSource==='download' && UNIVERSAL_SETUP.filenameServices==='all' && UNIVERSAL_SETUP.booruAuthorFolders===true && ['x','reddit','pixiv','vk','redgifs','instagram','tiktok'].every(id=>UNIVERSAL_SETUP[id+'AuthorFolders']===true),'preset content: site/author/type, every author service, date+time+site+author, all services, download date');
  ok(keep.every(k=>JSON.stringify(h()[k])===JSON.stringify(kept[k])) && h().saveDirectoryId==='directory-test-1','destination, root, labels, custom template and unrelated settings are kept');
  ok(wr.length===writesBefore && st.filenameTemplate==='site-original','the preset writes nothing before Save');
  const once=JSON.stringify(h());ok(u.applyUniversalSetup() && JSON.stringify(h())===once,'repeated click is idempotent');
  ok(u.preview('en').text==='Selected folder/Mine/Twitter/username/Pictures/2026-10-22_09-05-03_x_username.jpg','live output describes the resulting folders (kept labels) and file name');
  u.discard();ok(!h().dirty && h().folderOrganizationMode==='custom' && h().filenameTemplate==='site-original' && JSON.stringify(h().filenameServices)==='["x"]','Discard undoes the preset');
  u.applyUniversalSetup();ok(await u.save() && st.folderOrganizationMode==='by_site_and_type' && st.filenameDateSource==='download' && st.filenameServices==='all' && st.pixivAuthorFolders===true && st.xAuthorFolders===true && st.booruAuthorFolders===true && st.subfolder==='Mine' && st.saveDirectoryId==='directory-test-1' && st.customFolderTemplate==='Art/{site}','Save writes the preset and nothing about the destination');
  ok(u.applyUniversalSetup() && !h().dirty,'applying an already saved preset creates no false dirty state');
  const reloaded=mk();await reloaded.load();ok(!reloaded.store.getState().dirty && reloaded.store.getState().filenameDateSource==='download','reload keeps the preset');reloaded.dispose();
  u.dispose();n.dispose();
 }
 c.dispose();
 console.log(checks+' folder template checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
