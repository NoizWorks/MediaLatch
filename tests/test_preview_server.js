// The local UI preview must not expose private checkout files to browsing pages.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const server = spawn(process.execPath, ['ui/scripts/preview-server.mjs', '0'], {cwd:root,stdio:['ignore','pipe','pipe']});
let output = '';
const ready = new Promise((resolve,reject) => {
  server.stdout.on('data', data => { output += data; const match = output.match(/http:\/\/localhost:(\d+)/); if(match)resolve('http://127.0.0.1:'+match[1]); });
  server.on('error',reject);
  server.on('exit',code => reject(Error('Preview exited before listening: '+code)));
});
(async()=>{
  const origin = await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Preview startup timeout')),8000).unref())]);
  try {
    const page = await fetch(origin+'/popup/quick.html'); assert.equal(page.status,200);
    assert((await page.text()).includes('/ui/preview/mock-chrome.js'));
    assert.equal(page.headers.get('access-control-allow-origin'),null);
    for(const url of ['/local-notes/ACTIVE_TASK.json','/.git/config','/lib/telegram_app.local.json','/ui/package.json','/popup/..%2flocal-notes/ACTIVE_TASK.json','/popup/..%5clocal-notes/ACTIVE_TASK.json'])assert.equal((await fetch(origin+url)).status,404,url);
    assert.equal((await fetch(origin+'/popup/%E0%A4%A')).status,400);
    assert.equal((await fetch(origin+'/icons/128.png')).status,200,'server survives malformed encoding');
    assert.equal((await fetch(origin+'/lib/feedback.js')).status,200);
    assert.equal((await fetch(origin+'/ui/preview/mock-chrome.js')).status,200);
    assert.equal((await fetch(origin+'/popup/quick.html',{headers:{Origin:'https://untrusted.test'}})).status,403);
    const hostStatus = await new Promise((resolve,reject) => {
      require('node:http').get(origin+'/popup/quick.html',{headers:{Host:'untrusted.test:1234'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject);
    });
    assert.equal(hostStatus,403);
    assert.equal((await fetch(origin+'/popup/quick.html',{method:'POST'})).status,405);
    console.log('PASS preview asset allowlist, private paths, malformed URLs, origin and host guards');
  } finally { server.kill(); }
})().catch(error=>{server.kill();console.error(error);process.exitCode=1;});
