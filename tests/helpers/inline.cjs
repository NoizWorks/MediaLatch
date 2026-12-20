const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const sites = ['x', 'pinterest', 'vk', 'reddit', 'pixiv', 'redgifs', 'generic'];

function files(site) {
  const selected = site === 'all' ? sites : site ? [site === 'eshuushuu' ? 'generic' : site] : [];
  for (const name of selected) if (!sites.includes(name)) throw Error('Unknown inline site: ' + name);
  return ['lib/inline_geometry.js', 'content/inline/dock.js', 'content/inline/core.js', 'content/inline/author.js',
    ...selected.map(name => `content/inline/sites/${name}.js`), 'content/inline/bootstrap.js'];
}

function siteFor(href) {
  const host = new URL(href).hostname;
  if (host === 'x.com' || host === 'twitter.com') return 'x';
  if (host === 'reddit.com' || host.endsWith('.reddit.com')) return 'reddit';
  if (host === 'www.redgifs.com') return 'redgifs';
  if (host === 'www.pixiv.net') return 'pixiv';
  if (host === 'pinterest.com' || host.endsWith('.pinterest.com')) return 'pinterest';
  if (['vk.ru', 'vk.com', 'vkvideo.ru'].includes(host)) return 'vk';
  if (['e-shuushuu.net', 'www.e-shuushuu.net'].includes(host) || require('../../lib/sites.js').GENERIC_INLINE_DOMAINS.some(domain => host === domain || host.endsWith('.' + domain))) return 'generic';
  return null;
}

exports.files = files;
exports.source = site => files(site).map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
exports.sourceFor = href => exports.source(siteFor(href));
exports.siteFor = siteFor;
