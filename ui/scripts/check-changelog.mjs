import assert from 'node:assert/strict';
import { isNewer, versionParts } from '../src/core/updates.js';
import { readLocales } from './build-locales.mjs';

const hasLead = text => typeof text === 'string' && /^\s*[^:\s][^:]*: \S/.test(text);

export function checkChangelog(entries, version) {
  assert(Array.isArray(entries) && entries.length, 'Bundled changelog must contain release notes');
  assert.equal(entries[0].version, version, `Add English/Russian changelog notes for manifest.version ${version}`);
  const locales = entries.some(entry => entry.localized) ? readLocales() : null;
  for (const [index, entry] of entries.entries()) {
    assert(versionParts(entry.version), `Invalid changelog version: ${entry.version}`);
    if (index) assert(isNewer(entries[index - 1].version, entry.version), 'Changelog versions must be unique and newest first');
    for (const lang of ['en', 'ru']) {
      const notes = entry.notes?.[lang];
      assert(Array.isArray(notes) && notes.length && notes.every(note => typeof note === 'string' && note.trim()), `Missing ${lang} notes for ${entry.version}`);
    }
    if (!entry.localized) continue;
    const count = entry.notes.en.length;
    assert(entry.notes.ru.length === count && entry.categories?.length === count &&
      entry.categories.every(category => ['new', 'fix', 'note'].includes(category)), `Invalid categories for ${entry.version}`);
    for (const [lang, dictionary] of Object.entries(locales)) {
      const prefix = `updates.release.${entry.version}.`;
      assert.equal(Object.keys(dictionary).filter(key => key.startsWith(prefix)).length, count, `Wrong ${lang} note count for ${entry.version}`);
      for (let i = 0; i < count; i++) {
        const key = prefix + (i + 1);
        assert(hasLead(dictionary[key]), `Missing lead in ${lang} ${key}`);
        if (lang === 'en' || lang === 'ru') assert.equal(dictionary[key], entry.notes[lang][i], `Unsynced ${lang} ${key}`);
      }
    }
  }
}
