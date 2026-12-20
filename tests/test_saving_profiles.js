// UX158: independent Saving profiles for this PC, Google Drive and Yandex Disk (ui/src/core/settings.js, worker/download_paths.js).
// Controller: migration/inheritance, seeding, per-profile drafts, Save/Discard, cross-tab merge, Universal setup, export/import, hostile shapes.
// Worker: the policy follows the destination a save captured, never the global preference after admission.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {pathToFileURL}=require('node:url');
require('../lib/folder_path.js');require('../lib/sites.js');
const F=globalThis.ImageSaverFolderPath;
let checks=0;
const ok=(value,message)=>{assert(value,message);checks++;};
const same=(a,b,message)=>{assert.deepEqual(a,b,message);checks++;};

// A chrome.storage.local double that, like the browser, hands out copies and stores copies.
function storage(initial={}){
  const stored=structuredClone(initial),writes=[];
  const chrome={storage:{local:{
    get:async d=>Array.isArray(d)?Object.fromEntries(d.filter(k=>k in stored).map(k=>[k,structuredClone(stored[k])])):{...d,...structuredClone(stored)},
    set:async p=>{writes.push(JSON.parse(JSON.stringify(p)));Object.assign(stored,structuredClone(p));},
  }},runtime:{}};
  return {stored,writes,chrome};
}

