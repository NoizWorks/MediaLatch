'use strict';
// REFACTOR-UNIVERSAL-01 / UA-01: provider routing is decided by the parsed host at a domain-label boundary, never by a domain word anywhere in a URL.
// The real resolver table, candidate scoring and plan construction of lib/ run in the worker context; metadata fetches are a local stub (no network).
// Negative lookalike/query inputs must neither match a provider nor reach its metadata/candidate construction; legitimate hosts (CDN, page, country domains) still do.
const assert = require('node:assert/strict'), vm = require('node:vm');
const { createTestEnv } = require('./test_context_target_avatar');

let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.error('  ✗ ' + name); console.error(e.stack || e.message || e); } }

(async () => {
  const env = createTestEnv(), s = env.bgSandbox;
  const table = vm.runInContext('KNOWN_SITE_RESOLVERS', env.bgContext), engine = (name) => table.find((e) => e.name === name);
  const routes = (name, src, page, link) => engine(name).match(new URL(src), page, link);

  await test('ML-02: pipeline console omits plan, signed address, absolute path and raw error', async () => {
    const {bgSandbox:s} = createTestEnv(), entries=[];
    for(const level of ['log','warn','error']) s.console[level]=(...args)=>entries.push(args);
    const signature='private-signed-query', diskPath='C:\\private-folder\\secret.png';
    const media='https://media.example.org/private-part.png?sig='+signature;
    const plan=url=>s.adaptCandidateToGroup({url,source:'initial_src',tier:'original',metadata:{contentType:'image/png'}});
    s.buildFinalFilename=()=>diskPath;
    s.managedDownload=async options=>{assert.equal(options.filename,diskPath);throw Error(diskPath+' '+media);};
    assert.equal((await s.executeMediaPlan({secret:media})).error,'INVALID_PLAN');
    assert.equal((await s.executeMediaPlan(plan('https://different-user@media.example.org/private-part.html?sig='+signature))).error,'HTML_PAGE');
    await assert.rejects(s.executeMediaPlan(plan(media),{},media,{disallowFallback:true}),/private-folder/);
    const logs=JSON.stringify(entries);
    for(const forbidden of [signature,'private-folder','private-part','different-user']) assert(!logs.includes(forbidden));
    assert(logs.includes('HTML_PAGE') && logs.includes('media.example.org') && logs.includes('PRIMARY_DOWNLOAD_FAILED'));
  });
  await test('ML-13: the terminal cleanup removes a persisted native marker in a cold worker', async () => {
    const {mockChrome,bgContext}=createTestEnv(), key='native_resume_57';
    const markers = new Map([[key,1],['native_resume_58',1]]);
    mockChrome.storage.session.remove=async id=>markers.delete(id);
    await vm.runInContext('releaseNativeResume(57)',bgContext);
    assert.equal(markers.has(key),false);
    assert.equal(markers.get('native_resume_58'),1);
  });

  await test('audit119: Realbooru plain Original link resolves without accepting a foreign host or mismatched file', async () => {
    const E = vm.runInContext('BOORU_ENGINE_RESOLVERS', env.bgContext).find(e => e.name === 'GelbooruEngine');
    const page = 'https://realbooru.com/index.php?page=post&s=view&id=1014019';
    const hash = '0123456789abcdef0123456789abcdef', original = 'https://realbooru.com/images/ab/cd/' + hash + '.jpg';
    const previous = s.fetchResolverMetadata;
    try {
      for (const label of ['Original', 'Original image', 'View larger']) {
        s.fetchResolverMetadata = async () => `<a href="${original}">${label}</a>`;
        const out = await E.resolve(new URL(page), page, page);
        assert(out.some(c => c.url === original), label + ' identifies the declared original');
      }
      for (const [url, label] of [[original, 'Sample'], [original.replace('realbooru.com', 'realbooru.com.example.org'), 'Original'], [original.replace(hash, 'abcdef0123456789abcdef0123456789'), 'Original']]) {
        s.fetchResolverMetadata = async () => `<a href="${url}">${label}</a>`;
        const clicked = new URL('https://realbooru.com/thumbnails/ab/cd/thumbnail_' + hash + '.jpg?1014019');
        const out = await E.resolve(clicked, page, page);
        assert(!out.some(c => c.url === url && c.score === 90), 'unproven link is not promoted: ' + label + ' ' + url);
      }
    } finally { s.fetchResolverMetadata = previous; }
  });

  console.log('\n--- UA-01: matchers of the resolver table ---');
  await test('Pixiv: the CDN and the site match; a foreign suffix, a prefix word, and the domain in a path/query of the page or link do not', () => {
    const E = 'PixivEngine';
    assert.equal(routes(E, 'https://i.pximg.net/img-master/img/2026/10/12/00/00/00/123_p0_master1200.jpg', 'https://www.pixiv.net/artworks/123', undefined), true);
    assert.equal(routes(E, 'https://example.org/a.jpg', 'https://www.pixiv.net/artworks/123', undefined), true, 'a page on pixiv.net');
    assert.equal(routes(E, 'https://example.org/a.jpg', 'https://example.org/', 'https://www.pixiv.net/artworks/123'), true, 'a link to a Pixiv artwork');
    for (const [src, page, link] of [
      ['https://pximg.net.example.org/123_p0.jpg', 'https://example.org/', undefined],
      ['https://notpximg.net/123_p0.jpg', 'https://example.org/', undefined],
      ['https://example.org/a.jpg', 'https://example.org/?next=pixiv.net', undefined],
      ['https://example.org/a.jpg', 'https://pixiv.net.example.org/artworks/123', undefined],
      ['https://example.org/a.jpg', 'https://example.org/', 'https://example.org/go?to=pixiv.net'],
      ['https://example.org/a.jpg', 'https://example.org/', 'https://example.org/pximg.net/x.jpg']
    ]) assert.equal(routes(E, src, page, link), false, [src, page, link].join(' | '));
  });
  await test('Wikimedia: the project hosts match at a label boundary; "notwikimedia.org" does not', () => {
    const E = 'WikimediaEngine', thumb = 'a/thumb/b/c/200px-c';
    for (const h of ['upload.wikimedia.org', 'commons.wikimedia.org', 'en.wikipedia.org', 'wikipedia.org', 'fr.wiktionary.org']) assert.equal(routes(E, `https://${h}/${thumb}`), true, h);
    for (const h of ['notwikimedia.org', 'fakewikipedia.org', 'wikimedia.org.example.net', 'example.org']) assert.equal(routes(E, `https://${h}/${thumb}`), false, h);
  });
  await test('Google Images: country domains are explicit; a lookalike page or image host is not Google', () => {
    const E = 'GoogleImagesEngine', thumb = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ABC';
    for (const page of ['https://www.google.com/search?tbm=isch', 'https://www.google.co.uk/search?udm=2', 'https://www.google.com.br/search?tbm=isch', 'https://google.de/search?tbm=isch']) assert.equal(routes(E, thumb, page), true, page);
    for (const page of ['https://google.evil.example/search?tbm=isch', 'https://notgoogle.com/search?tbm=isch', 'https://example.org/?q=google.com&tbm=isch']) assert.equal(routes(E, thumb, page), false, page);
    assert.equal(routes(E, 'https://notgstatic.com/images?q=tbn:ABC', 'https://www.google.com/search?tbm=isch'), false, 'a lookalike thumbnail host');
    assert.equal(routes(E, 'https://www.google.fr/imgres?imgurl=https%3A%2F%2Fa.example%2Fx.jpg'), true);
    assert.equal(routes(E, 'https://google.evil.example/imgres?imgurl=https%3A%2F%2Fa.example%2Fx.jpg'), false);
  });
  await test('Yandex Images: yandex.* country domains and ya.ru match; a domain word in a host, path or query does not', () => {
    const E = 'YandexImagesEngine';
    for (const [src, page] of [['https://avatars.mds.yandex.net/get-images/1/x/orig', 'https://yandex.ru/images/search'], ['https://example.org/a.jpg', 'https://yandex.com.tr/gorsel/search'], ['https://example.org/a.jpg', 'https://ya.ru/'], ['https://example.org/a.jpg', 'https://yandex.by/images/']]) assert.equal(routes(E, src, page), true, page);
    for (const [src, page] of [['https://example.org/a.jpg', 'https://notyandex.ru/'], ['https://example.org/a.jpg', 'https://yandex.evil.example/images'], ['https://example.org/a.jpg', 'https://example.org/?q=yandex.ru'], ['https://example.org/a.jpg', 'https://notya.ru/']]) assert.equal(routes(E, src, page), false, page);
  });
  await test('Anime-Pictures: the CDN and site match; a lookalike host or a page alone does not', () => {
    const E = 'AnimePicturesEngine', img = 'https://oimages.anime-pictures.net/4a6/x.jpg';
    assert.equal(routes(E, img, 'https://example.org/'), true); assert.equal(routes(E, 'https://example.org/a.jpg', 'https://example.org/', 'https://anime-pictures.net/posts/1'), true);
    assert.equal(routes(E, 'https://anime-pictures.net.example.org/x.jpg', 'https://example.org/'), false); assert.equal(routes(E, 'https://example.org/a.jpg', 'https://anime-pictures.net/posts/1'), false, 'the page alone never activates it');
    assert.equal(routes(E, 'https://example.org/a.jpg', 'https://example.org/', 'https://anime-pictures.net.example.org/posts/1'), false);
  });

  console.log('\n--- UA-01: downstream candidate construction ---');
  const plan = async (srcUrl, pageUrl, linkUrl, fetched) => {
    s.TextDecoder = TextDecoder; s.console.info = () => {};
    s.fetch = async (url, o = {}) => {
      fetched.push(String(url));
      if (/\/ajax\/illust\/\d+\/pages$/.test(url)) return new Response(JSON.stringify({ error: false, body: [{ urls: { original: 'https://i.pximg.net/img-original/audit/123_p0.png?signature=audit-only' } }] }), { headers: { 'content-type': 'application/json' } });
      return new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
    };
    return s.resolveOriginalMediaPlan({ srcUrl, pageUrl, linkUrl, allowPostMedia: false });
  };
  // the production loop of resolveOriginalMediaPlan over the real table: every engine that matches builds its candidates
  const built = async (srcUrl, pageUrl, linkUrl, fetched) => {
    s.TextDecoder = TextDecoder; s.console.info = () => {};
    s.fetch = async (url) => {
      fetched.push(String(url));
      if (/\/ajax\/illust\/\d+\/pages$/.test(url)) return new Response(JSON.stringify({ error: false, body: [{ urls: { original: 'https://i.pximg.net/img-original/audit/123_p0.png?signature=audit-only' } }] }), { headers: { 'content-type': 'application/json' } });
      return new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
    };
    const urlObj = new URL(srcUrl), out = [];
    for (const site of table) if (site.match(urlObj, pageUrl, linkUrl)) out.push(site.name, ...(await site.resolve(urlObj, pageUrl, linkUrl)).map((c) => (typeof c === 'string' ? c : c.url)));
    return out;
  };
  await test('Yandex: absent page/link context never invents the fallback host or promotes a query image', async () => {
    for (const value of [undefined, null, '']) {
      const src = 'https://example.org/selected.jpg?img_url=https%3A%2F%2Fother.example%2Fother.jpg';
      assert.equal(routes('YandexImagesEngine', src, value, value), false, 'no Yandex ownership for absent context');
      const fetched = [], result = await built(src, value, value, fetched);
      assert(!result.includes('YandexImagesEngine') && !result.includes('https://other.example/other.jpg'), 'no unrelated decoded candidate');
      assert.equal(fetched.length, 0, 'no provider metadata request');
    }
    assert.equal(routes('YandexImagesEngine', 'https://example.org/a.jpg', 'https://example.org/', '//yandex.ru/images/search'), true, 'a network-relative Yandex link remains supported');
    assert.equal(s.urlHostOf('../images/search', 'https://yandex.ru/images/'), 'yandex.ru', 'a path-relative address still uses its supplied base');
  });
  await test('Pixiv lookalikes make no Pixiv metadata request and build no Pixiv candidate; the real CDN still does', async () => {
    for (const [src, page] of [['https://pximg.net.example.org/123_p0.jpg', 'https://example.org/'], ['https://example.org/123_p0_master1200.jpg', 'https://example.org/?from=pixiv.net/artworks/123']]) {
      const fetched = [], out = await built(src, page, '', fetched);
      assert(!out.includes('PixivEngine') && !fetched.some((u) => /pixiv\.net\/ajax/.test(u)), `no routing and no metadata request for ${src} (${out} ${fetched})`);
      assert(!JSON.stringify(out).includes('img-original/audit'), 'no Pixiv-promoted candidate');
    }
    const fetched = [], real = await built('https://i.pximg.net/c/250x250_80_a2/img-master/img/2026/10/12/00/00/00/123_p0_square1200.jpg', 'https://www.pixiv.net/artworks/123', 'https://www.pixiv.net/artworks/123', fetched);
    assert(fetched.some((u) => /pixiv\.net\/ajax\/illust\/123\/pages$/.test(u)), 'the real CDN asks the artwork metadata');
    assert(real.some((u) => /img-original\/audit\/123_p0\.png/.test(u)), 'and builds its declared original');
    // a lookalike page cannot lend its artwork id to a Pixiv-CDN-looking name either
    const lookalikeLink = [], viaLink = await built('https://i.pximg.net/img-master/img/2026/10/12/00/00/00/beef_master1200.jpg', 'https://example.org/', 'https://example.org/artworks/999?x=pixiv.net', lookalikeLink);
    assert(!lookalikeLink.some((u) => /ajax\/illust\/999/.test(u)), 'an artwork id in an unrelated link is not Pixiv ownership');
  });
  await test('a lookalike Wikimedia host is not rewritten to upload.wikimedia.org; the real thumbnail is', async () => {
    const fake = await built('https://notwikimedia.org/a/thumb/b/c/200px-c', 'https://example.org/', '', []);
    assert(!fake.includes('WikimediaEngine') && !JSON.stringify(fake).includes('upload.wikimedia.org'), 'no rewritten candidate for the lookalike: ' + fake);
    const real = await built('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/F.jpg/200px-F.jpg', 'https://commons.wikimedia.org/wiki/File:F.jpg', '', []);
    assert(real.includes('https://upload.wikimedia.org/wikipedia/commons/a/ab/F.jpg'), 'the real thumbnail resolves to its original: ' + real);
  });
  await test('transport and thumbnail rules read the parsed host: pximg.net / gstatic.com / redd.it words elsewhere in a URL change nothing', () => {
    assert.equal(s.inferTransportForUrl('https://i.pximg.net/img-original/a/1_p0.png'), 'pixiv');
    for (const u of ['https://pximg.net.example.org/a.png', 'https://example.org/a.png?src=pximg.net', 'https://example.org/pximg.net/a.png']) assert.equal(s.inferTransportForUrl(u), 'direct', u);
    assert.equal(s.isThumbnailUrl('https://encrypted-tbn0.gstatic.com/images?q=tbn:ABC'), true);
    assert.equal(s.isThumbnailUrl('https://gstatic.com.example.org/images?q=tbn:ABC'), false);
    assert.equal(s.isThumbnailUrl('https://i.pximg.net/img-master/img/2026/10/12/00/00/00/1_p0_master1200.jpg'), true);
    assert.equal(s.isThumbnailUrl('https://pximg.net.example.org/img-master/1_p0_master1200.jpg'), false);
    assert.equal(s.isThumbnailUrl('https://preview.redd.it/abc.jpg?width=640'), true);
    assert.equal(s.isThumbnailUrl('https://notpreview.redd.it.example.org/abc.jpg'), false);
    assert.equal(s.isThumbnailUrl('https://www.zerochan.net.example.org/240/15/27/4728645.avif'), false); assert.equal(s.isThumbnailUrl('https://s3.zerochan.net/240/15/27/4728645.avif'), true);
  });
  await test('the search-engine host predicates the folder rule uses are the ones the resolvers use', () => {
    assert.equal(s.isGoogleHost('www.google.co.uk'), true); assert.equal(s.isGoogleHost('google.evil.example'), false);
    assert.equal(s.isYandexHost('yandex.com.tr'), true); assert.equal(s.isYandexHost('ya.ru'), true); assert.equal(s.isYandexHost('notya.ru'), false);
    assert.equal(s.getKnownFolderSite('www.google.com.au'), 'google'); assert.equal(s.getKnownFolderSite('images.yandex.ru'), 'yandex'); assert.equal(s.getKnownFolderSite('notyandex.ru'), '');
  });

  console.log('\n--- PROJECT-AUDIT-20261019: generic selection ---');
  const imageStub = (known, fetched, answers = {}) => {
    s.TextDecoder = TextDecoder; s.console.info = () => {};
    s.fetch = async (url, o = {}) => {
      fetched.push(String(url));
      if (answers[url]) return new Response(JSON.stringify(answers[url]), { headers: { 'content-type': 'application/json' } });
      const ok = known.includes(String(url));
      return new Response(o.method === 'HEAD' ? null : 'x', { status: ok ? 200 : 404, headers: { 'content-type': ok ? 'image/jpeg' : 'text/html', 'content-length': '50000' } });
    };
  };
  await test('Reddit cf.preview keeps the selected asset and chooses its verified original', async () => {
    const src = 'https://cf.preview.redd.it/the-round-mountain-v0-2mmu5kr5m02i1.jpeg?width=640&format=pjpg&s=fixture';
    const original = 'https://i.redd.it/2mmu5kr5m02i1.jpeg';
    const page = 'https://www.reddit.com/r/EarthPorn/comments/1xxwjcn/the_round_mountain/';
    const fetched = [];
    imageStub([src, original], fetched);
    const result = await s.resolveOriginalMediaPlan({ srcUrl: src, pageUrl: page });
    assert.equal(result.primaryUrl, original, 'a working small preview must not hide the verified original');
    assert(fetched.includes(original), 'the selected asset original is actually checked');
    const candidates = s.resolveRedditUrl(new URL(src), page);
    assert(candidates.length > 0 && candidates.every(url => new URL(url).hostname === 'i.redd.it'), 'only Reddit originals are generated');
    assert(candidates.every(url => /(?:^\/|-)2mmu5kr5m02i1\./.test(new URL(url).pathname)), 'clean and legacy names keep the same asset ID');
    for (const url of [
      'https://cf.preview.redd.it.example.org/the-round-mountain-v0-2mmu5kr5m02i1.jpeg',
      'https://notcf.preview.redd.it/the-round-mountain-v0-2mmu5kr5m02i1.jpeg',
      'https://cf.preview.redd.it@evil.example/the-round-mountain-v0-2mmu5kr5m02i1.jpeg'
    ]) assert.equal(s.resolveRedditUrl(new URL(url), page).length, 0, 'an unrelated host is not rewritten: ' + url);
  });
  await test('an inactive art-directed <picture> source never replaces the selected image: only the srcset that lists the selected address contributes', async () => {
    const base = 'https://img.example/', mobile = base + 'mobile-portrait.jpg', d800 = base + 'desktop-landscape-800.jpg', d1200 = base + 'desktop-landscape-1200.jpg', d2400 = base + 'desktop-landscape-2400.jpg';
    // the page's picture: a mobile-only source first, then the desktop source, then the img fallback; the browser selected a desktop width
    const srcsetList = [`${mobile} 480w`, `${d800} 800w, ${d1200} 1200w, ${d2400} 2400w`];
    for (const selected of [d800, d1200, d2400]) {
      const fetched = []; imageStub([mobile, d800, d1200, d2400], fetched);
      const result = await s.resolveOriginalMediaPlan({ srcUrl: selected, pageUrl: base + 'page', domMeta: { baseUrl: base, srcsetList } });
      assert.equal(result.primaryUrl, d2400, `selected ${selected.split('/').pop()}: the active source's largest, never the mobile crop`);
      assert(!fetched.includes(mobile), 'the inactive source is not even probed');
    }
    // the mobile layout selected the mobile source: that one is the active srcset now
    const fetched = []; imageStub([mobile, d800, d1200, d2400], fetched);
    assert.equal((await s.resolveOriginalMediaPlan({ srcUrl: mobile, pageUrl: base + 'page', domMeta: { baseUrl: base, srcsetList } })).primaryUrl, mobile);
    assert(!fetched.includes(d2400), 'and the desktop source is inactive');
  });
  await test('the generic MD5 lookup admits an answer only when it names the selected file by its hash, and stops after that answer', async () => {
    const md5 = '0123456789abcdef0123456789abcdef', origin = 'https://boards.example', src = `${origin}/f/${md5}.jpg`, original = `${origin}/o/${md5}.png`, other = `${origin}/o/unrelated.jpg`;
    const endpoints = [`${origin}/post.json?tags=md5:${md5}`, `${origin}/posts.json?tags=md5:${md5}`, `${origin}/index.php?page=dapi&s=post&q=index&json=1&tags=md5:${md5}`];
    // a contradictory answer first (another post's hash), then the matching one, then an endpoint that must not be asked
    let fetched = []; imageStub([src, original, other], fetched, { [endpoints[0]]: [{ md5: 'f'.repeat(32), file_url: other }], [endpoints[1]]: [{ md5: md5.toUpperCase(), file_url: original }], [endpoints[2]]: [{ md5: md5, file_url: other }] });
    let result = await s.resolveOriginalMediaPlan({ srcUrl: src, pageUrl: `${origin}/post/1` });
    assert.equal(result.primaryUrl, original, 'the answer that names this file is the original');
    assert(!fetched.includes(other), 'the contradictory answer was never probed'); assert(!fetched.includes(endpoints[2]), 'no third endpoint after a bound answer'); assert(fetched.includes(endpoints[0]) && fetched.includes(endpoints[1]));
    // no answer names the file: nothing from the lookup is admitted, the selected address stands
    fetched = []; imageStub([src, other], fetched, { [endpoints[0]]: [{ md5: 'e'.repeat(32), file_url: other }], [endpoints[1]]: { posts: [{ file_url: other }] }, [endpoints[2]]: [{ file: { md5: 'd'.repeat(32), url: other } }] });
    result = await s.resolveOriginalMediaPlan({ srcUrl: src, pageUrl: `${origin}/post/1` });
    assert.notEqual(result.primaryUrl, other, 'a post without the selected hash never becomes the original'); assert(!fetched.includes(other));
    // an answer in the e621 shape (file.md5) positively matches too
    fetched = []; imageStub([src, original], fetched, { [endpoints[0]]: { posts: [{ file: { md5, url: original } }] } });
    assert.equal((await s.resolveOriginalMediaPlan({ srcUrl: src, pageUrl: `${origin}/post/1` })).primaryUrl, original);
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
