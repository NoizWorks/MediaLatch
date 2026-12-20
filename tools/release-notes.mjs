import assert from 'node:assert/strict';
import fs from 'node:fs';
import {CHANGELOG} from '../ui/src/core/changelog.js';
import {checkChangelog} from '../ui/scripts/check-changelog.mjs';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const json = file => JSON.parse(read(file));
const [tag, mode] = process.argv.slice(2);
assert(/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(tag ?? '') &&
  (mode === undefined || mode === '--changelog') && process.argv.length <= 4,
  'Usage: node tools/release-notes.mjs vX.Y.Z [--changelog]');
const version = tag.slice(1);
const lock = json('ui/package-lock.json');
for (const [file, actual] of Object.entries({
  'manifest.json': json('manifest.json').version,
  'ui/package.json': json('ui/package.json').version,
  'ui/package-lock.json': lock.version,
  'ui/package-lock.json root package': lock.packages[''].version,
})) assert.equal(actual, version, `Wrong version in ${file}`);
checkChangelog(CHANGELOG, version);
const entry = CHANGELOG[0];
assert.equal(entry.localized, true, 'The release must include all seven localized notes');

const headings = {ru: ['Русский', 'Новое', 'Исправления', 'Примечание'], en: ['English', 'New', 'Fixes', 'Note']};
const section = (lang, markdown) => {
  const [language, ...labels] = headings[lang];
  const groups = ['new', 'fix', 'note'].flatMap((category, index) => {
    const lines = entry.notes[lang].filter((_, i) => entry.categories[i] === category);
    if (!lines.length) return [];
    return [(markdown ? '#### ' : '') + labels[index], '', ...lines.map(line => {
      const lead = line.indexOf(': ') + 1;
      return markdown ? `- **${line.slice(0, lead)}**${line.slice(lead)}` : '• ' + line;
    }), ''];
  });
  return (markdown ? ['### ' + language, '', ...groups] : groups).join('\n').trimEnd();
};
const markdown = [`## ${version}`, section('ru', true), section('en', true)].join('\n\n');
if (mode === '--changelog') console.log(markdown);
else {
  const block = read('CHANGELOG.md').split(/(?=^## )/m)[1]?.trimEnd();
  assert.equal(block === markdown, true, 'The newest CHANGELOG.md block differs from the release notes. Regenerate it with --changelog.');
  console.log(JSON.stringify({
    chrome_web_store: {en: section('en', false), ru: section('ru', false)},
    github: markdown + '\n\n[Chrome Web Store](https://chromewebstore.google.com/detail/medialatch/cimghidldpjhhhngdhigddjfpcofhbmh)',
  }, null, 2));
}
