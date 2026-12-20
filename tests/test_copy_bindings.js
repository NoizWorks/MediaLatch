'use strict';
// Real DOM ownership and lifecycle; clipboard is simulated, painted layout is a separate native check.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { JSDOM } = createRequire(path.join(__dirname, '../ui/package.json'))('jsdom');
const content = require('./helpers/content.cjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const actions = (id = 'actions', active = false, share = '') => `<div role="group" aria-label="Post actions" id="${id}"><button data-testid="reply"></button><button data-testid="${active ? 'unretweet' : 'retweet'}"></button><button data-testid="${active ? 'unlike' : 'like'}"></button>${share}</div>`;
const poll = '<div role="group" id="poll"><button>Choice A</button><button>Choice B</button></div>';
const article = (body, id = '2113812173621449023') => `<article data-testid="tweet"><a href="/fixture/status/${id}"><time>now</time></a>${body}</article>`;
const modernShare = '<button data-engagement-action="share" data-slot="xds-menu-trigger"></button>';
const modernActions = grouped => `<div id="modern"${grouped ? ' role="group"' : ''}><div data-engagement-action="reply"><a href="/compose/post">Reply</a></div><div data-engagement-action="retweet"><button>Repost</button></div><div data-engagement-action="like"><button>Like</button></div><div id="modern-end"><div data-engagement-action="bookmark"><button>Bookmark</button></div>${modernShare}</div></div>`;
let passed = 0;
async function test(name, run, { html = article(poll + actions()), url = 'https://x.com/home', script = 'content_x.js', scan = '__scanAndInjectXCopyButtons', selector = '.image-saver-x-copy-wrap', prepare } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document, copied = [];
  w.chrome = { storage: { local: { get(defaults, cb) { cb?.(defaults); return Promise.resolve(defaults); } }, onChanged: { addListener() {} } } };
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async text => copied.push(text) } });
  try {
    prepare?.({ w, d });
    const source = content.source(script);
    w.eval(source);
    await sleep(45);
    await run({ w, d, copied, source, scan: () => w[scan](d), buttons: () => [...d.querySelectorAll(selector)] });
    passed++;
    console.log('PASS ' + name);
  } finally { w.close(); }
}

