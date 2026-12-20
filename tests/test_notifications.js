// Production page renderer in jsdom; actual Chrome delivery/layout is separately exercised in native fixtures.
const REPO_ROOT = require('node:path').resolve(__dirname, '..');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
const {JSDOM}=createRequire(path.join(REPO_ROOT,'ui/package.json'))('jsdom');
const renderer=fs.readFileSync(path.join(REPO_ROOT,'lib/notice_renderer.js'),'utf8');
const source=renderer+'\n'+fs.readFileSync(path.join(REPO_ROOT,'content/content_notifications.js'),'utf8');
const dom=new JSDOM('<button id="page-button">Page</button>',{url:'https://example.com/gallery',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window,roots=[],listeners=[],storage=[],sent=[],timers=new Map();let seq=0,clock=1000,hidden=false,openOK=false,openGate=null;
const attach=w.Element.prototype.attachShadow;w.Element.prototype.attachShadow=function(o){const r=attach.call(this,o);roots.push(r);return r;};
Object.defineProperty(w.document,'hidden',{get:()=>hidden});w.Date.now=()=>clock;
w.setTimeout=(fn,delay)=>{const id=++seq;timers.set(id,{fn,time:clock+delay});return id;};w.clearTimeout=id=>timers.delete(id);
w.chrome={runtime:{id:'testid',onMessage:{addListener:f=>listeners.push(f)},sendMessage:async m=>{sent.push(m);if(openGate)await openGate;return {success:openOK};}},storage:{local:{get:async()=>({})},onChanged:{addListener:f=>storage.push(f)}}};
w.eval(source);w.eval(source);assert.equal(listeners.length,1,'Reinjection stays idempotent');
const n=(id,kind='success')=>({id,kind,origin:'https://example.com',theme:'violet',title:'example.com: saved',message:'Result: image .png',actionLabel:'Open manager',dismissLabel:'Dismiss notification',successEnabled:true,summaryTitle:'Download results',savedLabel:'Saved',failedLabel:'Failed'});
const show=(notice,sender={id:'testid'})=>{let result;listeners[0]({action:'MEDIALATCH_NOTICE',notice},sender,r=>result=r);return result;};
const root=()=>roots[0],cards=()=>[...root().querySelectorAll('.notice')];
const advance=ms=>{clock+=ms;for(const [id,t]of [...timers])if(t.time<=clock){timers.delete(id);t.fn();}};
const event=(el,type)=>el.dispatchEvent(new w.MouseEvent(type,{bubbles:false}));
const visibility=value=>{hidden=value;w.document.dispatchEvent(new w.Event('visibilitychange'));};
(async()=>{
  await Promise.resolve();
  // A first page notice can arrive while storage.get is still in flight.
  {
    const site=new JSDOM('',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}).window;
    let read,send,change,noticeRoot,systemReduced=true;
    const animations=[];
    site.matchMedia=()=>({get matches(){return systemReduced;}});
    site.Element.prototype.attachShadow=function(options){return noticeRoot=attach.call(this,options);};
    site.Element.prototype.animate=function(){animations.push(this.className);return {cancel(){},finished:Promise.resolve()};};
    site.chrome={runtime:{id:'testid',onMessage:{addListener:f=>send=f}},storage:{
      local:{get:keys=>{assert.deepEqual([...keys],['uiMotion']);return new Promise(resolve=>read=resolve);}},
      onChanged:{addListener:f=>change=f}
    }};
    site.eval(source);
    const emit=(id,uiMotion)=>send({action:'MEDIALATCH_NOTICE',notice:{...n(id),uiMotion}},{id:'testid'},reply=>assert.equal(reply.success,true));
    const set=value=>change({uiMotion:{newValue:value}},'local');
    systemReduced=false;
    send({action:'MEDIALATCH_NOTICE',notice:{...n('op-motion-pending'),batch:'batch-motion-pending',final:true}},{id:'testid'},reply=>assert.equal(reply.success,true));
    assert.equal(noticeRoot.host.hasAttribute('data-reduced-motion'),true,'until the preference arrives the first notice is still');
    assert.equal(animations.length,0,'an early notice never starts a progress animation');
    noticeRoot.querySelector('.close').click();
    systemReduced=true;
    emit('op-motion-full','full');
    assert.equal(noticeRoot.host.hasAttribute('data-reduced-motion'),false);
    assert(animations.includes('lifetime'),'full animates the timer against the system setting');
    read({uiMotion:'reduced'});await Promise.resolve();
    assert.equal(noticeRoot.host.hasAttribute('data-reduced-motion'),false,'late initial read does not undo the first motion snapshot');
    noticeRoot.querySelector('.close').click();await Promise.resolve();
    assert(animations.includes('notice success'),'full animates exit against the system setting');

    systemReduced=false;
    set('reduced');
    const before=animations.length;
    send({action:'MEDIALATCH_NOTICE',notice:{...n('op-motion-reduced'),batch:'batch-motion-reduced',final:true,uiMotion:'full'}},{id:'testid'},reply=>assert.equal(reply.success,true));
    assert.equal(noticeRoot.host.hasAttribute('data-reduced-motion'),true,'live storage change wins over a stale delivery');
    assert.equal(animations.length,before);
    set('full');
    assert.equal(noticeRoot.host.hasAttribute('data-reduced-motion'),false);
    assert.equal(animations.at(-1),'lifetime','live full animates the already visible timer');
    set('reduced');
    const running=animations.length;
    noticeRoot.querySelector('.close').click();
    assert.equal(animations.length,running,'reduced skips exit even without system reduction');
    systemReduced=true;set(undefined);
    emit('op-motion-system',undefined);
    assert.equal(noticeRoot.host.hasAttribute('data-reduced-motion'),true);
    site.close();
  }
  const choiceSource=fs.readFileSync(path.join(REPO_ROOT,'worker/media_choice.js'),'utf8');
  w.eval(choiceSource+';globalThis.showMediaFormatChoice=showMediaFormatChoice');
  for(const [theme,color] of [['sakura','#e9bacb'],['red','#e9bacb'],['obsidian','#fb718b'],['violet','#fb718b'],['blue','#fb718b'],['invalid','#fb718b'],['light','#6d28d9'],['dark','#a1a1aa']]) {
    const pending=w.showMediaFormatChoice({title:'Choose',mp4:'MP4',gif:'GIF',hint:'Hint',cancel:'Cancel'},theme);
    const choice=roots.at(-1);assert(choice.querySelector('style').textContent.includes(color),theme);
    w.dispatchEvent(new w.Event('pagehide'));assert.equal(await pending,'');
  }
  for(const reduced of [true,false]) {
    const pending=w.showMediaFormatChoice({title:'Choose',mp4:'MP4',gif:'GIF',hint:'Hint',cancel:'Cancel'},'obsidian',reduced);
    const css=roots.at(-1).querySelector('style').textContent;
    const systemMotion=/@media\(prefers-reduced-motion:no-preference\)\{section\{animation:arrive [^}]+\}\}/;
    assert.equal(systemMotion.test(css),!reduced,'Only animate when the extension and system both allow motion');
    assert.doesNotMatch(css.replace(systemMotion,''),/(?:animation|transition):/,'No motion outside the system media query');
    w.dispatchEvent(new w.Event('pagehide'));assert.equal(await pending,'');
  }
  roots.length=0;
  assert.equal(show(n('op-000001'),{id:'foreign'}).success,false);
  assert.equal(show(n('op-000001'),{id:'testid',tab:{id:7}}).success,false);
  assert.equal(show({...n('op-000001'),origin:'https://other.example'}).success,false);
  assert.equal(show({...n('op-000001'),id:123456}).success,false);
  assert.equal(show({...n('op-000001'),message:'x'.repeat(241)}).success,false);
  assert.equal(show({...n('op-000001'),summaryTitle:'x'.repeat(241)}).success,false);
  assert.equal(show({...n('op-000001'),successEnabled:undefined}).success,false);
  assert.equal(roots.length,0,'Invalid/unrelated notices never mount');
  const page=w.document.querySelector('#page-button');page.focus();
  assert.equal(show({...n('op-000001'),message:'<img src=x onerror=alert(1)>'}).success,true);
  assert.equal(w.document.activeElement,page,'Arrival does not steal focus');
  assert.equal(root().host.shadowRoot,null,'Page cannot inspect closed notice root');
  assert(cards()[0].querySelector('.lifetime'),'Notice has an aria-hidden lifetime rail');
  assert.equal(cards()[0].querySelector('.lifetime').getAttribute('aria-hidden'),'true');
  assert.equal(root().querySelector('img[src]'),null,'Message renders as text, not markup');
  assert.equal(cards()[0].querySelector('[role=status]').getAttribute('aria-atomic'),'true');
  advance(1000);event(cards()[0],'mouseenter');const frozenRail=cards()[0].querySelector('.lifetime').style.getPropertyValue('--remaining');assert(Math.abs(Number(frozenRail)-5/6)<.001,'Rail freezes at real remaining time');advance(20000);assert.equal(cards().length,1,'Reading under pointer pauses expiry');assert.equal(cards()[0].querySelector('.lifetime').style.getPropertyValue('--remaining'),frozenRail);
  event(cards()[0],'mouseleave');advance(5000);assert.equal(cards().length,0,'Leaving resumes remaining lifetime');
  hidden=true;show(n('op-000002','error'));advance(20000);assert.equal(cards().length,1,'Hidden source tab retains notice');
  hidden=false;w.document.dispatchEvent(new w.Event('visibilitychange'));advance(11999);assert.equal(cards().length,1);advance(1);assert.equal(cards().length,0);
  for(let i=3;i<7;i++)show(n('op-00000'+i,'error'));
  const stable=cards()[0];advance(500);
  assert.equal(cards().length,1,'Burst errors share one card');assert(!root().textContent.includes('undefined'));
  assert.equal(stable.querySelector('.message').textContent,'MediaLatch · Saved: 0 · Failed: 4');
  assert.equal(stable.querySelector('[role=status]').getAttribute('aria-atomic'),'true','Grouped errors use one polite region');
  show(n('op-000006','error'));advance(500);assert.equal(stable.querySelector('.message').textContent,'MediaLatch · Saved: 0 · Failed: 4','Repeated IDs never inflate counts');
  for(let i=100;i<150;i++)show(n('op-000'+i));
  assert.equal(cards()[0],stable,'A large burst never remounts the card');
  assert.equal(stable.querySelector('.message').textContent,'MediaLatch · Saved: 0 · Failed: 4','Text updates are coalesced');advance(500);
  assert.equal(stable.querySelector('.message').textContent,'MediaLatch · Saved: 50 · Failed: 4');assert(stable.classList.contains('error'));
  const close=stable.querySelector('.close');close.focus();advance(20000);assert.equal(cards()[0],stable,'Keyboard reading pauses expiry');
  show(n('op-000150'));advance(500);assert.equal(cards()[0],stable);assert.equal(root().activeElement,close,'Arrivals after idle cannot replace a focused card');
  close.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(cards().length,0,'Escape dismisses the whole series');
  show(n('op-000151'));advance(500);assert.equal(cards().length,0,'Dismissed series does not reopen for following results');
  advance(9499);show(n('op-000152'));assert.equal(cards().length,0,'Suppression follows the continuing series');advance(10000);
  page.focus();show(n('op-000007'));const button=cards()[0].querySelector('.open');button.focus();button.click();await new Promise(r=>setImmediate(r));
  assert.equal(cards().length,1,'Failed manager opening retains actionable notice');assert.equal(button.disabled,false);
  assert.equal(sent[0].action,'MEDIALATCH_NOTICE_OPEN');assert.equal(sent[0].id,'op-000007');
  show(n('op-000009'));advance(500);assert.equal(cards()[0].querySelector('.open'),button);assert.equal(root().activeElement,button,'Updates preserve action and focus');
  openOK=true;button.click();await new Promise(r=>setImmediate(r));assert.equal(cards().length,0);assert.equal(w.document.activeElement,page,'Last dismissal restores previous page focus');
  assert.equal(sent.at(-1).id,'op-000009','Manager opens the latest retained operation');
  visibility(true);visibility(false);assert.equal(cards().length,0,'Returning never resurrects an old card');
  show(n('op-000040'));assert.equal(cards().length,1,'Returning from manager permits new notices without an idle wait');
  const returned=cards()[0];for(let i=41;i<45;i++)show(n('op-0000'+i));advance(500);
  assert.equal(cards()[0],returned);assert.equal(cards().length,1,'New results after manager opening still share one stable card');
  const summary=returned.querySelector('.message').textContent;show(n('op-000040'));advance(500);assert.equal(returned.querySelector('.message').textContent,summary,'Already delivered IDs remain deduplicated after manager navigation');
  cards()[0].querySelector('.close').click();visibility(true);visibility(false);show(n('op-000049'));assert.equal(cards().length,0,'Tab return preserves explicit close suppression');
  advance(10000);show(n('op-000050'));let finishOpen;openGate=new Promise(resolve=>finishOpen=resolve);
  cards()[0].querySelector('.open').click();visibility(true);visibility(false);finishOpen();await new Promise(r=>setImmediate(r));openGate=null;
  assert.equal(cards().length,0,'Late successful manager reply retires its old card');
  show(n('op-000051'));assert.equal(cards().length,1,'Return before the manager reply cannot reinstate suppression');
  openGate=new Promise(resolve=>finishOpen=resolve);cards()[0].querySelector('.open').click();cards()[0].querySelector('.close').click();finishOpen();await new Promise(r=>setImmediate(r));openGate=null;
  show(n('op-000052'));assert.equal(cards().length,0,'Late successful manager reply preserves an explicit close while opening');
  advance(10000);page.focus();show({...n('op-000010','error'),successEnabled:false});show({...n('op-000011','error'),successEnabled:false});advance(500);
  assert.equal(cards()[0].querySelector('.message').textContent,'MediaLatch · Failed: 2','Disabled successes do not imply zero successful saves');
  for(const [theme,bg,primary] of [['sakura','#261c22','#e9bacb'],['red','#261c22','#e9bacb'],['obsidian','#161619','#df1647'],['violet','#161619','#df1647'],['blue','#161619','#df1647'],['invalid','#161619','#df1647']]) { storage[0]({uiTheme:{newValue:theme}},'local');assert.equal(root().host.style.getPropertyValue('--ml-bg'),bg,theme);assert.equal(root().host.style.getPropertyValue('--ml-primary'),primary,theme); }
  storage[0]({uiTheme:{newValue:'light'}},'local');assert.equal(root().host.style.getPropertyValue('--ml-bg'),'#ffffff');
  cards()[0].querySelector('.close').focus();cards()[0].querySelector('.close').click();assert.equal(w.document.activeElement,page);advance(10000);
  const ru=id=>({...n(id),summaryTitle:'Результаты загрузок',savedLabel:'Сохранено',failedLabel:'Ошибок',actionLabel:'Открыть менеджер',dismissLabel:'Закрыть'});
  show(ru('op-000030'));show(ru('op-000031'));advance(500);assert.equal(cards()[0].querySelector('.title').textContent,'Сохранено: 2');assert.equal(cards()[0].querySelector('.message').textContent,'MediaLatch');cards()[0].querySelector('.close').click();advance(10000);
  let finishExit,exitOptions;
  w.Element.prototype.animate=function(frames,options){exitOptions=options;return {finished:new Promise(r=>finishExit=r)};};
  page.focus();show(n('op-000012'));cards()[0].querySelector('.close').focus();cards()[0].querySelector('.close').click();
  assert.equal(cards()[0].inert,true);assert.equal(cards()[0].getAttribute('aria-hidden'),'true');assert.equal(exitOptions.duration,160);assert.equal(w.document.activeElement,page,'Visual exit never delays focus return'); // 160 = --motion-overlay-out (CLAUDE-COMBINED-48)
  finishExit();await new Promise(r=>setImmediate(r));assert.equal(cards().length,0,'Finished exit removes the visual card');advance(10000);
  show(n('op-000013'));cards()[0].querySelector('.close').click();const retired=finishExit;
  advance(10000);for(let i=14;i<17;i++)show(n('op-0000'+i));assert.equal(cards().length,1,'A fresh series retires old exit ghosts');
  retired();await new Promise(r=>setImmediate(r));assert.equal(cards().length,1,'Late exit completion cannot remove the new card');
  w.matchMedia=()=>({matches:true});cards()[0].querySelector('.close').click();assert.equal(cards().length,0,'Reduced motion dismisses immediately');
  // MANAGER-BATCH-NOTICES-01: one card per post batch, named by the worker; ordinary notices keep their own grouped card.
  {
    const b=(batch,op,message,over={})=>({...n(op),batch,final:false,title:'x.com post',message,...over});
    const BA='batch-aaaaaa-01',BB='batch-bbbbbb-02',BC='batch-cccccc-03',BD='batch-dddddd-04';
    const msg=card=>card.querySelector('.message').textContent;
    advance(10000);page.focus(); // a new ordinary series: the one before was dismissed
    // arrival: one card, text, no focus theft, never an alert
    assert.equal(show(b(BA,'op-100001','Saved 1 of 8 · 7 remaining')).success,true);
    assert.equal(cards().length,1);const a=cards()[0],aOpen=a.querySelector('.open'),aResult=a.querySelector('[role=status]');
    assert.equal(a.querySelector('.title').textContent,'x.com post');assert.equal(msg(a),'Saved 1 of 8 · 7 remaining');assert.equal(a.getAttribute('data-closing'),null);
    assert.equal(w.document.activeElement,page,'A batch card does not take focus');assert(!root().querySelector('[role=alert]'),'A batch card is a polite status, never an alert');
    // results arriving: coalesced, the same card, the same Open manager button and its focus
    aOpen.focus();show(b(BA,'op-100002','Saved 2 of 8 · 6 remaining'));show(b(BA,'op-100003','Saved 3 of 8 · 5 remaining'));
    assert.equal(msg(a),'Saved 1 of 8 · 7 remaining','Burst updates are coalesced');advance(500);
    assert.equal(cards().length,1);assert.equal(cards()[0],a);assert.equal(msg(a),'Saved 3 of 8 · 5 remaining');assert.equal(a.querySelector('.open'),aOpen);assert.equal(root().activeElement,aOpen,'Updates keep the card, its action and focus');
    assert.equal(aResult.getAttribute('aria-live'),'off','Counts changing in the middle of a batch are not announced');
    // an unrelated single save and a second post are separate cards; neither merges into the batch
    show(n('op-200001'));show(b(BB,'op-100101','Saved 1 of 2 · 1 remaining'));advance(500);
    const all=cards();assert.equal(all.length,3,'Batch A, the ordinary grouped card and batch B');
    assert.equal(msg(a),'Saved 3 of 8 · 5 remaining');assert.deepEqual(all.map(msg).sort(),['Result: image .png','Saved 1 of 2 · 1 remaining','Saved 3 of 8 · 5 remaining'].sort());
    show(n('op-200002','error'));advance(500);assert.equal(cards().length,3,'Another ordinary result joins the ordinary card, not a batch');assert.equal(msg(a),'Saved 3 of 8 · 5 remaining');
    // an active batch is kept while results keep arriving (30 s idle), then it is dismissed like any card
    page.focus();advance(29999);assert(cards().includes(a),'An active batch card is kept while work is in progress');
    // a finished batch: final text, one polite announcement, the usual lifetime (success 6 s, with failures 12 s)
    show(b(BA,'op-100009','All 8 files saved',{final:true}));assert.equal(aResult.getAttribute('aria-live'),'polite');advance(500);
    assert.equal(msg(a),'All 8 files saved');assert.equal(cards()[0]===a||cards().includes(a),true);advance(5499);assert(cards().includes(a));advance(1);assert(!cards().includes(a),'A finished all-saved batch card expires after the usual time');
    // a mixed result stays longer, is an error card and lists what did not save
    show(b(BB,'op-100102','Saved 1 of 2 · 1 failed',{final:true,kind:'error'}));advance(500);
    const bb=cards().find(c=>msg(c).startsWith('Saved 1 of 2'));assert(bb.classList.contains('error'));assert.equal(bb.querySelector('.status').textContent,'!');assert.equal(bb.querySelector('[role=status]').getAttribute('role'),'status');
    advance(11499);assert(cards().includes(bb));advance(1);assert(!cards().includes(bb));
    // Close mutes that batch on this page; another batch and ordinary notices stay eligible
    show(b(BC,'op-100201','Saved 1 of 3 · 2 remaining'));show(b(BD,'op-100301','Saved 1 of 4 · 3 remaining'));advance(500);
    const c=cards().find(x=>msg(x).includes('of 3')),d=cards().find(x=>msg(x).includes('of 4'));
    c.querySelector('.close').click();assert(!cards().includes(c));
    show(b(BC,'op-100202','Saved 2 of 3 · 1 remaining'));advance(500);assert(!cards().some(x=>msg(x).includes('of 3')),'A closed batch does not reopen for its later results');
    show(b(BD,'op-100302','Saved 2 of 4 · 2 remaining'));advance(500);assert.equal(msg(d),'Saved 2 of 4 · 2 remaining','Other batches are still updated');
    show(n('op-200003'));advance(500);assert(cards().some(x=>msg(x)==='Saved: 1 · Failed: 0'||msg(x).startsWith('Result')||msg(x).startsWith('Saved: ')),'Ordinary notices still appear');
    // Escape also mutes the batch
    d.querySelector('.close').focus();d.querySelector('.close').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert(!cards().includes(d));
    show(b(BD,'op-100303','Saved 3 of 4 · 1 remaining'));advance(500);assert(!cards().some(x=>msg(x).includes('of 4')),'Escape mutes the batch');
    // expiry or Open manager does not mute; the latest operation is the one named
    const E='batch-eeeeee-05';openOK=false;sent.length=0;
    show(b(E,'op-100401','Saved 1 of 2 · 1 remaining'));const e=cards().find(x=>msg(x).includes('of 2'));const eOpen=e.querySelector('.open');
    show(b(E,'op-100402','Saved 2 of 2 · 0 remaining'));advance(500);eOpen.click();await new Promise(r=>setImmediate(r));
    assert.equal(sent.at(-1).action,'MEDIALATCH_NOTICE_OPEN');assert.equal(sent.at(-1).id,'op-100402','Open manager names the latest operation of the batch, never the batch id');assert(cards().includes(e),'A refused opening keeps the card');
    openOK=true;eOpen.click();await new Promise(r=>setImmediate(r));assert(!cards().includes(e),'A successful opening retires the card');
    show(b(E,'op-100403','All 2 files saved',{final:true}));advance(500);assert(cards().some(x=>msg(x)==='All 2 files saved'),'Opening the manager does not mute the batch');advance(6000);
    // only the worker's well-formed batch notices are accepted
    for(const x of cards())x.querySelector('.close').click();
    for(const bad of [{batch:'BAD ID'},{batch:'a b c d e f'},{batch:'BATCH-UPPER-1'},{batch:'batch'},{batch:'x'.repeat(65)},{batch:123456},{batch:'batch-ffffff-06',final:'yes'},{batch:'batch-ffffff-06',final:undefined}])assert.equal(show({...b(BA,'op-100501','x'),...bad}).success,false,'Malformed batch notice: '+JSON.stringify(bad));
    assert.equal(show({...b('batch-ffffff-06','op-100501','x'),origin:'https://other.example'}).success,false);assert.equal(show(b('batch-ffffff-06','op-100501','x'),{id:'testid',tab:{id:7}}).success,false);assert.equal(show(b('batch-ffffff-06','op-100501','x'),{id:'foreign'}).success,false);assert.equal(cards().length,0,'Rejected notices never mount a card');
    // text is text; the theme follows the notice
    show(b('batch-gggggg-07','op-100601','<img src=x onerror=alert(1)>',{theme:'light'}));assert.equal(root().querySelector('img[src]'),null);assert.equal(root().host.style.getPropertyValue('--ml-bg'),'#ffffff');advance(500);
    show(b('batch-gggggg-07','op-100602','Saved 2',{theme:'blue'}));advance(500);assert.equal(root().host.style.getPropertyValue('--ml-bg'),'#161619','Legacy blue follows Obsidian');
    // A fifth batch must not evict the card the user is reading with keyboard or pointer.
    for(const x of cards())x.querySelector('.close').click();
    for(let i=0;i<4;i++)show(b('batch-focus-'+i,'op-80000'+i,'Focus batch '+i));
    const focusedCard=cards()[0],focusedOpen=focusedCard.querySelector('.open');focusedOpen.focus();
    show(b('batch-focus-4','op-800004','Focus batch 4'));
    assert(cards().includes(focusedCard),'a new batch cannot remove the focused card');
    assert.equal(root().activeElement,focusedOpen,'a new batch cannot move keyboard focus');
    for(const x of cards())x.querySelector('.close').click();
    // memory is bounded: at most four batch cards, and the oldest muted batches are forgotten
    for(const id of ['batch-hhhhhh-08','batch-iiiiii-09','batch-jjjjjj-10','batch-kkkkkk-11','batch-llllll-12'])show(b(id,'op-1007'+id.slice(-2),'Saved 1 of 9'));
    assert.equal(cards().filter(x=>msg(x)==='Saved 1 of 9').length,4,'At most four batch cards are shown at once');
    for(const x of cards())x.querySelector('.close').click();advance(500);
    const muted=[];for(let i=0;i<34;i++){const id='batch-m'+String(i).padStart(5,'0')+'-x';muted.push(id);show(b(id,'op-9'+String(i).padStart(5,'0'),'Saved 1 of 3'));cards().find(x=>msg(x)==='Saved 1 of 3').querySelector('.close').click();}
    show(b(muted[0],'op-900990','Saved 2 of 3'));advance(500);assert(cards().some(x=>msg(x)==='Saved 2 of 3'),'The oldest muted batch is forgotten once the bounded list is full');
    for(const x of cards())x.querySelector('.close').click();
    show(b(muted.at(-1),'op-900991','Saved 3 of 3'));advance(500);assert(!cards().some(x=>msg(x)==='Saved 3 of 3'),'Recent muted batches stay muted');
    advance(60000);
  }
  const sb={URL};vm.createContext(sb);vm.runInContext(fs.readFileSync('lib/feedback.js','utf8'),sb);
  const raw={id:'op-000009',createdAt:clock,state:'complete',noticeTarget:{tabId:7,origin:'https://example.com'}};
  assert.deepEqual(JSON.parse(JSON.stringify(sb.ImageSaverFeedback.sanitizeRecord(raw).noticeTarget)),raw.noticeTarget);
  for(const target of [{tabId:-1,origin:'https://example.com'},{tabId:7,origin:'https://example.com/?secret=1'},{tabId:7,origin:'javascript:alert(1)'},{tabId:7,origin:'https://name:pass@example.com'}])assert(!sb.ImageSaverFeedback.sanitizeRecord({...raw,noticeTarget:target}).noticeTarget,'Unsafe route stripped');
  assert(!sb.ImageSaverFeedback.buildReport(raw).includes('noticeTarget'),'Report does not include routing metadata');
  // With success notices disabled, resolving an error retires its old card without showing a success card.
  vm.runInContext(fs.readFileSync('worker/feedback_tracker.js','utf8'),sb);
  const notifier=sb.ImageSaverFeedbackTracker.createNotifier({lang:'en',getPrefs:async()=>({notifySuccess:false}),deliver:async(record,opts)=>show({...opts,id:record.id,origin:'https://example.com',theme:'violet'}).success});
  const batch={id:'batch-retry-disabled',site:'x',count:2,saved:1,failed:1,cancelled:0,skipped:0,remaining:0};
  const record={id:'op-810000',state:'complete'};
  await notifier.batch(batch,record);const oldError=cards().find(x=>x.querySelector('.message').textContent==='x.com · 1 failed');assert(oldError);oldError.querySelector('.open').focus();
  await notifier.batch({...batch,failed:0,remaining:1},record);advance(500);
  assert(!cards().includes(oldError),'a retry that clears the last failure cannot leave its old error visible');
  await notifier.batch({...batch,saved:2,failed:0},record);advance(500);
  assert(!cards().some(x=>/All 2|Saved 2/.test(x.querySelector('.message').textContent)),'success opt-out still prevents a new success card');
  // Retrying the only failed member leaves no terminal slot: update an existing card, but never create an initial progress card.
  for(const enabled of [true,false]) {
    for(const card of cards())card.querySelector('.close').click();
    const notify=sb.ImageSaverFeedbackTracker.createNotifier({lang:'en',getPrefs:async()=>({notifySuccess:enabled}),deliver:async(record,opts)=>show({...opts,id:record.id,origin:'https://example.com',theme:'violet'}).success});
    const pending={id:'batch-retry-empty-'+enabled,site:'x',count:2,saved:0,failed:0,cancelled:0,skipped:0,remaining:2};
    const rec={id:'op-820000',state:'failed'};
    await notify.batch(pending,rec);
    assert.equal(cards().length,0,'no card before the first terminal result');
    await notify.batch({...pending,failed:1,remaining:1},rec);
    const error=cards()[0];error.querySelector('.open').focus();
    await notify.batch(pending,rec);advance(500);
    if(enabled)assert.equal(error.querySelector('.message').textContent,'x.com · Saved 0 of 2','retrying the only failed member clears the old error and updates progress');
    else assert(!cards().includes(error),'retrying the only failed member retires the error even with zero settled slots');
  }

  // A page card outlives a service worker: a fresh notifier must still remove its stale error after retry succeeds.
  for(const card of cards())card.querySelector('.close').click();
  const freshNotifier=()=>sb.ImageSaverFeedbackTracker.createNotifier({lang:'en',getPrefs:async()=>({notifySuccess:false}),deliver:async(record,opts)=>show({...opts,id:record.id,origin:'https://example.com',theme:'violet'}).success});
  await freshNotifier().batch(batch,record);
  const stale=cards()[0];stale.querySelector('.open').focus();
  await freshNotifier().batch({...batch,saved:2,failed:0},record);
  assert(!cards().includes(stale),'a fresh worker removes the previous error without creating a success notice');

  // A burst may name one account only while every result belongs to that account.
  advance(20000);
  const authored=(id,author)=>({...n(id),authorLabel:author,title:'Saved · '+author});
  show(authored('op-author-1','@owner'));show(authored('op-author-2','@owner'));advance(600);
  assert.equal(cards().at(-1).querySelector('.title').textContent,'Saved: 2 · @owner');
  show(authored('op-author-3','@other'));advance(600);
  assert.equal(cards().at(-1).querySelector('.title').textContent,'Saved: 3','mixed-account totals must not name the latest account');
  assert.equal(show({...n('op-author-4'),authorLabel:'x'.repeat(81)}).success,false);
  {
  // Compact fields replace technical summary copy only in presentation; originals and foreign cache keys never reach the page.
  advance(20000);for(const card of cards())card.querySelector('.close').click();advance(20000);
  const preview='data:image/webp;base64,'+Buffer.from('RIFF0000WEBPtest').toString('base64');
  const compact={...n('op-compact-1'),compactTitle:'Saved · @owner',compactMessage:'x.com · JPG · 189 KB',siteLabel:'x.com',mediaType:'pic',openLabel:'Open ↗',thumbnail:preview};
  assert.equal(show(compact).success,true);
  const card=cards()[0],img=card.querySelector('img'),button=card.querySelector('.open');
  assert.equal(card.querySelector('.title').textContent,'Saved · @owner');assert.equal(card.querySelector('.message').textContent,'x.com · JPG · 189 KB');
  assert.equal(img.getAttribute('src'),preview);assert.equal(img.width,40);assert.equal(img.height,40);assert.equal(img.alt,'');
  assert.equal(button.textContent,'Open ↗');assert.equal(button.getAttribute('aria-label'),'Open manager');
  img.dispatchEvent(new w.Event('error'));assert(img.hidden && card.querySelector('svg').style.display!=='none','blocked/undecodable preview keeps the type fallback');
  img.dispatchEvent(new w.Event('load'));assert(!img.hidden && card.querySelector('svg').style.display==='none','a decoded bounded image replaces only the decorative glyph');
  show({...compact,id:'op-compact-2',siteLabel:'reddit.com',authorLabel:'@other'});advance(500);
  assert(card.querySelector('img').getAttribute('src')===preview && card.querySelector('.message').textContent==='MediaLatch','coalesced mixed sites show the latest thumbnail without a false common site');
  for(const bad of ['https://example.com/a.jpg','data:image/svg+xml,<svg onload=alert(1)>',preview+'x'.repeat(22000),'data:image/webp;base64,YmFk'])assert.equal(show({...compact,id:'op-bad-preview',thumbnail:bad}).success,false,'reject non-WebP, malformed, oversized or remote preview');
  assert.equal(show({...compact,id:'op-foreign-preview',origin:'https://other.example'}).success,false,'preview cannot cross the original notice origin');
  const emitted=[],producer=sb.ImageSaverFeedbackTracker.createNotifier({lang:'en',getPrefs:async()=>({notifySuccess:true}),deliver:async(r,o)=>{emitted.push(o);return true;}});
  await producer({id:'op-copy-001',state:'complete',site:'x',output:{type:'pic',ext:'.jpg',evidence:'verified_mime',sizeBytes:189000,sizeKind:'measured'}});
  assert.equal(emitted[0].compactMessage,'x.com · JPG · 189\u00a0KB');assert(!/Result:|verified|KiB|MiB/.test(emitted[0].compactMessage),'success subtitle contains only useful display metadata');
  await producer.batch({id:'batch-mixed-001',site:'x',count:3,saved:1,failed:0,cancelled:1,skipped:1,remaining:0},{id:'op-copy-002',state:'complete',output:{}});
  assert(!/All 3/.test(emitted[1].compactTitle) && /cancelled/.test(emitted[1].compactMessage) && /skipped/.test(emitted[1].compactMessage),'finished mixed outcomes never claim all files saved');
  for(const item of cards())item.querySelector('.close').click();advance(20000);
  show({...n('op-visible-1'),siteLabel:'x.com'});show({...n('op-visible-2'),siteLabel:'x.com'});advance(500);
  show({...n('op-visible-3','error'),siteLabel:'x.com',successEnabled:false});advance(500);
  assert.equal(cards()[0].querySelector('.count').textContent,'1','errors-only badge excludes successful results that the summary hides');
  for(const item of cards())item.querySelector('.close').click();advance(20000);
  show({...n('op-batch-error'),batch:'batch-error-spin',final:false,kind:'error',badge:'3'});
  assert(!cards()[0].classList.contains('pending') && cards()[0].querySelector('.status').textContent==='!','an unfinished error batch keeps a stable error glyph');
  // Execute the production cache-to-notice helper with only a private cache and manager injected.
  const bg=fs.readFileSync(path.join(REPO_ROOT,'worker/download_jobs.js'),'utf8');
  const helper=bg.slice(bg.indexOf('async function feedbackNoticeThumbnail('),bg.indexOf('var feedbackNotifier ='));
  const gets=[],pending=new Map();let timerId=0;
  const own={id:'job-owned',op:'op-owned',state:'complete'},other={id:'job-foreign',op:'op-other',state:'complete'};
  const ctx={downloadManager:{list:async()=>({jobs:[other,own]})},thumbnailCache:{get:async(id,op)=>{gets.push([id,op]);return preview;}},setTimeout:(fn,ms)=>{const id=++timerId;pending.set(id,{fn,ms});return id;},clearTimeout:id=>pending.delete(id)};
  vm.createContext(ctx);vm.runInContext(helper,ctx);
  assert.equal(await ctx.feedbackNoticeThumbnail({id:'op-owned',state:'complete'}),preview);assert.deepEqual(gets,[['job-owned','op-owned']]);assert.equal(pending.size,0);
  own.state='exporting';assert.equal(await ctx.feedbackNoticeThumbnail({id:'op-owned',state:'complete'}),preview,'terminal feedback can precede manager completion');
  gets.length=0;assert.equal(await ctx.feedbackNoticeThumbnail({id:'op-missing',state:'complete'}),null);assert.equal(await ctx.feedbackNoticeThumbnail({id:'op-owned',state:'failed'}),null);assert.equal(gets.length,0,'missing/failed/foreign operations cannot read a thumbnail');
  ctx.thumbnailCache.get=async()=>{throw Error('cache unavailable');};assert.equal(await ctx.feedbackNoticeThumbnail({id:'op-owned',state:'complete'}),null,'cache failure preserves notice delivery');
  ctx.thumbnailCache.get=()=>new Promise(()=>{});const slow=ctx.feedbackNoticeThumbnail({id:'op-owned',state:'complete'});await new Promise(r=>setImmediate(r));
  assert.equal([...pending.values()][0].ms,100);[...pending.values()][0].fn();assert.equal(await slow,null);assert.equal(pending.size,0,'optional cache lookup cannot hold delivery beyond its fallback timer');
  }
  for(const c of cards())c.querySelector('.close').click();page.focus();hidden=false;
  const timerNotice={...n('op-rail-one'),batch:'batch-rail-reset',final:true};show(timerNotice);advance(4800);
  const railCard=cards()[0];event(railCard,'mouseenter');assert(Math.abs(Number(railCard.querySelector('.lifetime').style.getPropertyValue('--remaining'))-.2)<.001);
  show({...timerNotice,id:'op-rail-two'});assert.equal(railCard.querySelector('.lifetime').style.getPropertyValue('--remaining'),'1','Hovered update repaints reset lifetime');advance(10000);assert(cards().includes(railCard));event(railCard,'mouseleave');advance(5999);assert(cards().includes(railCard));advance(1);assert(!cards().includes(railCard));
  // Cache finishes after the first miss but before the initial card arrives: delivery rechecks after mounting.
  {
    for(const c of cards())c.querySelector('.close').click();advance(20000);
    const bg=fs.readFileSync(path.join(REPO_ROOT,'worker/download_jobs.js'),'utf8'),tiny='data:image/webp;base64,'+Buffer.from('RIFF0000WEBPtest').toString('base64');
    let available=false,durationMs=8000,uiTheme='obsidian',uiLanguage='en',uiMotion='full',preferenceReads=0,failPreferences=false;const order=[],delivered=[];
    const record={id:'op-before-card',state:'complete',noticeTarget:{tabId:7,origin:'https://example.com'}};
    const ctx={URL,setTimeout,clearTimeout,FeedbackLib:sb.ImageSaverFeedback,feedbackTracker:{get:async()=>record},ImageSaverFeedbackTracker:{createNotifier:d=>d},
      thumbnailCache:{get:async()=>available?tiny:null},downloadManager:{list:async()=>({jobs:[{id:'job-before-card',op:record.id,state:'exporting'}]})},
      chrome:{i18n:{getUILanguage:()=> 'en'},storage:{local:{get:async()=>{preferenceReads++;if(failPreferences)throw Error('STORAGE_READ');return {noticeDurationMs:durationMs,uiTheme,uiLanguage,uiMotion};}}},tabs:{get:async()=>({url:'https://example.com/gallery'}),sendMessage:async(tab,msg)=>{
        if(msg.action==='MEDIALATCH_NOTICE'){if(!available){available=true;await ctx.feedbackNoticePreviewChanged('job-before-card',record.id);}order.push(msg.action);delivered.push(msg.notice);return show(msg.notice);}
        order.push(msg.action);
        let response;listeners[0](msg,{id:'testid'},r=>response=r);return response;
      }}}};
    vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(REPO_ROOT,'lib/i18n.js'),'utf8'),ctx);
    vm.runInContext(bg.slice(bg.indexOf('async function feedbackNoticeThumbnail('),bg.indexOf('// All-time statistics')),ctx);
    await ctx.feedbackNotifier.deliver(record,n(record.id));await new Promise(r=>setImmediate(r));
    assert.deepEqual(order,['MEDIALATCH_NOTICE_PREVIEW','MEDIALATCH_NOTICE','MEDIALATCH_NOTICE_PREVIEW']);
    assert.equal(preferenceReads,1,'notice palette, lifetime and language share one storage snapshot');
    assert.equal(delivered[0].uiMotion,'full');uiMotion='reduced';storage[0]({uiMotion:{newValue:uiMotion}},'local');
    assert.equal(cards()[0].querySelector('img').getAttribute('src'),tiny,'post-delivery recheck closes the pre-mount preview race');
    assert.equal(delivered[0].theme,'obsidian');assert.equal(root().host.style.getPropertyValue('--ml-bg'),'#161619');for(const [input,expected] of [['sakura','sakura'],['red','sakura'],['blue','obsidian'],['violet','obsidian'],['dark','dark'],['light','light'],['unknown','obsidian']]){uiTheme=input;await ctx.feedbackNotifier.deliver(record,n(record.id));assert.equal(delivered.at(-1).theme,expected,input);}assert.equal(delivered[0].durationMs,8000);durationMs=0;await ctx.feedbackNotifier.deliver(record,n(record.id));assert.equal(delivered.at(-1).durationMs,0,'Background forwards until-dismissed duration without treating zero as a missing default');durationMs=-1;await ctx.feedbackNotifier.deliver(record,n(record.id));assert.equal(delivered.at(-1).durationMs,4000,'Background replaces invalid stored duration with four seconds');
    uiTheme='sakura';uiLanguage='ru';await ctx.feedbackNotifier.deliver(record,n(record.id));assert.equal(delivered.at(-1).copyLabel,ctx.ImageSaverI18n.t('ru','notice.copySource'));assert.equal(delivered.at(-1).theme,'sakura');
    assert.equal(delivered.at(-1).uiMotion,'reduced');
    failPreferences=true;await ctx.feedbackNotifier.deliver(record,n(record.id));assert.equal(delivered.at(-1).theme,'obsidian');assert.equal(delivered.at(-1).durationMs,4000);assert.equal(delivered.at(-1).copyLabel,ctx.ImageSaverI18n.t('en','notice.copySource'),'failed optional preferences retain browser-language delivery');
  }
  // Sharing and late previews target the latest live operation, without replaying a notice.
  for(const c of cards())c.querySelector('.close').click();advance(20000);page.focus();
  const tiny='data:image/webp;base64,'+Buffer.from('RIFF0000WEBPtest').toString('base64');
  const share={canShare:true,copyLabel:'Copy source link',copyLatestLabel:'Copy latest file source link',copiedLabel:'Link copied',copyFailedLabel:'Copy failed',copyUnconfirmedLabel:'Check the clipboard or retry'};
  let copied=[],copyOK=true;w.MediaLatchCopyKit={copyText:async url=>{if(copyOK)copied.push(url);return {copied:copyOK};}};
  w.chrome.runtime.sendMessage=async m=>{sent.push(m);return m.action==='SOURCE_LINK_GET'?{success:true,url:'https://fixupx.com/owner/status/42'}:{success:true};};
  const patch=(id,thumbnail=tiny,sender={id:'testid'},origin='https://example.com')=>{let result;listeners[0]({action:'MEDIALATCH_NOTICE_PREVIEW',id,origin,thumbnail},sender,r=>result=r);return result;};
  show({...n('op-share-001'),...share});let live=cards()[0],copy=live.querySelector('.copy');
  assert(!copy.hidden && copy.getAttribute('aria-label')==='Copy source link');
  advance(1000);const deadline=[...timers.values()].find(t=>t.time===clock+5000)?.time;
  assert.equal(patch('op-share-001').success,true);assert.equal(live.querySelector('img').getAttribute('src'),tiny);assert([...timers.values()].some(t=>t.time===deadline),'late preview preserves expiration');
  assert.equal(patch('op-share-001',tiny,{id:'foreign'}).success,false);assert.equal(patch('op-share-001',tiny,{id:'testid'},'https://other.example').success,false);
  copy.focus();copy.click();await new Promise(r=>setImmediate(r));assert.equal(copied.length,1);assert.equal(live.querySelector('.copy-result').textContent,'Link copied');assert.equal(root().activeElement,copy);
  show({...n('op-share-002'),...share});advance(500);assert.equal(live.querySelector('.copy').getAttribute('aria-label'),'Copy latest file source link');
  assert(!live.querySelector('img[src]'),'new latest item cannot keep the earlier thumbnail');
  patch('op-share-001');assert(!live.querySelector('img[src]'),'old operation cannot replace latest thumbnail');patch('op-share-002');assert.equal(live.querySelector('img').getAttribute('src'),tiny);
  copyOK=false;live.querySelector('.result').click();await new Promise(r=>setImmediate(r));assert.equal(sent.at(-1).op,'op-share-002');assert.equal(live.querySelector('.copy-result').textContent,'Copy failed');assert.equal(copied.length,1,'failure never claims a clipboard write');
  w.MediaLatchCopyKit.copyText=async()=>({copied:false,unconfirmed:true});
  copy.click();await new Promise(r=>setImmediate(r));assert.equal(live.querySelector('.copy-result').textContent,share.copyUnconfirmedLabel);assert.equal(copied.length,1,'unconfirmed copy never claims success');
  live.querySelector('.close').click();patch('op-share-002');assert.equal(cards().length,0,'late preview cannot resurrect dismissed notices');
  advance(20000);show({...n('op-share-003'),...share});advance(6000);patch('op-share-003');assert.equal(cards().length,0,'late preview cannot resurrect expired notices');
  const pending={...n('op-share-pending'),...share,batch:'batch-share-pending',final:false,durationMs:0};
  w.MediaLatchCopyKit.copyText=async()=>({copied:true});
  show(pending);
  const waiting=cards()[0],indicator=waiting.querySelector('.status'),copyPending=waiting.querySelector('.copy');
  assert(waiting.classList.contains('pending') && indicator.textContent==='' && indicator.getAttribute('aria-hidden')==='true','pending uses a decorative shape instead of a font glyph');
  copyPending.focus();copyPending.click();await new Promise(r=>setImmediate(r));
  assert.equal(waiting.querySelector('.copy-result').textContent,share.copiedLabel);
  assert.equal(root().activeElement,copyPending);
  const spinnerRule=root().querySelector('style').textContent.match(/\.pending \.status\{([^}]+)\}/)[1];
  assert.match(spinnerRule,/width:12px;height:12px;aspect-ratio:1 \/ 1;flex:0 0 auto/);
  assert.match(spinnerRule,/border-radius:50%/);
  advance(3000);show({...pending,title:'Still saving'});advance(500);
  assert.equal(waiting.querySelector('.status'),indicator);
  assert.equal(indicator.textContent,'');
  show({...pending,final:true});advance(500);
  assert(!waiting.classList.contains('pending') && indicator.textContent==='✓','completion replaces the waiting indicator');
  waiting.querySelector('.close').click();
  // Stored corners also move a continuing series without replacing its DOM or focused action.
  const corners={'bottom-right':'auto 16px 16px auto','bottom-left':'auto auto 16px 16px','top-right':'16px 16px auto auto','top-left':'16px auto auto 16px'};
  let index=0;
  for(const [corner,inset] of Object.entries(corners)) {
    advance(20000);show({...n('op-corner-'+(++index)),corner});
    assert.equal(root().host.style.getPropertyValue('inset'),inset,'A new notice uses '+corner);
  }
  const current=cards()[0];current.querySelector('.close').focus();
  for(const cb of storage)cb({noticeCorner:{newValue:'top-right'}},'local');
  assert.equal(root().host.style.getPropertyValue('inset'),corners['top-right']);assert.equal(cards()[0],current,'Corner changes keep card identity');assert.equal(root().activeElement,current.querySelector('.close'),'Corner changes retain keyboard focus');
  show({...n('op-corner-update'),corner:'top-left'});assert.equal(root().host.style.getPropertyValue('inset'),corners['top-left'],'A continuing series receives the latest corner');
  // Thumbnail actions retain the notice and request an original preview of its owning operation.
  advance(20000);show({...n('op-preview-01'),canPreview:true,previewLabel:'View full image',previewFailedLabel:'Preview failed'});advance(500);
  const thumbnail=cards()[0].querySelector('.preview');assert.equal(thumbnail.disabled,false);assert.equal(thumbnail.getAttribute('aria-label'),'View full image');
  openOK=false;thumbnail.click();await new Promise(r=>setImmediate(r));assert.equal(sent.at(-1).preview,true);assert.equal(sent.at(-1).id,'op-preview-01');assert.equal(cards().length,1);assert.equal(thumbnail.disabled,false);
  openOK=true;thumbnail.click();await new Promise(r=>setImmediate(r));assert.equal(cards().length,1,'Opening the page overlay keeps the notice');
  // The page host is closed Shadow DOM and never receives original data or paths.
  const v=new JSDOM('<button id="before">Before</button>',{url:'https://site.test/',runScripts:'outside-only',pretendToBeVisual:true}),vw=v.window,vh=[],vr=[];
  const va=vw.Element.prototype.attachShadow;vw.Element.prototype.attachShadow=function(o){const r=va.call(this,o);vr.push(r);return r};
  vw.matchMedia=()=>({matches:true});vw.chrome={runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onMessage:{addListener:f=>vh.push(f)}}};
  vw.eval(fs.readFileSync(path.join(REPO_ROOT,'content/content_viewer.js'),'utf8'));vw.eval(fs.readFileSync(path.join(REPO_ROOT,'content/content_viewer.js'),'utf8'));assert.equal(vh.length,1);
  const token='12345678-1234-1234-1234-123456789abc',dispatch=(m,s={id:'extension'})=>{let r;vh[0](m,s,x=>r=x);return r};
  vw.document.getElementById('before').focus();dispatch({action:'MEDIALATCH_VIEWER_SHOW',token},{id:'foreign'});assert.equal(vr.length,0);
  dispatch({action:'MEDIALATCH_VIEWER_SHOW',token});dispatch({action:'MEDIALATCH_VIEWER_READY',token});const host=vr[0].host;assert.equal(host.shadowRoot,null);assert.equal(host.style.inset,'0px');assert.equal(host.style.width,'100%');assert.equal(host.style.height,'100%');assert.equal(vw.document.documentElement.style.overflow,'hidden');
  assert.equal(vr[0].querySelector('iframe').src,'chrome-extension://extension/popup/preview.html#'+token);
  dispatch({action:'MEDIALATCH_VIEWER_HIDE',token:'wrong'});assert.equal(host.isConnected,true);dispatch({action:'MEDIALATCH_VIEWER_HIDE',token});assert.equal(host.isConnected,false);assert.equal(vw.document.documentElement.style.overflow,'');assert.equal(vw.document.activeElement.id,'before');
  const animations=[];
  vw.HTMLElement.prototype.animate=function(frames){animations.push(frames);return {cancel(){}};};
  for(const [script,kind] of [['content_viewer','VIEWER'],['content_posting','POST']]){
    if(kind==='POST')vw.eval(fs.readFileSync(path.join(REPO_ROOT,'content',script+'.js'),'utf8'));
    const listener=vh.at(-1),send=(action,uiMotion)=>listener({action:'MEDIALATCH_'+kind+'_'+action,token,uiMotion},{id:'extension'},()=>{});
    send('SHOW','full');send('READY');
    assert.equal(animations.at(-1)[0].opacity,0,'Full enables the '+kind+' host entrance under OS reduce');
    assert.equal(animations.length,kind==='VIEWER'?1:2);
  }
  v.window.close();
  for(const c of cards())c.querySelector('.close').click();advance(20000);page.focus();
  for(const durationMs of [2000,4000,8000]){
    const timed={...n('op-duration-'+durationMs),durationMs,batch:'batch-duration-'+durationMs,final:true};
    assert.equal(show(timed).success,true);const c=cards().at(-1);advance(durationMs-1);assert(cards().includes(c));advance(1);assert(!cards().includes(c),'Configured final notice deadline is exact');
  }
  assert.equal(show({...n('op-duration-bad'),durationMs:3}).success,false);assert.equal(show({...n('op-duration-bad'),durationMs:'4000'}).success,false);
  assert.equal(w.MediaLatchNoticeTest,undefined,'No website-accessible local test API');
  show({...n('op-duration-stay'),durationMs:0,batch:'batch-duration-stay',final:true});const stay=cards().at(-1);assert(stay.querySelector('.lifetime').hidden);advance(120000);assert(cards().includes(stay));stay.querySelector('.close').click();assert(!cards().includes(stay));
  const local=new JSDOM('<button id="test">Test</button>',{url:'chrome-extension://testid/popup/popup.html',runScripts:'outside-only',pretendToBeVisual:true}),lw=local.window,lr=[],localTimers=new Map();let localId=0,localCalls=0;
  const la=lw.Element.prototype.attachShadow;lw.Element.prototype.attachShadow=function(o){const s=la.call(this,o);lr.push(s);return s;};
  lw.setTimeout=(fn,ms)=>{const id=++localId;localTimers.set(id,{fn,ms});return id};lw.clearTimeout=id=>localTimers.delete(id);lw.matchMedia=()=>({matches:true});lw.chrome={runtime:{id:'testid',onMessage:{addListener(){}},sendMessage:()=>{localCalls++}}};
  lw.eval(renderer);
  lw.MediaLatchNoticeTest=lw.MediaLatchNoticeRenderer({reduced:()=>lw.matchMedia().matches,getSourceLink:lw.chrome.runtime.sendMessage,openNotice:lw.chrome.runtime.sendMessage,copyText:lw.chrome.runtime.sendMessage}).test;
  const options={title:'Test notification',message:'No file was saved',dismissLabel:'Dismiss test',durationMs:4000,corner:'top-left',theme:'light'};
  assert.equal(lw.MediaLatchNoticeTest(options),true);assert.equal(lr[0].querySelector('.title').textContent,options.title);assert(lr[0].querySelector('.open').hidden);assert(lr[0].querySelector('.preview').disabled);assert.equal(lr[0].host.style.inset,'16px auto auto 16px');
  assert([...localTimers.values()].some(t=>t.ms===4000));lw.MediaLatchNoticeTest({...options,durationMs:0});assert.equal(lr[0].querySelectorAll('.notice').length,1,'Repeated test replaces its own card');assert.equal(localTimers.size,0,'Until dismissed schedules no expiry');assert(lr[0].querySelector('.lifetime').hidden);lr[0].querySelector('.close').click();assert.equal(localCalls,0,'Local test sends no download, feedback, manager or statistics message');lw.MediaLatchNoticeTest({...options,theme:'obsidian'});assert.equal(lr[0].host.style.getPropertyValue('--ml-bg'),'#161619','Obsidian notices use their own neutral palette');lw.close();
  console.log('PASS configurable notice duration and extension-only real-renderer local test');
  console.log('PASS notice preview action and isolated full-viewport viewer host');
  console.log('PASS grouped and batch notices: trusted routing/text, stable burst card, counts/coalescing/dedup/suppression, opt-out, locale/focus/timers/motion and session-only targets');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>dom.window.close());
