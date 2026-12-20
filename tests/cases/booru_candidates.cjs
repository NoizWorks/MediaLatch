// Original integration assertions, run by test_suite.js in their original order with the same fixtures.
exports.verifyBooruCandidates = async function ({assert, sandbox}) {
  // 31. Danbooru: /sample/ -> /original/
  const danbooruEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'DanbooruEngine');
  const danbooruCandidates = await danbooruEngine.resolve(
    new URL('https://cdn.donmai.us/sample/12/34/sample-1234567890abcdef1234567890abcdef.jpg'),
    'https://danbooru.donmai.us/posts/12345',
    null
  );
  assert(danbooruCandidates.some(c => c.includes('/original/') && !c.includes('sample')), 'Danbooru: /sample/ -> /original/');

  // 32. Konachan (Moebooru): /sample/ -> /image/
  const moebooruEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'MoebooruEngine');
  const konachanCandidates = await moebooruEngine.resolve(
    new URL('https://konachan.com/sample/abcdef123456/Konachan.com%20-%20123456%20sample%20tag1%20tag2.jpg'),
    'https://konachan.com/post/show/123456',
    null
  );
  assert(konachanCandidates.some(c => c.includes('/image/') && !c.includes('sample')), 'Konachan (Moebooru): /sample/ -> /image/');

  // 33. Safebooru (Gelbooru engine): /samples/sample_ -> /images/
  const safebooruEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'GelbooruEngine');
  const safebooruCandidates = await safebooruEngine.resolve(
    new URL('https://safebooru.org/samples/ab/cd/sample_abcdef123456.jpg?12345'),
    'https://safebooru.org/index.php?page=post&s=view&id=123',
    null
  );
  assert(safebooruCandidates.some(c => c.includes('/images/') && !c.includes('sample_')), 'Safebooru: /samples/sample_ -> /images/');

  // 34. e621: /data/sample/ -> /data/
  const e621Engine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'E621Engine');
  const e621Cand = await e621Engine.resolve(new URL('https://static1.e621.net/data/sample/ab/cd/abcdef1234567890abcdef1234567890.jpg'));
  assert(e621Cand.some(c => c.includes('/data/ab/cd/')), 'e621: /data/sample/ -> /data/');

  // 35. Philomena: medium.jpg -> /img/view/...
  const philomenaEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'PhilomenaEngine');
  const philCand = await philomenaEngine.resolve(new URL('https://derpicdn.net/img/2024/5/1/1234567/medium.jpg'));
  assert(philCand.some(c => c.includes('/img/view/2024/5/1/1234567')), 'Philomena: medium.jpg -> /img/view/...');

  // 36. Piwigo: удаление суффикса масштабирования -la
  const piwigoEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'PiwigoEngine');
  const piwigoCand = await piwigoEngine.resolve(new URL('https://gallery.example.com/_data/i/upload/2024/05/01/20240501123456-la.jpg'));
  assert(piwigoCand[0] === 'https://gallery.example.com/upload/2024/05/01/20240501123456.jpg', 'Piwigo: удаление суффикса масштабирования -la');

  // 37. Shimmie: Paheal thumbnails -> _images
  const shimmieEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'ShimmieEngine');
  const shimmieCand = await shimmieEngine.resolve(new URL('https://r34t.paheal.net/_thumbs/12345/abcdef.jpg'));
  assert(shimmieCand.some(c => c.includes('/_images/')), 'Shimmie: _thumbs -> _images');

  // 38. Szurubooru: thumbnail -> content
  const szurubooruEngine = sandbox.BOORU_ENGINE_RESOLVERS.find(r => r.name === 'SzurubooruEngine');
  const szuruCand = await szurubooruEngine.resolve(new URL('https://equibooru.org/generated/thumbnail/abcdef123456'));
  assert(szuruCand.some(c => c.includes('/content/')), 'Szurubooru: generated/thumbnail -> content');
};