(async () => {
  const legacyPost = '/fixture/status/2113812173621449023';
  for (const [page, share] of [
    ['/home', '<button data-testid="share"></button>'],
    [legacyPost, '<button aria-label="Share post"></button>'],
    [legacyPost, '<button aria-label="Поделиться постом" aria-haspopup="menu"></button>']
  ]) await test('legacy X accepts marked and localized Share on ' + page, async p => {
    const [copy] = p.buttons();
    assert.equal(p.buttons().length, 1);
    assert.equal(copy.parentElement.id, 'actions');
    assert.equal(copy.nextElementSibling, p.d.querySelector('#actions button:last-child'));
    copy.click(); await sleep(0);
    assert.deepEqual(p.copied, ['https://fixupx.com' + legacyPost]);
  }, { html: '<div id="react-root">' + article(poll + actions('actions', false, '<button data-testid="bookmark"></button>' + share)) + '</div>', url: 'https://x.com' + page });

  for (const grouped of [true, false]) await test('x-web keeps one Copy before Share across bar replacement (' + (grouped ? 'group' : 'plain parent') + ')', async p => {
    const expected = 'https://fixupx.com/outer/status/42';
    assert.equal(p.d.getElementById('react-root'), null);
    const [old] = p.buttons();
    assert.equal(p.buttons().length, 1);
    assert.equal(old.parentElement.id, 'modern-end');
    assert.equal(old.nextElementSibling.dataset.engagementAction, 'share');
    assert.equal(p.d.querySelector('#poll .image-saver-x-copy-wrap'), null);
    assert.equal(p.d.querySelector('[data-testid="quoteTweet"] .image-saver-x-copy-wrap'), null);
    assert.equal(p.d.querySelector('#replies').previousElementSibling.id, 'modern');
    old.click(); await sleep(0);
    assert.deepEqual(p.copied, [expected]);
    p.d.querySelector('#modern').outerHTML = modernActions(grouped);
    old.click(); await sleep(60);
    assert.deepEqual(p.copied, [expected]);
    const [copy] = p.buttons();
    assert.notEqual(copy, old);
    assert.equal(p.scan(), 0);
    assert.equal(p.buttons().length, 1);
    copy.click(); await sleep(0);
    assert.deepEqual(p.copied, [expected, expected]);
  }, { html: `<article><div role="group" id="poll"><button>Choice</button><button aria-label="Share poll"></button></div><div data-testid="quoteTweet"><a href="/quoted/status/12"><time>Quote</time></a>${modernShare}</div><a href="/someone/status/8">A linked post</a><a data-engagement-action="media" href="/outer/status/42/photo/1"><img src="https://pbs.twimg.com/media/fixture"></a><a data-base-ui-tooltip-trigger href="/outer/status/42">Timestamp</a>${modernActions(grouped)}<div id="replies">Relevant ▾ <a>View quotes ›</a></div></article>`, url: 'https://x.com/outer/status/42' });

  const quoteOnly = '<div data-testid="quoteTweet"><a data-base-ui-tooltip-trigger href="/quoted/status/12"><time>Quote</time></a></div>';
  for (const [frontend, html] of [
    ['x-web', `<article>${quoteOnly}${modernActions(true)}</article>`],
    ['legacy', `<article data-testid="tweet">${quoteOnly}${actions()}</article>`]
  ]) await test(frontend + ' never copies a neighboring thread URL when only a quote has a permalink', async p => {
    const [copy] = p.buttons();
    assert.equal(p.buttons().length, 1);
    copy.click(); await sleep(0);
    assert.deepEqual(p.copied, []);
    assert(copy.classList.contains('is-error'));
  }, { html, url: 'https://x.com/outer/status/42' });

  await test('x-web ignores a group outside the post, even if it contains other actions', async p => {
    assert.equal(p.buttons().length, 0);
  }, { html: `<div role="group"><button data-testid="reply"></button><article><div>${modernShare}</div></article></div>` });

  await test('x-web media keeps its own post ID and caption without legacy test IDs', async p => {
    const site = p.w.__medialatchSite.x;
    const [outer, quoted] = p.d.querySelectorAll('img');
    const owner = site.ownerOf(outer).owner;
    assert.equal(site.idOf(owner, false), '42');
    assert.equal(site.postText(outer), 'Outer caption');
    assert.equal(site.postText(quoted), 'Quoted caption');
  }, { html: `<div data-navigation-stop><article><a href="/outer"><div dir="auto">Display name</div></a><a href="/wrong/status/8">Link in caption</a><div dir="auto">Outer caption</div><a href="/outer/status/42/photo/1"><img></a><a data-base-ui-tooltip-trigger href="/outer/status/42">Timestamp</a><div data-testid="quoteTweet"><div dir="auto">Quoted caption</div><img></div>${modernActions(true)}</article></div>` });

  await test('x-web Share inside a standalone media viewer keeps the route ID proof', async p => {
    const site = p.w.__medialatchSite.x;
    const owner = site.ownerOf(p.d.querySelector('video')).owner;
    assert.equal(owner.tagName, 'DIALOG');
    assert.equal(site.idOf(owner, false), '42');
    assert.equal(p.buttons().length, 0);
  }, { html: `<dialog open><video></video>${modernActions(true)}</dialog>`, url: 'https://x.com/outer/status/42/video/1' });

  await test('Shorts ignores a related-video carousel without weakening owner or route conflicts', async p => {
    const [owner, neighbor] = p.d.querySelectorAll('ytd-reel-video-renderer');
    const current = owner.querySelector('.ytp-title-link');
    p.buttons()[0].click(); await sleep(0);
    assert.deepEqual(p.copied, ['https://koutube.com/shorts/Ivw8Mo3LVi0'], 'the first Short is not ambiguous with its related-video recommendation');
    p.buttons()[1].click(); await sleep(0);
    assert.equal(p.copied.length, 1, 'an inactive renderer with only a recommendation has no owning ID');
    current.href = '/shorts/dQw4w9WgXcQ';
    owner.querySelector('yt-reel-carousel-view-model a').href = '/shorts/Ivw8Mo3LVi0';
    p.buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 1, 'a recommendation matching the route cannot override a conflicting player title');
    current.href = '/shorts/Ivw8Mo3LVi0';
    owner.insertAdjacentHTML('beforeend', '<a href="/shorts/dQw4w9WgXcQ">Another unclassified link</a>');
    p.buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 1, 'unknown conflicting links still fail closed');
    owner.lastElementChild.remove();
    p.buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'the same control recovers after the owner conflict is removed');
    assert(neighbor.isConnected);
  }, { html: '<ytd-shorts><ytd-reel-video-renderer is-active><div class="ytp-title"><a class="ytp-title-link" href="https://www.youtube.com/shorts/Ivw8Mo3LVi0"></a></div><yt-reel-carousel-view-model><button-view-model><a href="/shorts/0WCxg0KKawk"></a></button-view-model></yt-reel-carousel-view-model><reel-action-bar-view-model><button aria-label="Share"></button></reel-action-bar-view-model></ytd-reel-video-renderer><ytd-reel-video-renderer><yt-reel-carousel-view-model><a href="/shorts/Ivw8Mo3LVi0"></a></yt-reel-carousel-view-model><reel-action-bar-view-model><button aria-label="Share"></button></reel-action-bar-view-model></ytd-reel-video-renderer></ytd-shorts>', url: 'https://www.youtube.com/shorts/Ivw8Mo3LVi0', script: 'content_youtube.js', scan: '__scanAndInjectYouTubeCopyButtons', selector: '.image-saver-yt-copy-wrap' });
  await test('Shorts cold open resolves only the unique visible owner before active markers and playback, then follows scroll', async p => {
    const reels = [...p.d.querySelectorAll('ytd-reel-video-renderer')];
    const buttons = () => reels.map(r => r.querySelector('.image-saver-yt-copy-wrap'));
    assert(buttons().every(Boolean));
    buttons()[0].click(); await sleep(0);
    assert.deepEqual(p.copied, ['https://koutube.com/shorts/Ivw8Mo3LVi0'], 'first paused Short copies without a preparatory scroll');
    buttons()[1].click(); await sleep(0);
    assert.equal(p.copied.length, 1, 'preloaded blank neighbor never borrows the current URL');
    p.w.history.replaceState({}, '', '/shorts/dQw4w9WgXcQ');
    buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 1, 'URL-before-owner transition never copies the next ID from the previous blank renderer');
    buttons()[0].remove(); p.scan();
    buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 1, 'reinserting a control cannot renew cold authority for the previous renderer');
    p.w.__shortsOffset = 800; reels[1].setAttribute('is-active', '');
    buttons()[1].click(); await sleep(0);
    assert.equal(p.copied.at(-1), 'https://koutube.com/shorts/dQw4w9WgXcQ', 'scroll resolves the new selected item at click time');
    buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'previous blank owner never borrows the new URL');
    reels[1].setAttribute('data-video-id', 'Ivw8Mo3LVi0');
    buttons()[1].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'visible owner still rejects a stale conflicting ID');
    reels[1].removeAttribute('data-video-id');
    reels[1].removeAttribute('is-active');
    p.w.history.replaceState({}, '', '/shorts/Ivw8Mo3LVi0');
    buttons()[1].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'preloaded owner has no cold admission even on the earlier route');
    p.w.__shortsOffset = 0;
    reels[1].setAttribute('is-active', '');
    buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'an explicit different active owner blocks viewport fallback');
    reels[1].removeAttribute('is-active');
    reels[0].style.visibility = 'hidden';
    buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'a CSS-hidden owner cannot borrow the page URL');
    reels[0].style.visibility = '';
    reels[1].getBoundingClientRect = reels[0].getBoundingClientRect;
    buttons()[0].click(); await sleep(0);
    assert.equal(p.copied.length, 2, 'overlapping candidate owners fail closed');
  }, { html: '<ytd-shorts>' + [0, 1].map(() => '<ytd-reel-video-renderer><video></video><reel-action-bar-view-model><button aria-label="Share"></button></reel-action-bar-view-model></ytd-reel-video-renderer>').join('') + '</ytd-shorts>', url: 'https://www.youtube.com/shorts/Ivw8Mo3LVi0', script: 'content_youtube.js', scan: '__scanAndInjectYouTubeCopyButtons', selector: '.image-saver-yt-copy-wrap', prepare: ({ w, d }) => {
    Object.defineProperty(w, 'innerWidth', { value: 1280 }); Object.defineProperty(w, 'innerHeight', { value: 800 }); w.__shortsOffset = 0;
    for (const [i, reel] of [...d.querySelectorAll('ytd-reel-video-renderer')].entries()) reel.getBoundingClientRect = () => ({ left: 40, right: 520, top: i * 800 - w.__shortsOffset, bottom: (i + 1) * 800 - w.__shortsOffset, width: 480, height: 800 });
  } });
  await test('a delayed first Shorts rail cannot admit the next route while the old blank owner remains visible', async p => {
    assert.equal(p.buttons().length, 0);
    p.w.history.replaceState({}, '', '/shorts/dQw4w9WgXcQ');
    const owner = p.d.querySelector('ytd-reel-video-renderer');
    owner.insertAdjacentHTML('beforeend', '<reel-action-bar-view-model><button aria-label="Share"></button></reel-action-bar-view-model>');
    p.scan(); p.buttons()[0].click(); await sleep(0);
    assert.deepEqual(p.copied, [], 'late first injection cannot stamp the new URL onto the old renderer');
    owner.setAttribute('data-video-id', 'dQw4w9WgXcQ');
    p.buttons()[0].click(); await sleep(0);
    assert.deepEqual(p.copied, ['https://koutube.com/shorts/dQw4w9WgXcQ'], 'explicit current owner identity still recovers normally');
  }, { html: '<ytd-shorts><ytd-reel-video-renderer><video></video></ytd-reel-video-renderer><ytd-reel-video-renderer><video></video></ytd-reel-video-renderer></ytd-shorts>', url: 'https://www.youtube.com/shorts/Ivw8Mo3LVi0', script: 'content_youtube.js', scan: '__scanAndInjectYouTubeCopyButtons', selector: '.image-saver-yt-copy-wrap', prepare: ({ w, d }) => {
    Object.defineProperty(w, 'innerWidth', { value: 1280 }); Object.defineProperty(w, 'innerHeight', { value: 800 });
    for (const [i, reel] of [...d.querySelectorAll('ytd-reel-video-renderer')].entries()) reel.getBoundingClientRect = () => ({ left: 40, right: 520, top: i * 800, bottom: (i + 1) * 800, width: 480, height: 800 });
  } });
  for (const navigation of [[{ name: 'https://www.youtube.com/shorts/Ivw8Mo3LVi0' }], []]) {
    await test('late Shorts script injection rejects a later SPA URL with ' + (navigation.length ? 'an earlier document route' : 'empty navigation evidence'), async p => {
      p.buttons()[0].click(); await sleep(0);
      assert.deepEqual(p.copied, [], 'browser navigation timing pins the document route before late script injection');
    }, { html: '<ytd-shorts>' + [0, 1].map(() => '<ytd-reel-video-renderer><reel-action-bar-view-model><button aria-label="Share"></button></reel-action-bar-view-model></ytd-reel-video-renderer>').join('') + '</ytd-shorts>', url: 'https://www.youtube.com/shorts/Ivw8Mo3LVi0', script: 'content_youtube.js', scan: '__scanAndInjectYouTubeCopyButtons', selector: '.image-saver-yt-copy-wrap', prepare: ({ w, d }) => {
      Object.defineProperty(w, 'innerWidth', { value: 1280 }); Object.defineProperty(w, 'innerHeight', { value: 800 });
      Object.defineProperty(w.performance, 'getEntriesByType', { value: () => navigation });
      w.history.replaceState({}, '', '/shorts/dQw4w9WgXcQ');
      for (const [i, reel] of [...d.querySelectorAll('ytd-reel-video-renderer')].entries()) reel.getBoundingClientRect = () => ({ left: 40, right: 520, top: i * 800, bottom: (i + 1) * 800, width: 480, height: 800 });
    } });
  }
  await test('shared fullscreen binding guard rejects a retained X control before reconciliation and recovers on exit', async p => {
    const wrap=p.buttons()[0];assert(wrap.hasAttribute('data-medialatch-inline'));
    let fullscreen=p.d.querySelector('article');Object.defineProperty(p.d,'fullscreenElement',{get:()=>fullscreen});
    wrap.click();await sleep(0);assert.deepEqual(p.copied,[]);assert(p.w.MediaLatchCopyKit.isBoundControl(wrap),'fullscreen preserves the owner binding');
    p.d.dispatchEvent(new p.w.Event('fullscreenchange',{bubbles:true}));await sleep(80);assert.equal(p.buttons()[0],wrap,'fullscreen reconciliation must not reconstruct a valid control');
    assert(p.d.documentElement.hasAttribute('data-medialatch-fullscreen'),'the API state drives visibility even when :fullscreen is inside a shadow root');
    fullscreen=null;p.d.dispatchEvent(new p.w.Event('fullscreenchange',{bubbles:true}));await sleep(80);
    assert(!p.d.documentElement.hasAttribute('data-medialatch-fullscreen'));p.buttons()[0].click();await sleep(0);assert.equal(p.copied.length,1);
  });
  await test('Instagram fallback discovery does not rescan the entire feed for already reconciled rails',async p=>{
    const main=p.d.querySelector('main'),query=main.querySelectorAll.bind(main);let broad=0;
    main.querySelectorAll=(selector)=>{if(selector==='button, div[role="button"], span[role="button"], svg')broad++;return query(selector);};
    p.scan();assert.equal(p.buttons().length,6);assert.equal(broad,0,'a feed-wide action search is unnecessary for six proven independent rails');
  },{html:'<main>'+Array.from({length:6},(_,i)=>`<article><a href="/p/Post${i}/"><time>now</time></a><section style="display:flex;flex-direction:row"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div></section></article>`).join('')+'</main>',url:'https://www.instagram.com/',script:'content_instagram.js',scan:'__scanAndInjectInstagramCopyButtons',selector:'.image-saver-ig-copy-wrap'});
  await test('Instagram ordinary feed skips the whole-feed Reel pair search for every known post and still copies each own permalink',async p=>{
    const pair='.image-saver-ig-reel-copy',likes='button, div[role="button"], span[role="button"]';let broad=0;
    for(const el of [p.d.querySelector('main'),p.d.body,p.d.documentElement]){const query=el.querySelectorAll.bind(el);el.querySelectorAll=(selector)=>{if(selector===pair||selector===likes)broad++;return query(selector);};}
    p.scan();assert.equal(p.buttons().length,6);assert([...p.d.querySelectorAll('article')].every(post=>post.querySelectorAll('.image-saver-ig-copy-wrap').length===1),'one Copy in each post');
    assert.equal(broad,0,'an ordinary feed has no Reel pair, so no ancestor walk may search the feed for pairs or Like controls');
    for(const [i,wrap] of p.buttons().entries()){wrap.click();await sleep(0);assert(p.copied[i]?.includes(`/p/Post${i}/`),`post ${i} copies its own permalink`);}
    assert.equal(p.copied.length,6);
    p.w.history.replaceState({},'','/reels/Post0/');p.scan();
    assert(broad>0,'a Reel route keeps the pair ambiguity walk');
  },{html:'<main>'+Array.from({length:6},(_,i)=>`<article><a href="/p/Post${i}/"><time>now</time></a><section style="display:flex;flex-direction:row"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div></section></article>`).join('')+'</main>',url:'https://www.instagram.com/',script:'content_instagram.js',scan:'__scanAndInjectInstagramCopyButtons',selector:'.image-saver-ig-copy-wrap'});
  await test('Instagram ambiguity checks stop once two distinct Like controls prove multiple posts', async p => {
    const third=p.d.querySelector('#third');let examined=0;const get=third.getAttribute.bind(third);
    third.getAttribute=(...args)=>{examined++;return get(...args);};
    assert.equal(p.w.__countDistinctLikeControls(p.d,2),2);assert.equal(examined,0,'irrelevant later candidates are not examined after ambiguity is proven');
    assert.equal(p.w.__countDistinctLikeControls(p.d),3);assert(examined>0,'the full-count default preserves its exact result');
  },{html:'<main><button aria-label="Like"></button><button aria-label="Like"></button><button id="third" aria-label="Like"></button></main>',url:'https://www.instagram.com/',script:'content_instagram.js',scan:'__scanAndInjectInstagramCopyButtons',selector:'.image-saver-ig-copy-wrap'});
  for (const script of ['content_x.js', 'content_instagram.js', 'content_tiktok.js', 'content_youtube.js']) {
    const dom = new JSDOM('<main></main>', { url: 'https://example.invalid/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window; let observers = 0, listeners = 0;
    const Native = w.MutationObserver;
    w.MutationObserver = class extends Native { constructor(cb) { super(cb); observers++; } };
    for (const target of [w, w.document]) { const add = target.addEventListener.bind(target); target.addEventListener = (...args) => { listeners++; return add(...args); }; }
    w.chrome = { storage: { local: { get: (defaults, cb) => cb?.(defaults) }, onChanged: { addListener() {} } } };
    try {
      const source = content.source(script); w.eval(source); await sleep(45);
      const before = { observers, listeners };
      for (let i = 0; i < 6; i++) w.eval(source);
      await sleep(45); assert.deepEqual({ observers, listeners }, before, script + ' reinjection adds no observers or global listeners');
      passed++; console.log('PASS ' + script + ' reinjection keeps its existing listeners/observers');
    } finally { w.close(); }
  }
  await test('X distinguishes unconfirmed clipboard writes from success', async p => {
    p.w.MediaLatchCopyKit.copyText = async () => ({ copied: false, unconfirmed: true, method: 'execCommand_unconfirmed' });
    p.buttons()[0].click(); await sleep(0);
    assert.equal(p.buttons()[0].getAttribute('data-diagnostic-clipboard'), 'unconfirmed');
    assert(!p.buttons()[0].classList.contains('is-success'));
    assert(/confirm|подтверд/i.test(p.buttons()[0].title));
    assert.deepEqual(p.copied, []);
  });
  await test('image poll gets one copy control in its native action bar, never between choices', async p => {
    assert.equal(p.buttons().length, 1);
    assert.equal(p.buttons()[0].parentElement.id, 'actions');
    assert.equal(p.d.querySelector('#poll .image-saver-x-copy-wrap'), null);
    for (let i = 0; i < 10; i++) p.scan();
    assert.equal(p.buttons().length, 1);
    p.buttons()[0].click(); await sleep(0);
    assert.deepEqual(p.copied, ['https://fixupx.com/fixture/status/2113812173621449023']);
  });
  await test('generic groups and partial action lookalikes cannot acquire a copy button', async p => {
    p.d.body.innerHTML = article(poll + '<div role="group"><button data-testid="like"></button></div>');
    p.scan(); assert.equal(p.buttons().length, 0);
    assert.equal(p.w.__injectCopyButtonToActionBar(p.d.querySelector('#poll'), p.d.querySelector('article')), false);
  });
  await test('nested quote and nested article actions cannot become the outer post action bar', async p => {
    for (const quote of ['<div data-testid="quoteTweet">', '<div role="blockquote">', '<article data-testid="tweet">']) {
      const close = quote.startsWith('<article') ? '</article>' : '</div>';
      p.d.body.innerHTML = article(quote + actions('quoted') + close + actions('outer'));
      p.scan(); assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0].parentElement.id, 'outer');
      p.d.querySelector('#outer').remove(); p.scan(); assert.equal(p.buttons().length, 0);
    }
  });
  await test('nested role groups cannot lend their native markers to a parent group', async p => {
    p.d.body.innerHTML = article('<div role="group" id="container">' + poll + actions('inner') + '</div>');
    p.scan(); assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0].parentElement.id, 'inner');
  });
  await test('legacy misplaced and duplicate controls are removed while preserving the valid control', async p => {
    const valid = p.buttons()[0];
    p.d.querySelector('#poll').append(valid.cloneNode(true));
    p.d.querySelector('#actions').append(valid.cloneNode(true));
    p.scan(); assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0], valid);
    valid.remove(); p.d.querySelector('#poll').append(valid);
    p.scan(); assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0].parentElement.id, 'actions');
  });
  await test('removed wrapper is restored despite stale injection marker, including observer-only recovery', async p => {
    p.buttons()[0].remove();
    assert.equal(p.d.querySelector('#actions').dataset.imageSaverBtn, 'true');
    await sleep(70);
    assert.equal(p.buttons().length, 1);
    assert.equal(p.buttons()[0].parentElement.id, 'actions');
  });
  await test('ambiguous action bars retire controls until one native bar remains', async p => {
    const old = p.buttons()[0];
    p.d.querySelector('article').insertAdjacentHTML('beforeend', actions('replacement', true));
    p.scan(); assert.equal(p.buttons().length, 0);
    old.click(); await sleep(0); assert.deepEqual(p.copied, []);
    p.d.querySelector('#actions').remove(); p.scan();
    assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0].parentElement.id, 'replacement');
  });
  await test('detached controls cannot copy and recycled posts resolve their current permalink', async p => {
    const oldArticle = p.d.querySelector('article'), old = p.buttons()[0];
    oldArticle.remove(); old.click(); await sleep(0); assert.deepEqual(p.copied, []);
    p.d.body.append(oldArticle); p.scan();
    p.d.querySelector('a').setAttribute('href', '/recycled/status/123456789');
    p.buttons()[0].dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await sleep(0); assert.deepEqual(p.copied, ['https://fixupx.com/recycled/status/123456789']);
  });
  await test('adjacent posts keep independent controls across reinjection and repeated mutations', async p => {
    p.d.body.insertAdjacentHTML('beforeend', article(actions('second', true), '123456789'));
    p.w.eval(p.source);
    for (let i = 0; i < 10; i++) { p.d.querySelector('#poll').append(p.d.createElement('span')); await sleep(20); }
    assert.equal(p.buttons().length, 2);
    for (const post of p.d.querySelectorAll('article')) assert.equal(post.querySelectorAll('.image-saver-x-copy-wrap').length, 1);
  });
  await test('audit92: a high-resolution avatar displayed at 32px cannot turn an ownerless Instagram rail into a post',async p=>{
    const img=p.d.querySelector('img');
    Object.defineProperty(img,'naturalWidth',{value:640});Object.defineProperty(img,'naturalHeight',{value:640});
    img.getBoundingClientRect=()=>({width:32,height:32});p.scan();
    assert.equal(p.buttons().length,1);p.buttons()[0].click();await sleep(0);assert.deepEqual(p.copied,[]);
  },{html:'<main><div style="display:flex;flex-direction:column"><img width="32" height="32" src="https://scontent.cdninstagram.com/avatar.jpg"><section style="display:flex;flex-direction:row"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div></section></div></main>',url:'https://www.instagram.com/p/De1wbZ6l2Vy/',script:'content_instagram.js',scan:'__scanAndInjectInstagramCopyButtons',selector:'.image-saver-ig-copy-wrap'});
  for (const permalink of [false, true]) await test('audit92: image-only Instagram column resolves its own post ' + (permalink ? 'with a permalink' : 'on a standalone page'), async p => {
    assert.equal(p.buttons().length, 1);
    p.buttons()[0].click(); await sleep(0);
    assert.deepEqual(p.copied, ['https://oginstagram.com/p/De1wbZ6l2Vy/']);
  }, { html: '<main><div id="post" style="display:flex;flex-direction:column">' + (permalink ? '<a href="/p/De1wbZ6l2Vy/">Post</a>' : '') + '<img width="640" height="480" src="https://scontent.cdninstagram.com/post.jpg"><section style="display:flex;flex-direction:row"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div></section></div></main>', url: 'https://www.instagram.com/nasa/p/De1wbZ6l2Vy/', script: 'content_instagram.js', scan: '__scanAndInjectInstagramCopyButtons', selector: '.image-saver-ig-copy-wrap' });
  for (const site of [
    { name: 'Instagram', html: '<main><article id="post"><a href="/p/DefTURuSN2j/"><time>now</time></a><img src="https://scontent.cdninstagram.com/fixture.jpg"><aside id="poll"></aside><section id="actions" style="display:flex;flex-direction:row"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div></section></article></main>', url: 'https://www.instagram.com/p/DefTURuSN2j/', script: 'content_instagram.js', scan: '__scanAndInjectInstagramCopyButtons', selector: '.image-saver-ig-copy-wrap' },
    { name: 'YouTube Shorts', html: '<ytd-reel-video-renderer><a href="/shorts/SHORT_ID_01">post</a><aside id="poll"></aside><div id="actions"><button aria-label="Share"></button></div></ytd-reel-video-renderer>', url: 'https://www.youtube.com/shorts/SHORT_ID_01', script: 'content_youtube.js', scan: '__scanAndInjectYouTubeCopyButtons', selector: '.image-saver-yt-copy-wrap' },
    { name: 'YouTube Watch', html: '<ytd-watch-flexy video-id="WATCH_ID_01"><ytd-watch-metadata video-id="WATCH_ID_01"><aside id="poll"></aside><div id="top-level-buttons-computed"><yt-button-view-model><button aria-label="Share"></button></yt-button-view-model></div></ytd-watch-metadata></ytd-watch-flexy>', url: 'https://www.youtube.com/watch?v=WATCH_ID_01', script: 'content_youtube.js', scan: '__scanAndInjectYouTubeCopyButtons', selector: '.image-saver-yt-copy-wrap' }
  ]) {
    await test(site.name + ' shares the fullscreen binding guard and refreshes controls after exit', async p => {
      let fullscreen=p.d.body;Object.defineProperty(p.d,'fullscreenElement',{get:()=>fullscreen});
      const wrap=p.buttons()[0];assert(wrap.hasAttribute('data-medialatch-inline'));wrap.click();await sleep(0);assert.deepEqual(p.copied,[]);
      fullscreen=null;p.d.dispatchEvent(new p.w.Event('fullscreenchange',{bubbles:true}));await sleep(80);
      assert.equal(p.buttons().length,1);assert(p.w.MediaLatchCopyKit.isBoundControl(p.buttons()[0]));
    }, site);
    await test(site.name + ' distinguishes unconfirmed clipboard writes from success', async p => {
      p.w.MediaLatchCopyKit.copyText = async () => ({ copied: false, unconfirmed: true, method: 'execCommand_unconfirmed' });
      p.buttons()[0].click(); await sleep(0);
      assert.equal(p.buttons()[0].getAttribute('data-diagnostic-clipboard'), 'unconfirmed');
      assert(!p.buttons()[0].classList.contains('is-success'));
      assert(/confirm|подтверд/i.test(p.buttons()[0].title));
      assert.deepEqual(p.copied, []);
    }, site);
    if (site.name === 'Instagram') await test('Instagram ownerless native rail cannot fall back to its previous post', async p => {
      const copy = p.buttons()[0]; p.d.body.append(copy.parentElement);
      copy.click(); await sleep(0); assert.deepEqual(p.copied, []);
    }, site);
    if (site.name === 'Instagram') await test('Instagram recycled native rail resolves its new post at click time', async p => {
      const rail = p.buttons()[0].parentElement, copy = p.buttons()[0];
      const next = p.d.createElement('article');
      next.innerHTML = '<a href="/p/CurrentCard/"><time>now</time></a>';
      p.d.querySelector('main').append(next); next.append(rail);
      copy.click(); await sleep(0);
      assert.equal(p.copied.length, 1); assert(p.copied[0].includes('/p/CurrentCard/'));
    }, site);
    await test(site.name + ' removes misplaced/duplicate controls without changing native actions', async p => {
      assert.equal(p.buttons().length, 1);
      const valid = p.buttons()[0], rail = valid.parentElement, native = [...rail.children].filter(el => el !== valid);
      p.d.querySelector('#poll').append(valid.cloneNode(true)); rail.prepend(valid.cloneNode(true));
      p.scan(); assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0], valid);
      assert(native.every(el => el.parentElement === rail));
    }, site);
    await test(site.name + ' rejects a relocated control before observers run and recovers after anchor replacement', async p => {
      const old = p.buttons()[0], rail = old.parentElement;
      p.d.querySelector('#poll').append(old); old.click(); await sleep(0);
      assert.deepEqual(p.copied, []);
      p.scan(); assert.equal(p.buttons().length, 1); assert.equal(p.buttons()[0].parentElement, rail);
      rail.remove(); p.scan(); assert.equal(p.buttons().length, 0);
    }, site);
  }
  console.log(`${passed}/${passed} copy-binding tests passed`);
})().catch(error => { console.error(error); process.exitCode = 1; });
