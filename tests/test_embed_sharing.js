// Public post-link formatting and preferences only. No requests to preview services or real messenger playback.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
require('../lib/feedback.js');
require('../lib/folder_path.js');
const FB = globalThis.ImageSaverFeedback;
const FolderPath = globalThis.ImageSaverFolderPath;
let checks=0;
const eq=(actual,expected,label)=>{assert.equal(actual,expected,label);checks++;};

(async()=>{
  const mappings=[
    ['https://www.reddit.com/r/example/comments/abc123/title/?utm_source=test','https://vxreddit.com/r/example/comments/abc123/title/'],
    ['https://old.reddit.com/comments/abc123','https://vxreddit.com/comments/abc123'],
    ['https://new.reddit.com/r/test/s/NqQlMsk4Gn','https://vxreddit.com/r/test/s/NqQlMsk4Gn'],
    ['https://redd.it/abc123','https://vxreddit.com/comments/abc123'],
    ['https://www.reddit.com/gallery/abc123','https://vxreddit.com/comments/abc123'],
    ['https://www.pixiv.net/en/artworks/123456','https://phixiv.net/artworks/123456'],
    ['https://bsky.app/profile/example.bsky.social/post/3lxyz123456ab?ref=test','https://fxbsky.app/profile/example.bsky.social/post/3lxyz123456ab?ref=test'],
    ['https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/post/3lxyz123456ab','https://fxbsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/post/3lxyz123456ab'],
    ['https://bsky.app/profile/did:web:example.com/post/3lxyz123456ab','https://fxbsky.app/profile/did:web:example.com/post/3lxyz123456ab'],
    ['https://www.threads.net/@example.name/post/AbCd_12/','https://fzthreads.com/@example.name/post/AbCd_12'],
    ['https://threads.com/@example/post/AbCd_12','https://fzthreads.com/@example/post/AbCd_12'],
    ['https://clips.twitch.tv/ExampleClip-Slug?tt_content=test','https://fxtwitch.seria.moe/clip/ExampleClip-Slug'],
    ['https://www.twitch.tv/example/clip/ExampleClip-Slug','https://fxtwitch.seria.moe/clip/ExampleClip-Slug'],
    ['https://www.twitch.tv/videos/123456789','https://www.twitch.tv/videos/123456789'],
    ['https://www.tumblr.com/example-blog/123456789/title','https://tpmblr.com/example-blog/123456789'],
    ['https://example-blog.tumblr.com/post/123456789/title','https://tpmblr.com/example-blog/123456789'],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2&share_source=test','https://vxbilibili.com/video/BV1xx411c7mD?p=2'],
    ['https://www.bilibili.com/ru/video/BV1mrnC6dEvw/','https://vxbilibili.com/video/BV1mrnC6dEvw'],
    ['https://www.bilibili.com/en-us/video/av123/?p=2','https://vxbilibili.com/video/av123?p=2'],
    ['https://www.bilibili.com/video/av123456','https://vxbilibili.com/video/av123456'],
    ['https://www.bilibili.com/bangumi/play/ep123456','https://vxbilibili.com/bangumi/play/ep123456'],
    ['https://www.bilibili.com/opus/123456789','https://vxbilibili.com/opus/123456789'],
    ['https://b23.tv/AbCd12?share_source=test','https://vxb23.tv/AbCd12'],
  ];
  for(const [source,output] of mappings)eq(FB.sharePostUrl(source),output,'canonical mapping: '+source);
  const platforms=[
    ['redditShareHost','reddit.com','vxreddit.com','https://www.reddit.com/comments/abc123','https://reddit.com/comments/abc123'],
    ['pixivShareHost','pixiv.net','phixiv.net','https://www.pixiv.net/artworks/12345','https://pixiv.net/artworks/12345'],
    ['blueskyShareHost','bsky.app','fxbsky.app','https://bsky.app/profile/example.com/post/3lxyz123456ab','https://bsky.app/profile/example.com/post/3lxyz123456ab'],
    ['threadsShareHost','threads.com','fzthreads.com','https://threads.net/@example/post/AbCd','https://threads.com/@example/post/AbCd'],
    ['twitchShareHost','twitch.tv','fxtwitch.seria.moe','https://clips.twitch.tv/ExampleClip','https://clips.twitch.tv/ExampleClip'],
    ['tumblrShareHost','tumblr.com','tpmblr.com','https://example.tumblr.com/post/12345','https://tumblr.com/example/12345'],
    ['bilibiliShareHost','bilibili.com','vxbilibili.com','https://www.bilibili.com/video/BV1xx411c7mD?p=3','https://bilibili.com/video/BV1xx411c7mD?p=3'],
  ];
  for(const [key,original,fallback,source,output] of platforms){
    eq(FB.sharePostUrl(source,{[key]:original}),output,key+' original');
    eq(FB.sharePostUrl(source,{[key]:'attacker.test'}),FB.sharePostUrl(source),key+' rejects an arbitrary proxy');
    eq(new URL(FB.sharePostUrl(source)).hostname,fallback,key+' uses its documented default');
  }
  eq(FB.sharePostUrl('https://www.reddit.com/comments/abc123',{redditShareHost:'rxddit.com'}),'https://rxddit.com/comments/abc123','Reddit backup');
  eq(FB.sharePostUrl('https://www.pixiv.net/artworks/12345',{pixivShareHost:'ppxiv.net'}),'https://ppxiv.net/artworks/12345','Pixiv backup');
  eq(FB.sharePostUrl('https://b23.tv/AbCd12',{bilibiliShareHost:'bilibili.com'}),'https://b23.tv/AbCd12','Bilibili short original');
  for(const bad of [
    'http://bsky.app/profile/example.com/post/abc','https://name:password@bsky.app/profile/example.com/post/abc',
    'https://bsky.app:443/profile/example.com/post/abc','https://bsky.app.evil.test/profile/example.com/post/abc',
    'https://bsky.app/profile/example.com','https://bsky.app/profile/did:plc:short/post/abc',
    'https://bsky.app/profile/example.com%2fevil/post/abc','https://bsky.app/profile/example.com/post/%2e%2e',
    'https://bsky.app/profile/other.com/../example.com/post/abc','https://bsky.app/profile/other.com/%2E%2E/example.com/post/abc',
    'https://www.threads.net/@example','https://www.threads.net/@example/post/abc/extra',
    'https://clips.twitch.tv/clip/other','https://twitch.tv/example','https://twitch.tv.evil.test/example/clip/Valid',
    'https://example.tumblr.com.evil.test/post/12345','https://www.tumblr.com/example/not-a-post',
    'https://www.bilibili.com/video/BVshort','https://www.bilibili.com/video/av123?p=0',
    'https://www.bilibili.com/ru/other/video/av123','https://www.bilibili.com/ru/video/av123/extra',
    'https://www.bilibili.com/video/av123?p=2%26url=https://evil.test','https://b23.tv/a/b',
    'https://www.reddit.com/r/test','https://www.reddit.com/r/test/s/abc/other',
    'https://www.pixiv.net/users/12345','https://www.pixiv.net/artworks/12345%2fother',
    'https://www.threads.com\\@example/post/AbCd','https://threads.com/@example/post/Ab\nCd',
    'javascript:alert(1)','https://fixvk.com/wall-1_2',
  ]){eq(FB.safePostUrl(bad),'','unsafe/unsupported public route');eq(FB.sharePostUrl(bad),'','unsafe route cannot reach clipboard');}
  for(const vk of ['https://vk.ru/wall-218466214_2375','https://vkvideo.ru/video-127864987_456240935'])eq(FB.sharePostUrl(vk),vk,'VK remains original');
  const signed='https://media.test/file.mp4?sig=A%2fb+Z&key=%2B#exact';
  eq(FB.sharePostUrl(signed),'','converter never copies arbitrary media or signed URLs');

  const {createSettings,ALLOWED_HOSTS,DEFAULTS}=await import(pathToFileURL(path.resolve(__dirname,'../ui/src/core/settings.js')).href);
  const state={local:{subfolder:'Keep',unrelated:'stay'},failSet:false,failGet:false},writes=[];
  const chrome={storage:{local:{get:async defaults=>{if(state.failGet)throw Error('READ');return {...defaults,...state.local};},set:async values=>{if(state.failSet)throw Error('WRITE');writes.push({...values});Object.assign(state.local,values);}},onChanged:{addListener(){},removeListener(){}}}};
  const mount=()=>createSettings({chrome,FolderPath,setTimeout:()=>0,clearTimeout(){}});
  let settings=mount();await settings.load();
  for(const [key,original,fallback,source] of platforms){
    eq(settings.store.getState()[key],fallback,key+' missing storage default');
    assert(ALLOWED_HOSTS[key].includes(original));checks++;
    settings.setField(key,original);
    eq(state.local[key],undefined,key+' is only a draft');
    for(const host of ALLOWED_HOSTS[key])eq(new URL(FB.sharePostUrl(source,{[key]:host})).hostname,key==='twitchShareHost'&&host==='twitch.tv'?'clips.twitch.tv':host,key+' UI choices match the formatter');
  }
  eq(writes.length,0,'loading and editing do not persist new defaults');
  state.failSet=true;eq(await settings.save(),false,'write refusal');eq(settings.store.getState().dirty,true,'refusal retains draft');
  state.failSet=false;eq(await settings.save(),true,'retry');eq(writes.length,1,'one explicit write');eq(Object.keys(writes[0]).length,7,'only seven edited keys saved');eq(state.local.unrelated,'stay','unrelated settings preserved');
  settings.dispose();settings=mount();await settings.load();
  for(const [key,original] of platforms)eq(settings.store.getState()[key],original,key+' survives reopen');
  const portable=JSON.parse(await settings.exportPortable());
  for(const [key,original] of platforms)eq(portable.settings[key],original,key+' portable configuration');
  eq('saveDirectoryId' in portable.settings,false,'no filesystem grant exported');
  const imported=Object.fromEntries(platforms.map(([key,,fallback])=>[key,fallback]));
  eq(await settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:imported})),true,'all seven imported fields preview');
  eq(await settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{redditShareHost:'evil.test'}})),false,'portable unapproved host refused');
  for(const [key,original] of platforms){settings.setField(key,'invalid.test');eq(settings.store.getState().dirty,true,key+' invalid draft still explicit');}
  eq(settings.discard(),true,'discard');
  for(const [key,original] of platforms)eq(settings.store.getState()[key],original,key+' discard baseline');
  eq(await settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:imported})),true,'valid import after refusal');
  eq(await settings.applyImport(),true,'explicit import applies seven validated hosts');
  for(const [key,,fallback] of platforms)eq(state.local[key],fallback,key+' import persisted');
  eq(state.local.subfolder,'Keep','host import preserves destination');
  for(const [key,,fallback] of platforms){state.local[key]='evil.test';}
  settings.dispose();settings=mount();await settings.load();
  for(const [key,,fallback] of platforms)eq(settings.store.getState()[key],fallback,key+' invalid stored host default');
  for(const key of ['xShareHost','igShareHost','ttShareHost','youtubeShareHost','youtubeWatchShareHost'])eq(settings.store.getState()[key],DEFAULTS[key],key+' previous default unchanged');
  settings.dispose();console.log(`Embed107: ${checks}/${checks} checks passed`);
})().catch(error=>{console.error(error);process.exitCode=1;});
