'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
require('../lib/feedback.js');
require('../lib/folder_path.js');
const FB = globalThis.ImageSaverFeedback;
const yt = 'https://www.youtube.com/watch?v=ABCDEFGHIJK';
const cases = [
  [yt + '&t=90s&list=PLtest&index=2&start=12&si=tracker&feature=share&pp=tracker&utm_source=feed#t=90s', 'https://yfxtube.com/watch?v=ABCDEFGHIJK&t=90s&list=PLtest&index=2&start=12#t=90s'],
  ['https://www.youtube.com/shorts/ABCDEFGHIJK?t=20&si=tracker', 'https://koutube.com/shorts/ABCDEFGHIJK?t=20'],
  ['https://x.com/artist/status/42?s=20&t=tracker&lang=ja&%75tm_source=feed&UTM_source=other', 'https://fixupx.com/artist/status/42?lang=ja'],
  ['https://www.tiktok.com/@artist/video/123?_t=track&t=track&is_from_webapp=1&sender_device=pc&web_id=1&isDirect=true&hq=true', 'https://tnktok.com/@artist/video/123?isDirect=true&hq=true'],
  ['https://www.instagram.com/p/Example/?igsh=track&img_index=2', 'https://oginstagram.com/p/Example/?img_index=2'],
  ['https://www.threads.net/@artist/post/Example?igshid=track&lang=en', 'https://fzthreads.com/@artist/post/Example?lang=en'],
  ['https://www.reddit.com/r/art/comments/abc/example/?rdt=1&share_id=track&context=3&utm_medium=app', 'https://vxreddit.com/r/art/comments/abc/example/?context=3'],
  ['https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=20&vd_source=track&spm_id_from=track', 'https://vxbilibili.com/video/BV1xx411c7mD?p=2&t=20'],
  ['https://b23.tv/Example?share_source=copy&t=20', 'https://vxb23.tv/Example?t=20'],
  ['https://clips.twitch.tv/Example?tt_content=share&filter=all#t=15s', 'https://fxtwitch.seria.moe/clip/Example?filter=all#t=15s'],
  ['https://www.twitch.tv/videos/123?t=1h&tt_content=share', 'https://www.twitch.tv/videos/123?t=1h'],
  ['https://www.tumblr.com/artist/123?utm_source=share&foo=bar', 'https://tpmblr.com/artist/123?foo=bar'],
  ['https://www.pixiv.net/artworks/123?utm_source=share&lang=ja#page2', 'https://phixiv.net/artworks/123?lang=ja#page2'],
  ['https://x.com/artist/status/42#utm_source=track&t=track&section=media', 'https://fixupx.com/artist/status/42#section=media']
];
for (const [source, expected] of cases) {
  assert.equal(FB.sharePostUrl(source), expected);
  const unclean = new URL(FB.sharePostUrl(source, { stripShareTracking: false }));
  assert.equal(unclean.search, new URL(source).search);
  assert.equal(unclean.hash, new URL(source).hash);
}
assert.equal(FB.sharePostUrl(yt + '&si=one&si=two&feature=related'), 'https://yfxtube.com/watch?v=ABCDEFGHIJK&feature=related');
assert.equal(FB.sharePostUrl(yt + '&feature=share&feature=related'), 'https://yfxtube.com/watch?v=ABCDEFGHIJK&feature=related');
assert.equal(FB.sharePostUrl(yt + '#chapter=a/b'), 'https://yfxtube.com/watch?v=ABCDEFGHIJK#chapter=a/b');
assert.equal(FB.safePostUrl(yt + '&t=90s&si=track#part'), yt, 'record identity remains canonical');
assert.equal(FB.safePostUrl('https://x.com/artist/status/42?t=track'), 'https://x.com/artist/status/42');
for (const bad of ['https://cdn.example/image.jpg?signature=exact', 'https://x.com.evil/artist/status/42', 'https://user:password@x.com/artist/status/42', 'https://x.com:444/artist/status/42', 'https://x.com/../artist/status/42', 'https://x.com/%2e%2e/artist/status/42', 'http://x.com/artist/status/42', yt + '&v=ZYXWVUTSRQP']) {
  assert.equal(FB.sharePostUrl(bad), '', 'refuse unsupported or ambiguous sharing address');
}
for (const host of FB.SHARE_HOSTS.xShareHost) {
  assert.equal(new URL(FB.sharePostUrl('https://x.com/artist/status/42', { xShareHost: host })).hostname, host);
}
for (const host of FB.SHARE_HOSTS.blueskyShareHost) {
  assert.equal(new URL(FB.sharePostUrl('https://bsky.app/profile/artist.test/post/3abc', { blueskyShareHost: host })).hostname, host);
}
assert.equal(FB.sharePostUrl('https://www.reddit.com/comments/abc/', { redditShareHost: 'd.vxreddit.com' }), 'https://vxreddit.com/comments/abc/');
assert.equal(FB.sharePostUrl('https://www.tiktok.com/@artist/video/123', { ttShareHost: 'hq.tnktok.com' }), 'https://hq.tnktok.com/@artist/video/123');
const generated = { URL, URLSearchParams };
vm.createContext(generated);
vm.runInContext(fs.readFileSync(require.resolve('../lib/share_links.js'), 'utf8'), generated);
for (const [source] of cases) {
  for (const stripShareTracking of [true, false]) {
    assert.equal(generated.MediaLatchShareLinks.sharePostUrl(source, { stripShareTracking }), FB.sharePostUrl(source, { stripShareTracking }));
  }
}

(async () => {
  const { createSettings, PROFILE_FIELDS } = await import('../ui/src/core/settings.js');
  const data = {}, writes = [];
  const chrome = { storage: { local: {
    get: async defaults => ({ ...defaults, ...structuredClone(data) }),
    set: async patch => { writes.push(patch); Object.assign(data, structuredClone(patch)); }
  } }, runtime: {} };
  const settings = createSettings({ chrome, FolderPath: globalThis.ImageSaverFolderPath, setTimeout: () => 0, clearTimeout() {} });
  await settings.load();
  assert.equal(settings.store.getState().stripShareTracking, true);
  assert(!PROFILE_FIELDS.includes('stripShareTracking'));
  settings.setField('stripShareTracking', false);
  assert.deepEqual(settings.store.getState().dirtySections, ['embed']);
  settings.discard();
  assert.equal(settings.store.getState().stripShareTracking, true);
  settings.setField('stripShareTracking', false);
  settings.setField('xShareHost', 'g.fixupx.com');
  assert(await settings.save());
  assert.equal(data.stripShareTracking, false);
  assert.equal(data.xShareHost, 'g.fixupx.com');
  await settings.load();
  assert.equal(settings.store.getState().stripShareTracking, false);
  assert(writes.every(patch => !Object.keys(patch).some(key => key.startsWith('savingProfile'))));
  settings.dispose();
  console.log('PASS share URLs: tracking on/off, semantic keys/fragments, identity isolation, exact modes, generated parity and settings save/discard/reload');
})().catch(error => { console.error(error); process.exitCode = 1; });
