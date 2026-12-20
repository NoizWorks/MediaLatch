const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(require.resolve('jsdom', {paths:[path.join(__dirname, '../../ui')]}));
for (const fixture of [
  {file:'content_x.js',url:'https://x.com/home',message:{action:'GET_X_MEDIA_AT_CURSOR'}},
  {file:'content_reddit.js',url:'https://www.reddit.com/',message:{action:'GET_REDDIT_MEDIA_AT_CURSOR'}},
  {file:'content_booru.js',url:'https://danbooru.donmai.us/posts',message:{action:'GET_BOORU_DOM_METADATA'}},
  {file:'content_redgifs.js',url:'https://www.redgifs.com/watch/test',message:{action:'REDGIFS_INLINE_PROOF',token:'a'.repeat(32)}}
]) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {url:fixture.url,runScripts:'outside-only'});
  const listeners = [];
  dom.window.chrome = {runtime:{id:'testid',getURL:p=>'chrome-extension://testid/'+p,onMessage:{addListener:f=>listeners.push(f)},sendMessage:async()=>{}}};
  dom.window.eval(fs.readFileSync(path.join(__dirname,'../../lib/share_links.js'),'utf8'));
  dom.window.eval(fs.readFileSync(path.join(__dirname,'../../content/content_copy_kit.js'),'utf8'));
  dom.window.eval(fs.readFileSync(path.join(__dirname,'../../content',fixture.file),'utf8'));
  const send = sender => { let answer; for (const listener of listeners) listener(fixture.message,sender,value=>{answer=value}); return answer; };
  const own = {id:'testid',url:'chrome-extension://testid/background.js'};
  assert.notEqual(send(own),undefined,fixture.file+' accepts the worker');
  for (const sender of [{...own,id:'other'}, {...own,tab:{id:1}}, {...own,url:'chrome-extension://testid/popup.html'}, {}])
    assert.equal(send(sender),undefined,fixture.file+' rejects an untrusted sender');
  dom.reconfigure({url:'https://attacker.test/'});
  assert.equal(send(own),undefined,fixture.file+' rejects a foreign site');
  dom.window.close();
}
console.log('Content sender guards: 4 valid and 20 refusal cases passed');
