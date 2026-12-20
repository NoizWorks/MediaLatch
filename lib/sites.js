// The supported sites, one record each, in the order the statistics menu lists them (UA-05).
//   id       the persistent identity: a statistics bucket and a download-folder name. Never renamed or reordered without a counter migration.
//   domains  registrable domains (the host itself or a subdomain, never a suffix of an unrelated name) whose pages and media CDNs the folder lookup maps to this id;
//            a record without domains is a statistics id only (its folder is named after the page host).
//   booru    groups the statistics menu and optional folder-label replacement under "Booru"; identities and ledger stay individual.
// This is naming, not authority: which hosts a resolver may fetch from stays with its own explicit allowlist (worker/booru_resolvers.js, worker/site_resolvers.js).
// A classic script: importScripts in the worker, imported for its global by the UI bundle, require() in Node tests.
(function (root) {
  const SITES = Object.freeze([
    { id: 'x', domains: ['x.com', 'twitter.com', 'twimg.com'] }, // includes the media CDN, so a direct CDN tab is canonicalized to x
    { id: 'reddit', domains: ['reddit.com', 'redd.it'] },
    { id: 'pixiv', domains: ['pixiv.net', 'pximg.net'] },
    { id: 'redgifs', domains: ['redgifs.com'] },
    { id: 'pawchive' },
    { id: 'zerochan', domains: ['zerochan.net'] },
    { id: 'anime-pictures', domains: ['anime-pictures.net'] },
    { id: 'danbooru', domains: ['donmai.us'], booru: true },
    { id: 'rule34', domains: ['rule34.xxx'], booru: true },
    { id: 'safebooru', domains: ['safebooru.org'], booru: true },
    { id: 'gelbooru', domains: ['gelbooru.com'], booru: true },
    { id: 'realbooru', domains: ['realbooru.com'], booru: true },
    { id: 'xbooru', domains: ['xbooru.com'], booru: true },
    { id: 'hypnohub', domains: ['hypnohub.net'], booru: true },
    { id: 'tbib', domains: ['tbib.org'], booru: true },
    { id: 'curveybooru', domains: ['curveybooru.com'], booru: true },
    { id: 'inkbooru', domains: ['inkbooru.com'], booru: true },
    { id: 'mspabooru', domains: ['mspabooru.com'], booru: true },
    { id: 'scatbooru', booru: true }, // Retain historical counters; the former board now redirects off-site.
    { id: 'yakui', domains: ['yakui.ru'], booru: true },
    { id: 'e621', domains: ['e621.net', 'e926.net', 'e6ai.net'], booru: true },
    { id: 'yande.re', domains: ['yande.re'], booru: true },
    { id: 'konachan', domains: ['konachan.com', 'konachan.net'], booru: true },
    { id: 'e-shuushuu', domains: ['e-shuushuu.net'] },
    { id: 'sankaku', domains: ['sankakucomplex.com', 'sankaku.app'], booru: true },
    { id: 'tenor', domains: ['tenor.com'] },
    { id: 'giphy', domains: ['giphy.com'] },
    { id: 'wikimedia', domains: ['wikimedia.org', 'wikipedia.org'] },
    { id: 'vk', domains: ['vk.com', 'vk.ru', 'vkvideo.ru', 'vkuserphoto.ru', 'userapi.com'] },
    { id: 'instagram', domains: ['instagram.com'] },
    { id: 'tiktok', domains: ['tiktok.com'] },
    { id: 'pinterest', domains: ['pinterest.com', 'pinimg.com'] } // appended ids preserve all existing buckets
    // the page hosts and the VK photo/video CDNs observed on its pages (not the shared OK.ru CDNs)
  ].map(Object.freeze));
  // The services whose posting account MediaLatch can prove for the selected media, in the order of the Saving menu, with their brand names
  // (the same in both languages). Settings keys are <id>AuthorFolders; the account itself is validated by ImageSaverFeedback.safeAuthor.
  const AUTHOR_SERVICES = Object.freeze([['x', 'x.com'], ['reddit', 'Reddit'], ['pixiv', 'Pixiv'], ['vk', 'VK'], ['redgifs', 'RedGIFs'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']].map(Object.freeze));
  // Explicit toolbar authority for the shared DOM adapter; naming identities above are deliberately separate.
  const GENERIC_INLINE_DOMAINS = Object.freeze(['bsky.app','tumblr.com','e-hentai.org','exhentai.org','hitomi.la','nhentai.net','imhentai.xxx','pururin.to','tsumino.com','simply-hentai.com','luscious.net','hentai-foundry.com','donmai.us','aibooru.online','e621.net','e926.net','gelbooru.com','safebooru.org','rule34.xxx','realbooru.com','tbib.org','xbooru.com','hypnohub.net','yande.re','konachan.com','konachan.net','lolibooru.moe','sankakucomplex.com','sankaku.app','rule34.paheal.net','zerochan.net','anime-pictures.net','derpibooru.org','furaffinity.net','inkbunny.net','fanbox.cc','pawchive.pw','pawchive.st','kemono.su','kemono.cr','coomer.su','coomer.st','civitai.com','artstation.com','deviantart.com','newgrounds.com','rule34video.com','iwara.tv','erome.com','fapello.com','imgur.com','bunkr.si','bunkr.cr','bunkr.ph','cyberdrop.me','catbox.moe','4chan.org','4channel.org','2ch.hk','jpg5.su','pixl.li','imgbox.com','ibb.co']);
  const KNOWN = new Set(SITES.map(site => site.id));
  const category = value => {
    const site = value === 'pawchive.pw' ? 'pawchive' : value;
    return KNOWN.has(site) ? site : (site && site !== 'unknown-site' && site !== 'unattributed' ? 'other' : 'unattributed');
  };
  root.MediaLatchSites = Object.freeze({ SITES, AUTHOR_SERVICES, GENERIC_INLINE_DOMAINS, category });
  if (typeof module !== 'undefined' && module.exports) module.exports = root.MediaLatchSites;
})(typeof globalThis !== 'undefined' ? globalThis : self);
