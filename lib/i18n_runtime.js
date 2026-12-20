// i18n.js - the extension's shared interface text (UI-LOCALIZATION-01).
// One catalogue shared by the extension pages (bundled through ui/src/core/i18n.js), the service worker (importScripts:
// notifications) and the content scripts that draw inline buttons (manifest). No Chrome API is required to translate; the
// language helpers only read what they are given.
//
// A supported saved preference wins, followed by the browser language and then English. Reads never rewrite storage. Texts are plain
// strings: callers render them as text, never as HTML. Placeholders are {name}; the substituted values are inserted as given.
// Record texts (states, failure explanations, sizes) live with the record schema in lib/feedback.js (summarize(record, lang)).
(function (root) {
  if (root.ImageSaverI18n) return;
  const PREF_KEY = 'uiLanguage';
  const LOCALES = Object.freeze({ en: 'en-US', ru: 'ru-RU', ja: 'ja-JP', 'zh-CN': 'zh-CN', ko: 'ko-KR', es: 'es-ES', 'pt-BR': 'pt-BR' });
  const LANGS = Object.freeze(Object.keys(LOCALES));
  // The fixed native context-menu title (CORE-MEDIA-MENU-01).
  const MENU_TITLE = 'MediaLatch: Save media';

  const STRINGS = {}; // Replaced by build-locales.mjs.

  const valid = (value) => typeof value === 'string' && Object.hasOwn(LOCALES, value);

  function normalize(value) {
    if (valid(value)) return value;
    if (value === 'zh' || value === 'zh_CN') return 'zh-CN';
    if (value === 'pt' || value === 'pt_BR') return 'pt-BR';
    return null;
  }

  /** Match supported browser locales, keeping Traditional Chinese outside the Simplified Chinese catalogue. */
  function browserDefault(uiLanguage) {
    const tag = String(uiLanguage || '').toLowerCase().replaceAll('_', '-');
    if (/^zh(?:-hans(?:-(?:cn|sg))?|-(?:cn|sg))?$/.test(tag)) return 'zh-CN';
    const base = tag.split('-')[0];
    if (base === 'pt') return 'pt-BR';
    return valid(base) ? base : 'en';
  }

  /** A valid saved preference wins; anything else (missing, invalid, unreadable) falls back to the browser language. */
  function resolve(stored, uiLanguage) {
    return normalize(stored) ?? browserDefault(uiLanguage);
  }

  /** The browser UI language as Chrome reports it (extension pages, worker, content scripts), else navigator.language. */
  function uiLanguage(chromeApi, nav) {
    try {
      if (chromeApi && chromeApi.i18n && typeof chromeApi.i18n.getUILanguage === 'function') return String(chromeApi.i18n.getUILanguage() || '');
    } catch (_) { /* fall back to the navigator */ }
    try { return String((nav && nav.language) || ''); } catch (_) { return ''; }
  }

  /** BCP 47 tag for dates and numbers of a language. */
  function locale(lang) {
    return LOCALES[normalize(lang) ?? 'en'];
  }

  /** Text of a key in a language: a missing key falls back to English, then to the key itself. {name} placeholders are substituted. */
  function t(lang, key, vars) {
    const table = STRINGS[normalize(lang) ?? 'en'] || STRINGS.en;
    let text = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : (Object.prototype.hasOwnProperty.call(STRINGS.en, key) ? STRINGS.en[key] : String(key));
    if (vars && typeof vars === 'object') {
      text = text.replace(/\{([A-Za-z0-9_]+)\}/g, (all, name) => (Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : all));
    }
    return text;
  }

  const pluralRules = new Map();
  /** Select a catalogue family by the raw count; display variables may format that count separately. */
  function plural(lang, key, n, vars) {
    const language = normalize(lang) ?? 'en';
    let rules = pluralRules.get(language);
    if (!rules) {
      rules = new Intl.PluralRules(locale(language));
      pluralRules.set(language, rules);
    }
    const variant = key + '.' + rules.select(n);
    return t(language, Object.hasOwn(STRINGS[language] || STRINGS.en, variant) ? variant : key + '.other', { n, ...vars });
  }

  /** A stored message: '' (none), a key, or { key, vars }. Controllers keep messages in this form so a language change re-renders them. */
  function message(lang, msg) {
    if (!msg) return '';
    if (typeof msg === 'string') return t(lang, msg);
    return typeof msg.key === 'string' ? t(lang, msg.key, msg.vars) : '';
  }

  /**
   * Reads the saved preference from a storage area ({ get }) and resolves the language. Never writes. A failed read reports
   * `error: true` and uses the browser language; an invalid value is reported as `stored: null`.
   */
  async function read(area, uiLang) {
    try {
      const data = await area.get({ [PREF_KEY]: null });
      const stored = normalize(data?.[PREF_KEY]);
      return { lang: stored ?? browserDefault(uiLang), stored, error: false };
    } catch (_) {
      return { lang: browserDefault(uiLang), stored: null, error: true };
    }
  }

  /**
   * Follows the language for a script that has no page controller (content scripts): calls `onChange(lang)` with the browser
   * default at once, then with the saved preference, then on every change of it in chrome.storage.local. `label()` updates
   * existing text/attributes too, including closed-shadow controls; a null key clears that binding for a hidden/compact action.
   */
  function follow(chromeApi, nav, onChange) {
    const ui = uiLanguage(chromeApi, nav);
    let lang = browserDefault(ui);
    let touched = false;
    // Weak references keep removed feed cards out of the language subscriber's lifetime.
    const elements = new Set();
    const labels = new WeakMap();
    const cleanup = new FinalizationRegistry((ref) => elements.delete(ref));
    const render = (element, field, binding) => {
      const value = t(lang, binding.key, binding.vars);
      if (field === 'textContent') element.textContent = value;
      else element.setAttribute(field, value);
    };
    const set = (next) => {
      if (next === lang) return;
      lang = next;
      try { onChange(lang); } catch (_) { /* a label refresh is best effort */ }
      for (const ref of elements) {
        const element = ref.deref();
        if (!element) { elements.delete(ref); continue; }
        for (const [field, binding] of labels.get(element)) render(element, field, binding);
      }
    };
    function label(element, field, key, vars, fallback = '') {
      let bindings = labels.get(element);
      if (!bindings && key) {
        bindings = new Map();
        labels.set(element, bindings);
        const ref = new WeakRef(element);
        elements.add(ref);
        cleanup.register(element, ref);
      }
      if (key) {
        const binding = { key, vars };
        bindings.set(field, binding);
        render(element, field, binding);
      } else {
        if (bindings) bindings.delete(field);
        if (field === 'textContent') element.textContent = fallback;
        else if (fallback === null) element.removeAttribute(field);
        else element.setAttribute(field, fallback);
      }
    }
    try { onChange(lang); } catch (_) { /* best effort */ }
    try {
      const onChanged = chromeApi && chromeApi.storage && chromeApi.storage.onChanged;
      if (onChanged && typeof onChanged.addListener === 'function') {
        onChanged.addListener((changes, area) => {
          if (area !== 'local' || !changes || !changes[PREF_KEY]) return;
          touched = true;
          set(resolve(changes[PREF_KEY].newValue, ui));
        });
      }
      const local = chromeApi && chromeApi.storage && chromeApi.storage.local;
      if (local && typeof local.get === 'function') {
        read(local, ui).then((r) => { if (!touched) set(r.lang); }, () => {});
      }
    } catch (_) { /* storage unavailable: the browser language stays */ }
    return { current: () => lang, label };
  }

  root.ImageSaverI18n = Object.freeze({ PREF_KEY, LANGS, MENU_TITLE, STRINGS, valid, normalize, browserDefault, resolve, uiLanguage, locale, t, plural, message, read, follow });
})(typeof globalThis !== 'undefined' ? globalThis : self);
