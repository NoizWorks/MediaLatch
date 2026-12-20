import fs from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const catalogue = fileURLToPath(new URL('../../lib/i18n.js', import.meta.url));
const prefix = 'medialatch-locale:';

export function lazyLocales() {
  let strings;
  return {
    name: 'medialatch-lazy-locales',
    enforce: 'pre',
    buildStart() {
      this.addWatchFile(catalogue);
      const context = {};
      vm.runInNewContext(fs.readFileSync(catalogue, 'utf8'), context);
      strings = context.ImageSaverI18n.STRINGS;
    },
    transform(source, id) {
      if (!id.replaceAll('\\', '/').endsWith('/lib/i18n.js')) return;
      const start = source.indexOf('  const STRINGS = {');
      const end = source.indexOf('  const valid =', start);
      if (start < 0 || end < 0) this.error('Cannot split the MediaLatch locale catalogue');
      const loaders = Object.keys(strings).filter(lang => lang !== 'en').map(lang =>
        JSON.stringify(lang) + ':()=>import(' + JSON.stringify(prefix + lang) + ')'
      );
      const table = '  const STRINGS = {en:Object.freeze(' + JSON.stringify(strings.en) + ')};\n';
      const load = '  const loaders = {' + loaders.join(',') + '};\n' +
        '  async function loadLocale(lang) { if (!STRINGS[lang] && Object.hasOwn(loaders,lang)) STRINGS[lang] = (await loaders[lang]()).default; }\n';
      return source.slice(0, start) + table + load + source.slice(end)
        .replace('MENU_TITLE, STRINGS, valid', 'MENU_TITLE, STRINGS, loadLocale, valid');
    },
    resolveId(id) {
      if (id.startsWith(prefix)) return '\0' + id;
    },
    load(id) {
      if (!id.startsWith('\0' + prefix)) return;
      const lang = id.slice(prefix.length + 1);
      if (!Object.hasOwn(strings, lang)) this.error('Unknown MediaLatch locale ' + lang);
      return 'export default Object.freeze(' + JSON.stringify(strings[lang]) + ');';
    },
  };
}