(async()=>{
 const mod=await import(pathToFileURL(path.join(__dirname,'../ui/src/core/settings.js')).href);
 const {createSettings,UNIVERSAL_SETUP,PROFILE_FIELDS,PROFILE_STORAGE,PROFILES}=mod;
 const mk=(st,extra={})=>createSettings({chrome:st.chrome,FolderPath:F,setTimeout:()=>0,clearTimeout(){},...extra});
 const KEYS=Object.values(PROFILE_STORAGE);

 // The MP4 prompt is global, explicit Save/Discard applies, and destination presets cannot overwrite it.
 const promptStore=storage(),prompt=mk(promptStore);await prompt.load();
 ok(prompt.store.getState().askMp4Format===true && !PROFILE_FIELDS.includes('askMp4Format'),'MP4 choice is enabled by default and excluded from destination policies');
 prompt.setField('askMp4Format',false);prompt.setProfile('google_drive');
 ok(prompt.store.getState().askMp4Format===false && prompt.store.getState().dirtySections.includes('saving') && promptStore.writes.length===0,'MP4 prompt draft survives destination change without a write');
 prompt.discard();ok(prompt.store.getState().askMp4Format===true,'Discard restores the enabled prompt');
 prompt.setField('askMp4Format',false);ok(await prompt.save(),'Save accepts a disabled MP4 prompt');
 same(promptStore.writes.at(-1),{askMp4Format:false},'only the global flag is written; cloud profiles are not seeded by a prompt change');
 prompt.dispose();const promptReloaded=mk(promptStore);await promptReloaded.load();
 ok(promptReloaded.store.getState().askMp4Format===false,'disabled prompt survives reload');promptReloaded.dispose();
 const transfer=mk(storage());await transfer.load();
 ok(await transfer.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{askMp4Format:false}})) && await transfer.applyImport(),'portable import accepts the explicit boolean');
 ok(JSON.parse(await transfer.exportPortable()).settings.askMp4Format===false,'portable export preserves the disabled flag');
 ok(!await transfer.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{askMp4Format:'false'}})),'portable import refuses a string in place of the checkbox boolean');transfer.dispose();

 const imageStore=storage(),imageSettings=mk(imageStore);await imageSettings.load();
 ok(imageSettings.store.getState().imageConversion==='original' && !PROFILE_FIELDS.includes('imageConversion'),'new image formats default to original across destinations');
 imageSettings.setField('imageConversion','auto');imageSettings.setProfile('yandex_disk');
 ok(imageSettings.store.getState().imageConversion==='auto' && imageStore.writes.length===0,'conversion draft survives a profile change without persisting');
 ok(await imageSettings.save(),'save image conversion choice');
 same(imageStore.writes.at(-1),{imageConversion:'auto'},'conversion is saved once as a global setting');
 ok(JSON.parse(await imageSettings.exportPortable()).settings.imageConversion==='auto','conversion survives settings backup');imageSettings.dispose();

 // ---- migration: an existing install inherits, then the first policy save seeds the clouds from the pre-edit PC policy ----
 const A=storage({subfolder:'Legacy',folderOrganizationMode:'by_site_and_type',siteSubfolderOverrides:{x:'Twitter'},typeSubfolderOverrides:{pic:'Pictures'},xAuthorFolders:true,filenameTemplate:'date+site',filenameDateSource:'download',saveDirectoryId:'directory-pc-1',xShareHost:'x.com',saveBackend:'google_drive',unrelated:'keep'});
 const a=mk(A);await a.load();const g=()=>a.store.getState();
 ok(g().profile==='local' && g().subfolder==='Legacy' && !g().dirty,'the PC profile is the legacy top-level policy');
 for(const profile of ['google_drive','yandex_disk']){
  ok(a.setProfile(profile) && g().profile===profile && g().subfolder==='Legacy' && g().folderOrganizationMode==='by_site_and_type' && g().xAuthorFolders===true && g().filenameTemplate==='date+site' && g().siteSubfolderOverrides.x==='Twitter' && !g().dirty && g().dirtyProfiles.length===0,'an uninitialized '+profile+' inherits the legacy policy without a draft');
 }
 ok(A.writes.length===0,'loading and switching profiles write nothing');
 a.setProfile('local');a.setField('subfolder','PcOnly');
 ok(g().dirty && A.writes.length===0,'a PC edit is a draft');
 ok(await a.save() && A.writes.length===1,'one Save');
 const first=A.writes[0];
 same(Object.keys(first).sort(),[...KEYS,'subfolder'].sort(),'a PC policy save writes the changed key and seeds every missing destination profile');
 for(const key of KEYS){
  same(Object.keys(first[key]).sort(),[...PROFILE_FIELDS].sort(),'a seed is a complete policy object and nothing else: '+key);
  ok(first[key].subfolder==='Legacy' && first[key].folderOrganizationMode==='by_site_and_type' && first[key].xAuthorFolders===true && first[key].filenameTemplate==='date+site' && first[key].filenameDateSource==='download' && first[key].siteSubfolderOverrides.x==='Twitter' && first[key].typeSubfolderOverrides.pic==='Pictures','the seed is the pre-edit PC policy: '+key);
 }
 ok(A.stored.saveDirectoryId==='directory-pc-1' && A.stored.saveBackend==='google_drive' && A.stored.unrelated==='keep' && !JSON.stringify(first).includes('directory-pc-1'),'folder handle, destination and unrelated keys are not copied into a profile');

 // ---- clearing the Google subfolder leaves the PC subfolder alone ----
 a.setProfile('google_drive');a.setField('subfolder','');
 ok(g().dirty && g().dirtyProfiles.join()==='google_drive' && A.stored.savingProfileGoogleDrive.subfolder==='Legacy','clearing the Google subfolder is a Google draft');
 a.setProfile('local');
 ok(g().subfolder==='PcOnly' && g().dirtyProfiles.join()==='google_drive' && g().dirty,'the PC profile shows its own subfolder while the Google draft stays unsaved');
 a.setProfile('google_drive');
 ok(await a.save() && !g().dirty,'Save');
 same(Object.keys(A.writes.at(-1)),['savingProfileGoogleDrive'],'only the Google profile is written (the PC keys and the Yandex profile are not touched)');
 ok(A.stored.savingProfileGoogleDrive.subfolder==='' && A.stored.subfolder==='PcOnly' && A.stored.savingProfileYandexDisk.subfolder==='Legacy','Google is empty, the PC keeps its subfolder, Yandex keeps its own');
 const reopened=mk(A);await reopened.load();
 const rs=()=>reopened.store.getState();
 ok(rs().subfolder==='PcOnly','reopened: PC');reopened.setProfile('google_drive');ok(rs().subfolder==='' && !rs().dirty,'reopened: Google');reopened.setProfile('yandex_disk');ok(rs().subfolder==='Legacy' && !rs().dirty,'reopened: Yandex');
 reopened.dispose();a.dispose();

 // ---- unsaved drafts survive destination changes; Save and Discard act on every profile ----
 const B=storage({subfolder:'Pc'});
 const d=mk(B);await d.load();const s=()=>d.store.getState();
 d.setField('subfolder','PcDraft');d.setField('xShareHost','x.com');
 d.setProfile('google_drive');d.setField('subfolder','GoogleDraft');d.setField('filenameTemplate','date+site');
 d.setProfile('yandex_disk');
 ok(s().subfolder==='Pc' && s().filenameTemplate==='original' && s().dirtyProfiles.join()==='local,google_drive' && s().dirty && B.writes.length===0,'switching the destination keeps both drafts and saves nothing');
 ok(s().xShareHost==='x.com' && s().dirtySections.includes('saving') && s().dirtySections.includes('embed'),'an unrelated Embed draft survives the switch');
 d.setProfile('local');ok(s().subfolder==='PcDraft','the PC draft is back');
 d.setProfile('google_drive');ok(s().subfolder==='GoogleDraft' && s().filenameTemplate==='date+site','the Google draft is back');
 d.setProfile('yandex_disk');
 ok(await d.save() && B.writes.length===1 && !s().dirty && s().dirtyProfiles.length===0,'one Save writes every profile that has a draft');
 ok(B.stored.subfolder==='PcDraft' && B.stored.xShareHost==='x.com' && B.stored.savingProfileGoogleDrive.subfolder==='GoogleDraft' && B.stored.savingProfileGoogleDrive.filenameTemplate==='date+site' && B.stored.savingProfileYandexDisk.subfolder==='Pc' && B.stored.savingProfileYandexDisk.filenameTemplate==='original','PC and Google drafts are stored; Yandex was seeded with the pre-edit PC policy');
 d.setField('subfolder','Y1');d.setProfile('local');d.setField('subfolder','L1');d.setProfile('google_drive');d.setField('subfolder','G1');
 ok(s().dirtyProfiles.length===3,'three drafts');
 ok(d.discard() && !s().dirty && s().subfolder==='GoogleDraft','Discard restores every profile');
 d.setProfile('local');ok(s().subfolder==='PcDraft' && !s().dirty,'Discard: PC');d.setProfile('yandex_disk');ok(s().subfolder==='Pc' && !s().dirty,'Discard: Yandex');
 // an invalid draft of a profile that is not on screen refuses the whole Save and names that profile
 d.setProfile('google_drive');d.setField('subfolder','x'.repeat(121));d.setProfile('local');d.setField('subfolder','LocalOk');
 const beforeRefusal=B.writes.length;
 ok(!await d.save() && B.writes.length===beforeRefusal && s().dirty && s().subfolder==='LocalOk','an invalid off-screen draft refuses Save, keeps every draft and writes nothing');
 same(s().status,{message:{key:'saving.profileInvalid.google_drive'},type:'error'},'the refusal names the Google profile');
 d.setProfile('google_drive');ok(s().subfolder==='x'.repeat(121),'the invalid draft is kept for correction');d.discard();
 d.dispose();

 // ---- the PC folder handle is PC-only and survives a profile change ----
 const handles=[],P=storage({subfolder:'Pc'});
 const pc=mk(P,{directory:{get:async()=>null,set:async(id,h)=>handles.push([id,h])},chooseDirectory:async()=>({name:'Pics',queryPermission:async()=>'granted',isSameEntry:async()=>false}),id:()=> 'x1'});
 await pc.load();ok(await pc.pickDirectory() && pc.store.getState().saveDirectoryId==='directory-x1','a folder is picked for this PC');
 pc.setProfile('google_drive');
 ok(pc.store.getState().saveDirectoryId==='directory-x1' && pc.store.getState().dirty && pc.store.getState().dirtySections.includes('saving'),'the pending local handle survives choosing a cloud profile and still counts as unsaved');
 ok(await pc.save() && handles.length===1 && handles[0][0]==='directory-x1','Save from a cloud view still stores the pending PC handle');
 same(Object.keys(P.writes.at(-1)),['saveDirectoryId'],'only the PC handle id is written');
 ok(P.stored.savingProfileGoogleDrive===undefined && !KEYS.some(key=>JSON.stringify(P.stored[key]||{}).includes('directory-')),'no profile holds a handle');
 pc.dispose();

 // ---- two tabs: an unrelated change of another tab is never put back ----
 const C=storage({subfolder:'Pc'});
 const t1=mk(C),t2=mk(C);await t1.load();await t2.load();
 t1.setProfile('google_drive');t2.setProfile('google_drive');
 t1.setField('subfolder','FromTab1');ok(await t1.save(),'tab 1 saves the Google subfolder');
 t2.setField('filenameTemplate','date+site');ok(await t2.save(),'tab 2 saves the Google file name');
 ok(C.stored.savingProfileGoogleDrive.subfolder==='FromTab1' && C.stored.savingProfileGoogleDrive.filenameTemplate==='date+site','tab 2 merged into the stored Google profile and did not restore the old subfolder');
 t1.setProfile('local');t1.setField('subfolder','Pc2');t2.setProfile('yandex_disk');t2.setField('subfolder','Y2');
 ok(await t2.save() && await t1.save(),'the PC tab and the Yandex tab save');
 ok(C.stored.subfolder==='Pc2' && C.stored.savingProfileYandexDisk.subfolder==='Y2' && C.stored.savingProfileGoogleDrive.subfolder==='FromTab1','a PC edit and a Yandex edit from two tabs both survive');
 ok(!JSON.stringify(C.stored.savingProfileYandexDisk).includes('Pc2'),'the PC edit did not leak into a cloud profile');
 // Simultaneous pages must acquire one shared lock before reading their merge base.
 {
  let tail=Promise.resolve();const names=[],locks={request(name,write){names.push(name);const result=tail.then(write);tail=result.catch(()=>{});return result;}};
  const st=storage({subfolder:'Pc'}),a=mk(st,{locks}),b=mk(st,{locks});await a.load();await b.load();
  a.setProfile('google_drive');b.setProfile('google_drive');a.setField('subfolder','Concurrent');b.setField('filenameTemplate','date+site');
  let release,entered;const gate=new Promise(r=>release=r),reading=new Promise(r=>entered=r),get=st.chrome.storage.local.get;let reads=0;
  st.chrome.storage.local.get=async keys=>{const snapshot=await get(keys);if(!Array.isArray(keys) && Object.hasOwn(keys,'savingProfileGoogleDrive')){reads++;if(reads===1){entered();await gate;}}return snapshot;};
  const first=a.save();await reading;const second=b.save();
  try{await Promise.resolve();await Promise.resolve();same(reads,1,'the second tab cannot read an obsolete profile while the first holds its write lock');}finally{release();}
  same(await Promise.all([first,second]),[true,true],'both concurrent saves complete');
  ok(st.stored.savingProfileGoogleDrive.subfolder==='Concurrent' && st.stored.savingProfileGoogleDrive.filenameTemplate==='date+site','concurrent disjoint edits both survive');
  ok(names.length===2 && new Set(names).size===1,'every settings writer uses the same lock');a.dispose();b.dispose();
 }
 t1.dispose();t2.dispose();

 // ---- Universal setup: all three drafts, nothing else ----
 const D=storage({subfolder:'Pc',saveBackend:'yandex_disk',saveDirectoryId:'directory-pc-2',siteSubfolderOverrides:{x:'PcTwitter'},savingProfileGoogleDrive:{subfolder:'GDir',typeSubfolderOverrides:{pic:'GPics'}},xShareHost:'x.com',notifySuccess:false});
 const u=mk(D);await u.load();const us=()=>u.store.getState();
 ok(!u.universalApplied() && !us().dirty,'not applied yet');
 ok(u.applyUniversalSetup() && u.universalApplied() && us().dirty && D.writes.length===0,'one action fills all three drafts and writes nothing');
 for(const profile of PROFILES){
  u.setProfile(profile);
  for(const [key,value] of Object.entries(UNIVERSAL_SETUP))ok(JSON.stringify(us()[key])===JSON.stringify(value),'Universal setup sets '+key+' in '+profile);
 }
 u.setProfile('google_drive');ok(us().subfolder==='GDir' && us().typeSubfolderOverrides.pic==='GPics','Google keeps its own subfolder and labels');
 u.setProfile('yandex_disk');ok(us().subfolder==='Pc' && us().siteSubfolderOverrides.x==='PcTwitter' && us().saveDirectoryId==='directory-pc-2','Yandex keeps the inherited subfolder and labels; the PC folder is untouched');
 ok(u.discard() && !u.universalApplied() && !us().dirty && us().folderOrganizationMode==='single','Discard restores all three');
 u.setProfile('local');ok(us().folderOrganizationMode==='single' && !u.universalApplied(),'Discard: PC');u.setProfile('google_drive');ok(us().folderOrganizationMode==='single','Discard: Google');
 u.applyUniversalSetup();ok(await u.save() && !us().dirty && u.universalApplied(),'Save persists the preset for all three');
 for(const stored of [D.stored,D.stored.savingProfileGoogleDrive,D.stored.savingProfileYandexDisk])
  ok(stored.folderOrganizationMode==='by_site_and_type' && stored.filenameTemplate==='date+time+site+author' && stored.filenameDateSource==='download' && (stored.filenameServices ?? 'all')==='all' && stored.booruAuthorFolders===true && stored.xAuthorFolders===true && stored.pixivAuthorFolders===true,'stored preset');
 ok(D.stored.subfolder==='Pc' && D.stored.savingProfileGoogleDrive.subfolder==='GDir' && D.stored.savingProfileGoogleDrive.typeSubfolderOverrides.pic==='GPics' && D.stored.savingProfileYandexDisk.subfolder==='Pc' && D.stored.savingProfileYandexDisk.siteSubfolderOverrides.x==='PcTwitter','each profile keeps its subfolder and labels');
 ok(D.stored.saveBackend==='yandex_disk' && D.stored.saveDirectoryId==='directory-pc-2' && D.stored.notifySuccess===false && D.stored.xShareHost==='x.com' && !('saveDirectoryId' in D.writes.at(-1)) && !('saveBackend' in D.writes.at(-1)),'destination, PC folder and unrelated preferences are not written');
 ok(u.applyUniversalSetup() && !us().dirty,'applying the saved preset again creates no false draft');

 // ---- export / import ----
 const text=await u.exportPortable(),doc=JSON.parse(text);
 ok(doc.settings.savingProfileGoogleDrive && doc.settings.savingProfileYandexDisk && !('saveDirectoryId' in doc.settings) && !('saveBackend' in doc.settings) && !text.includes('directory-'),'export carries both cloud profiles and no handle or destination');
 same(Object.keys(doc.settings.savingProfileGoogleDrive).sort(),[...PROFILE_FIELDS].sort(),'an exported profile holds the allowed fields only');
 const E=storage({subfolder:'OldPc',xShareHost:'fixupx.com'});
 const e=mk(E);await e.load();const es=()=>e.store.getState();
 ok(await e.prepareImport(text),'the export of this version is accepted');
 ok(es().transfer.preview.changes.some(c=>c.key==='savingProfileGoogleDrive.subfolder' && c.before==='OldPc' && c.after==='GDir') && es().transfer.preview.changes.every(c=>!KEYS.includes(c.key)) && E.writes.length===0,'the preview lists Google fields individually and writes nothing');
 ok(await e.applyImport() && !('saveDirectoryId' in E.stored),'import applies and grants no handle');
 same(E.stored.savingProfileGoogleDrive,D.stored.savingProfileGoogleDrive,'the Google profile round-trips');
 same(E.stored.savingProfileYandexDisk,D.stored.savingProfileYandexDisk,'the Yandex profile round-trips');
 // an older export (top-level keys only) stays valid and cannot change a cloud that has no profile yet
 const Fs=storage({subfolder:'OldPc'}),f=mk(Fs);await f.load();
 const imp=settings=>JSON.stringify({kind:'MediaLatch settings',version:1,settings});
 ok(await f.prepareImport(imp({subfolder:'Imported',filenameTemplate:'site-original'})),'an older export is accepted');
 same(f.store.getState().transfer.preview.changes.map(c=>c.key).sort(),['filenameTemplate','subfolder'],'only the PC rows are shown');
 ok(await f.applyImport() && Fs.stored.subfolder==='Imported' && Fs.stored.savingProfileGoogleDrive.subfolder==='OldPc' && Fs.stored.savingProfileGoogleDrive.filenameTemplate==='original' && Fs.stored.savingProfileYandexDisk.subfolder==='OldPc','the clouds keep the pre-import PC policy');
 // a partial profile completes the stored one; conflict and dirty guards still apply
 const G=storage({subfolder:'P',savingProfileGoogleDrive:{subfolder:'Old',filenameTemplate:'date+site'}}),gi=mk(G);await gi.load();
 ok(await gi.prepareImport(imp({savingProfileGoogleDrive:{subfolder:'Only'}})) && gi.store.getState().transfer.preview.changes.map(c=>c.key).join()==='savingProfileGoogleDrive.subfolder' && await gi.applyImport() && G.stored.savingProfileGoogleDrive.subfolder==='Only' && G.stored.savingProfileGoogleDrive.filenameTemplate==='date+site' && G.stored.savingProfileYandexDisk===undefined,'a partial profile changes only its fields');
 const H2=storage({subfolder:'OldPc'}),h2=mk(H2);await h2.load();
 ok(await h2.prepareImport(imp({subfolder:'Imported'})),'prepared');H2.stored.savingProfileGoogleDrive={subfolder:'OtherTab'};
 ok(!await h2.applyImport() && h2.store.getState().transfer.error==='settings.importChanged' && H2.stored.subfolder==='OldPc','a profile that changed after the preview refuses the import');
 // A profile changing while the preparation read is in flight must conflict, not become an unshown old seed or full-object overwrite.
 for(const existing of [false,true]){
  const st=storage({subfolder:'Before',...(existing?{savingProfileGoogleDrive:{subfolder:'GoogleBefore',filenameTemplate:'original'}}:{})});
  const c=mk(st);await c.load();let release,entered;const gate=new Promise(r=>release=r),reading=new Promise(r=>entered=r),get=st.chrome.storage.local.get;let first=true;
  st.chrome.storage.local.get=async keys=>{const snapshot=await get(keys);if(first){first=false;entered();await gate;}return snapshot;};
  const preparing=c.prepareImport(imp(existing?{savingProfileGoogleDrive:{subfolder:'Imported'}}:{subfolder:'ImportedPc'}));await reading;
  st.stored.savingProfileGoogleDrive={subfolder:'OtherTab',filenameTemplate:'date+site'};release();
  ok(await preparing,'snapshot preparation completes');ok(!await c.applyImport(),'a cloud change during preparation refuses the import');
  same(st.stored.savingProfileGoogleDrive,{subfolder:'OtherTab',filenameTemplate:'date+site'},'the newer cloud policy survives the rejected import');same(st.stored.subfolder,'Before','a rejected seed import leaves the PC policy alone');c.dispose();
 }
 const dirty=mk(storage({subfolder:'OldPc'}));await dirty.load();dirty.setProfile('google_drive');dirty.setField('subfolder','Draft');dirty.setProfile('local');
 ok(!await dirty.prepareImport(imp({subfolder:'Imported'})) && dirty.store.getState().transfer.error==='settings.importDirty','an unsaved draft of another profile blocks the import');
 // hostile profile payloads are refused whole
 const hostile=[
  {savingProfileGoogleDrive:{accessToken:'secret'}},{savingProfileGoogleDrive:{subfolder:'Ok',refreshToken:'x'}},{savingProfileGoogleDrive:{saveDirectoryId:'directory-evil'}},
  {savingProfileYandexDisk:{xShareHost:'x.com'}},{savingProfileYandexDisk:{account:'a',issuer:'b',kind:'cloud'}},{savingProfileYandexDisk:{saveBackend:'google_drive'}},
  {savingProfileGoogleDrive:[]},{savingProfileGoogleDrive:'x'},{savingProfileGoogleDrive:null},{savingProfileGoogleDrive:5},{savingProfileGoogleDrive:{}},
  {savingProfileGoogleDrive:{subfolder:'../escape'}},{savingProfileGoogleDrive:{subfolder:5}},{savingProfileGoogleDrive:{customFolderTemplate:'{wat}'}},{savingProfileGoogleDrive:{customFolderTemplate:'{site}/'.repeat(11)}},
  {savingProfileGoogleDrive:{siteSubfolderOverrides:{x:'../o'}}},{savingProfileGoogleDrive:{typeSubfolderOverrides:{pic:'../o'}}},{savingProfileGoogleDrive:{filenameServices:['zzz']}},{savingProfileGoogleDrive:{filenameTemplate:'time'}},
  {savingProfileGoogleDrive:{xAuthorFolders:'yes'}},{savingProfileGoogleDrive:{folderOrganizationMode:'nope'}},
 ];
 const writesBefore=E.writes.length;
 for(const settings of hostile)ok(!await e.prepareImport(imp(settings)) && es().transfer.preview===null,'hostile profile refused: '+JSON.stringify(settings).slice(0,70));
 for(const raw of ['{"kind":"MediaLatch settings","version":1,"settings":{"savingProfileGoogleDrive":{"__proto__":{"subfolder":"x"}}}}','{"kind":"MediaLatch settings","version":1,"settings":{"__proto__":{"savingProfileGoogleDrive":{"subfolder":"x"}}}}','{"kind":"MediaLatch settings","version":1,"settings":{"constructor":{"subfolder":"x"}}}'])
  ok(!await e.prepareImport(raw),'prototype keys refused');
 ok(E.writes.length===writesBefore && ({}).subfolder===undefined,'nothing was written and nothing leaked into Object.prototype');

 // ---- hostile stored shapes are sanitized and never written back ----
 const H=storage({subfolder:'Pc',savingProfileGoogleDrive:{subfolder:'X',accessToken:'secret',saveDirectoryId:'directory-evil',xShareHost:'x.com',filenameTemplate:5,typeSubfolderOverrides:{pic:'../a'},folderOrganizationMode:'nope',xAuthorFolders:'true',booruAuthorFolders:true},savingProfileYandexDisk:['not','an','object']});
 const h=mk(H);await h.load();const hs=()=>h.store.getState();
 h.setProfile('google_drive');
 ok(hs().subfolder==='X' && hs().filenameTemplate==='original' && JSON.stringify(hs().typeSubfolderOverrides)==='{}' && hs().folderOrganizationMode==='single' && hs().xAuthorFolders===false && hs().booruAuthorFolders===true && hs().saveDirectoryId==='' && hs().xShareHost==='fixupx.com' && !hs().dirty,'a hostile stored profile shows sanitized fields and no authority');
 h.setProfile('yandex_disk');ok(hs().subfolder==='Pc' && !hs().dirty,'a non-object profile is treated as uninitialized');
 h.setProfile('google_drive');h.setField('subfolder','Y');ok(await h.save(),'Save');
 same(Object.keys(H.stored.savingProfileGoogleDrive).sort(),[...PROFILE_FIELDS].sort(),'the rewritten profile holds exactly the allowed fields');
 ok(!JSON.stringify(H.stored).includes('secret') && !JSON.stringify(H.stored).includes('directory-evil') && H.stored.savingProfileGoogleDrive.subfolder==='Y' && Array.isArray(H.stored.savingProfileYandexDisk)===false && H.stored.savingProfileYandexDisk.subfolder==='Pc','credentials and handles are dropped; the broken Yandex value is replaced by the inherited policy');

 // ---- worker: the profile follows the captured destination ----
 const local={subfolder:'Pc',filenameTemplate:'site-original',saveBackend:'google_drive',saveDirectoryId:'directory-pc-9',
  savingProfileGoogleDrive:{subfolder:'G',filenameTemplate:'date+site',accessToken:'secret',xAuthorFolders:true,siteSubfolderOverrides:{x:'GTw'},filenameServices:['x']},
  savingProfileYandexDisk:{subfolder:5,filenameTemplate:7,siteSubfolderOverrides:[],booruAuthorFolders:'yes',filenameServices:'bogus',typeSubfolderOverrides:{pic:'../x'},extra:1}};
 const sb={URL,console,Date,ImageSaverFolderPath:F,FolderPath:F,MediaLatchSites:globalThis.MediaLatchSites,chrome:{storage:{local:{get:async d=>({...d,...structuredClone(local)})}}},feedbackTracker:{get:async()=>({createdAt:0})}};
 vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../worker/booru_resolvers.js'),'utf8'),sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../worker/download_paths.js'),'utf8'),sb);
 const cloud=provider=>({kind:'cloud',provider,account:'acct-1',issuer:'issuer-1',root:provider==='google_drive'?'MediaLatch':'app:/'});
 sb.cloudAccounts={capture:async backend=>backend==='google_drive'||backend==='yandex_disk'?cloud(backend):null};
 let r=await sb.getSavingSettings(null,null);
 ok(r.subfolder==='Pc' && r.filenameTemplate==='site-original' && r.saveDestination===null && r.saveDirectoryId==='directory-pc-9','an inline local save uses the PC profile although the global destination is Google Drive');
 r=await sb.getSavingSettings(null,cloud('google_drive'));
 ok(r.subfolder==='G' && r.filenameTemplate==='date+site' && r.xAuthorFolders===true && r.siteSubfolderOverrides.x==='GTw' && JSON.stringify(r.filenameServices)==='["x"]' && r.saveDestination.provider==='google_drive','an explicit Google Drive save uses the Google profile');
 ok(!('accessToken' in r) && !('savingProfileGoogleDrive' in r) && !('savingProfileYandexDisk' in r),'no profile object or unknown key reaches the save settings');
 local.saveBackend='local';
 r=await sb.getSavingSettings(null,cloud('google_drive'));
 ok(r.subfolder==='G','an explicit cloud save uses its profile although the global destination is this PC');
 r=await sb.getSavingSettings(null,cloud('yandex_disk'));
 ok(r.subfolder==='SavedImages' && r.filenameTemplate==='original' && JSON.stringify(r.siteSubfolderOverrides)==='{}' && r.booruAuthorFolders===false && r.filenameServices==='all' && JSON.stringify(r.typeSubfolderOverrides)==='{}' && !('extra' in r),'a hostile Yandex profile falls back field by field to the defaults, never to another profile');
 local.savingProfileYandexDisk=null;
 r=await sb.getSavingSettings(null,cloud('yandex_disk'));
 ok(r.subfolder==='Pc' && r.filenameTemplate==='site-original','a cloud without a profile inherits the PC policy');
 local.saveBackend='yandex_disk';local.savingProfileYandexDisk={subfolder:'Y'};
 r=await sb.getSavingSettings(null);
 ok(r.saveDestination.provider==='yandex_disk' && r.subfolder==='Y','without a captured destination the one captured from the global choice picks the profile');
 r=await sb.getSavingSettings(null,null);
 ok(r.subfolder==='Pc' && r.saveDestination===null,'a captured local destination wins over a global cloud');
 const refused={kind:'refused',code:'CLOUD_NOT_CONNECTED'};
 r=await sb.getSavingSettings(null,refused);
 ok(r.saveDestination===refused && r.saveDestination.kind==='refused' && r.subfolder==='Pc','a refused cloud stays refused (the destination is returned as is for the refusal in managedDownload)');
 // the worker and the page controller agree on the schema
 local.savingProfileTelegram={subfolder:'very-long-hidden-folder',folderOrganizationMode:'custom',customFolderTemplate:'{site}/{author}/{type}',filenameTemplate:'site-original'};
 local.saveBackend='telegram';
 r=await sb.getSavingSettings(null);
 ok(r.saveDestination===null && r.subfolder==='Pc','the old Telegram preference sends new saves to the local profile');
 const telegramTarget={kind:'cloud',provider:'telegram',account:'bot-1',issuer:'botapi:bot-1',root:'-1001234567890'};
 r=await sb.getSavingSettings(null,telegramTarget);
 ok(r.saveDestination===telegramTarget,'a previously captured Telegram destination remains attached to its job');
 ok(r.subfolder==='' && r.folderOrganizationMode==='custom' && r.customFolderTemplate==='' && r.filenameTemplate==='site-original','Telegram ignores hidden folder rules while preserving its filename policy');
 ok(local.savingProfileTelegram.subfolder==='very-long-hidden-folder','deriving a channel path never changes stored folder profiles');
 for(const metadata of [{pageUrl:'https://x.com/longauthorname1/status/123',xAuthor:'longauthorname1'},{pageUrl:'https://www.reddit.com/r/test/comments/abc/post',author:{site:'reddit',folder:'long_posting_account'}},{pageUrl:'https://danbooru.donmai.us/posts/1',filenameAuthor:'long_booru_uploader'}]){
   const long='a'.repeat(232)+'.png',policy={...r,booruAuthorFolders:true,xAuthorFolders:true,filename:long,filenameTemplate:'original',...metadata};
   same(sb.resolveDownloadPath(policy),F.joinPath([],long,'original'),'Telegram uses the directory-free filename budget even with proven/inherited author metadata');
 }
 same(JSON.parse(JSON.stringify(vm.runInContext('SAVING_PROFILE_STORAGE',sb))),PROFILE_STORAGE,'worker and page use the same profile storage keys');
 same([...vm.runInContext('Object.keys(savingPolicyDefaults())',sb)].sort(),[...PROFILE_FIELDS].sort(),'worker and page use the same policy fields');

 // ---- source/catalogue facts ----
 const i18n={};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../lib/i18n.js'),'utf8'),i18n);
 const {en,ru}=i18n.ImageSaverI18n.STRINGS;
 for(const key of ['saving.profileLabel','saving.profileOtherDraft','saving.profileInvalid.local','saving.profileInvalid.google_drive','saving.profileInvalid.yandex_disk','saving.universalSetup','saving.universalSetupHelp','saving.universalSetupHint','saving.universalDraft','saving.universalActive','cloud.saving.pcNote','cloud.saving.cloudNote'])
  ok(typeof en[key]==='string' && en[key].length>0 && typeof ru[key]==='string' && ru[key].length>0,'English and Russian text for '+key);
 const panel=fs.readFileSync(path.join(__dirname,'../ui/src/components/app/settings-panels.tsx'),'utf8');
 ok(/settings\.setProfile\(c\.backend\)/.test(panel) && panel.includes('data-slot="saving-profile"') && panel.includes('settings.universalApplied(s)'),'the Saving panel follows the destination, labels the profile and derives the preset state from all profiles');
 console.log(checks+' saving profile checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
