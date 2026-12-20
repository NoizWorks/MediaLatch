// folder_path.js - shared download-folder rules (FOLDER-01).
// Loaded by background.js (importScripts) and popup.html so the popup preview/validation
// and the runtime download path use exactly the same normalization.
(function (root) {
  const DEFAULT_ROOT = 'SavedImages';
  // Documented limits (README): the root is user input, site/type segments are derived.
  const LIMITS = Object.freeze({
    rootLength: 120,     // total characters of the normalized root, separators included
    rootDepth: 10,       // root and template each; the full path still has its own budget
    siteLength: 50,      // derived <owning-site> segment
    relativePath: 240,   // whole <root>/<site>/<type>/<filename>; only the file basename is shortened
    // One path component in UTF-8 bytes. ext4/APFS allow 255 bytes per name (NTFS 255 UTF-16 units, never more than the UTF-8 bytes); while writing,
    // Chromium appends up to 11 bytes (".crdownload"; ".crswap" in a chosen folder) and may add a 6-byte uniquifier " (n)": 255 - 11 - 6.
    segmentBytes: 238
  });
  // Windows device names are reserved with or without an extension (CON, con.txt, NUL.com); clock$ too (Chromium base::IsReservedNameOnWindows),
  // and these exact names of the Windows shell and console.
  const RESERVED_BASENAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|clock\$)$/i;
  const RESERVED_NAMES = new Set(['desktop.ini', 'thumbs.db', 'conin$', 'conout$']);
  // chrome.downloads accepts a path only when every component is portable (Chromium net::IsSafePortablePathComponent): control (Cc, DEL and
  // C1 included) and format characters (Cf, e.g. zero-width joiner, bidi overrides) and noncharacters are refused anywhere; whitespace, '.'
  // and '~' at either end; and a shell-integrated extension (.local .lnk .scf .url, or a {CLSID}) in any component, directories included.
  const INVISIBLE = /[\p{Cf}\p{Noncharacter_Code_Point}]/gu;
  const SHELL_EXTENSION = /\.(?:local|lnk|scf|url|\{[^.]*\})$/i;
  const isReservedDevice = name => RESERVED_BASENAME.test(name.split('.')[0].trim());

  /** On Windows a name that could be an 8.3 short name must not contain '~' (Chromium IllegalCharacters::CouldBeInvalidShortName). */
  function isTildeShortName(name) {
    if (typeof name !== 'string' || name.length > 12 || !name.includes('~') || /[\s"\\/[\]:+|<>=;?,*]/.test(name)) return false;
    const dot = name.indexOf('.');
    if (dot === -1) return name.length <= 8;
    return dot === name.lastIndexOf('.') && dot > 0 && dot <= 8 && dot + 4 >= name.length;
  }

  /** One folder name: forbidden and invisible characters removed, no dots/spaces/'~' at either end, reserved names suffixed. */
  function normalizeSegment(segment) {
    if (typeof segment !== 'string') return '';
    let s = segment.replace(/[<>:"/\\|?*\p{Cc}]/gu, '').replace(INVISIBLE, '').replace(/^[\s.~]+|[\s.~]+$/g, '');
    if (!s) return ''; // also drops "." and ".." (all-dot names)
    const m = /^([^.]*)(\..*)?$/.exec(s);
    if (m && isReservedDevice(s)) s = `${m[1]}_${m[2] || ''}`;
    if (RESERVED_NAMES.has(s.toLowerCase()) || SHELL_EXTENSION.test(s)) s = `${s}_`;
    if (isTildeShortName(s)) s = s.replace(/~/g, '_');
    return s;
  }

  // The five legacy presets keep their stored spelling; any other selection is its tokens joined with '+' in NAME_TOKENS order.
  const NAME_TEMPLATES = Object.freeze(['original', 'site-original', 'author-original', 'publication-date', 'publication-datetime']);
  // One fixed order (chronological names): date, time, site, author, then the original filename.
  const NAME_TOKENS = Object.freeze(['date', 'time', 'site', 'author']);
  const LEGACY_TOKENS = Object.freeze({ 'original': [], 'site-original': ['site'], 'author-original': ['author'], 'publication-date': ['date'], 'publication-datetime': ['date', 'time'] });
  /** Tokens of a stored filenameTemplate in NAME_TOKENS order, or null when the value is not a valid selection (unknown/duplicate/empty
   *  token, wrong type, time without date). [] is the valid original-name selection. */
  function parseNameTemplate(value) {
    if (typeof value !== 'string') return null;
    if (Object.hasOwn(LEGACY_TOKENS, value)) return LEGACY_TOKENS[value].slice();
    const parts = value.split('+');
    if (parts.length > NAME_TOKENS.length || parts.some((p) => !NAME_TOKENS.includes(p)) || new Set(parts).size !== parts.length) return null;
    if (parts.includes('time') && !parts.includes('date')) return null;
    return NAME_TOKENS.filter((t) => parts.includes(t));
  }
  /** The stored form of a token selection: a legacy preset where one means the same, else 'date+time+site+author' order. null if invalid. */
  function serializeNameTemplate(tokens) {
    if (!Array.isArray(tokens)) return null;
    const value = parseNameTemplate(tokens.length ? tokens.join('+') : 'original');
    if (!value) return null;
    const legacy = NAME_TEMPLATES.find((name) => LEGACY_TOKENS[name].join('+') === value.join('+'));
    return legacy || value.join('+');
  }
  /** One canonical spelling for a stored or imported value (legacy presets unchanged), or null when it is not a valid selection. */
  const normalizeNameTemplate = (value) => { const tokens = parseNameTemplate(value); return tokens ? serializeNameTemplate(tokens) : null; };
  // Where the name fields apply: 'all' (default; also sites added later) or an explicit list of service keys. An empty list is naming off.
  // A key is a site id of lib/sites.js, 'booru' for the whole board family, or 'other' for any site without its own record.
  const NAME_SERVICE_OTHER = 'other';
  const nameServiceList = () => [...(root.MediaLatchSites?.SITES || []).filter((s) => s.domains && !s.booru).map((s) => s.id), 'booru', NAME_SERVICE_OTHER];
  const nameServiceKey = (site) => {
    const record = (root.MediaLatchSites?.SITES || []).find((s) => s.id === site);
    return record?.booru || site === 'booru' ? 'booru' : record?.domains ? record.id : NAME_SERVICE_OTHER;
  };
  /** 'all' | the canonical list of known service keys (selection order of the catalogue; the complete set is 'all'); null when invalid. */
  function normalizeNameServices(value) {
    if (value === 'all') return 'all';
    const known = nameServiceList();
    if (!Array.isArray(value) || value.length > known.length || value.some((v) => !known.includes(v)) || new Set(value).size !== value.length) return null;
    return value.length === known.length ? 'all' : known.filter((v) => value.includes(v));
  }
  /** Does the name apply to this owning site? Missing or malformed scope keeps the older all-services behavior. */
  const nameServiceAllowed = (services, site) => { const list = normalizeNameServices(services); return list === null || list === 'all' || list.includes(nameServiceKey(site)); };
  const NAME_DATE_SOURCES = Object.freeze(['publication', 'download']);
  const normalizeNameDateSource = (value) => NAME_DATE_SOURCES.includes(value) ? value : null;
  const FOLDER_TOKENS = Object.freeze(['site','author','type','ext','date','month','year']);
  const FOLDER_PRESETS = Object.freeze({single:'{author}',by_site_and_type:'{site}/{author}/{type}',by_site_author:'{site}/{author}',by_site_type_author:'{site}/{type}/{author}',by_type_and_site:'{type}/{site}/{author}',by_date_and_site:'{month}/{site}/{author}'});
  function parseFolderTemplate(value) {
    if(typeof value!=='string' || value.length>LIMITS.rootLength || value.includes('\\') || value.startsWith('/') || /[\p{Cc}]/u.test(value))return null;
    if(value==='')return [];
    const parts=value.split('/');
    if(parts.length>LIMITS.rootDepth)return null;
    for(const part of parts){
      if(!part || part==='.' || part==='..')return null;
      const plain=part.replace(/\{([a-z]+)\}/g,(all,key)=>FOLDER_TOKENS.includes(key)?'token':all);
      if(/[{}]/.test(plain) || normalizeSegment(plain)!==plain || bytesOf(plain)>LIMITS.segmentBytes)return null;
    }
    return parts;
  }
  function normalizeSiteOverrides(value) {
    if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).length>64)return null;
    const result={};
    for(const key of Object.keys(value).sort()){
      const v=value[key];
      if(!/^[a-z0-9][a-z0-9.-]{0,49}$/.test(key) || typeof v!=='string' || !v || normalizeSegment(v)!==v || v.length>LIMITS.siteLength || bytesOf(v)>LIMITS.segmentBytes)return null;
      result[key]=v;
    }
    return result;
  }
  // Folder labels for the three media types; 'unknown-type' (non-media output) is never renamed. Same single-segment rule as site names.
  const TYPE_KEYS = Object.freeze(['pic', 'video', 'gif']);
  const TYPE_DEFAULT_NAMES = Object.freeze({pic:'Image',video:'Videos',gif:'GIF'});
  function normalizeTypeOverrides(value) {
    if(!value || typeof value!=='object' || Array.isArray(value))return null;
    const result={};
    for(const key of Object.keys(value).sort()){
      const v=value[key];
      if(!TYPE_KEYS.includes(key) || typeof v!=='string' || !v || normalizeSegment(v)!==v || v.length>LIMITS.siteLength || bytesOf(v)>LIMITS.segmentBytes)return null;
      result[key]=v;
    }
    return result;
  }
  // Site identity stays unchanged. Only its folder label may inherit the canonical Booru family replacement.
  function siteFolderName(site, overrides) {
    if (Object.hasOwn(overrides, site)) return overrides[site];
    if (Object.hasOwn(overrides, 'booru') && root.MediaLatchSites?.SITES.some(record => record.id === site && record.booru)) return overrides.booru;
    return normalizeSite(site);
  }
  function resolveFolderSegments({root:folderRoot='',folderOrganizationMode='single',customFolderTemplate='',site='',author='',type='',ext='',publishedAt=null,createdAt=null,siteSubfolderOverrides={},typeSubfolderOverrides={},segmentKinds,segmentTokens}={}){
    const normalized=normalizeRoot(folderRoot);
    if(normalized.error)throw Error('INVALID_FOLDER_TEMPLATE');
    const template=folderOrganizationMode==='custom'?customFolderTemplate:(Object.hasOwn(FOLDER_PRESETS,folderOrganizationMode)?FOLDER_PRESETS[folderOrganizationMode]:FOLDER_PRESETS.single);
    const parts=parseFolderTemplate(template),overrides=normalizeSiteOverrides(siteSubfolderOverrides),typeNames=normalizeTypeOverrides(typeSubfolderOverrides ?? {});
    if(!parts || !overrides || !typeNames)throw Error('INVALID_FOLDER_TEMPLATE');
    const at=validPublicationTime(publishedAt)?publishedAt:(validPublicationTime(createdAt)?createdAt:null);
    const date=at?new Date(at).toISOString().slice(0,10):'';
    const values={site:siteFolderName(site,overrides),author,type:Object.hasOwn(typeNames,type)?typeNames[type]:(Object.hasOwn(TYPE_DEFAULT_NAMES,type)?TYPE_DEFAULT_NAMES[type]:type),ext:ext.replace(/^\./,''),date,month:date.slice(0,7),year:date.slice(0,4)};
    const out=normalized.root?normalized.root.split('/'):[];
    if(segmentKinds)segmentKinds.push(...out.map(()=>'subfolder'));
    if(segmentTokens)segmentTokens.push(...out.map(()=>'subfolder'));
    for(const part of parts){
      // Missing metadata drops its entire level, including static decoration around a missing token.
      let missing=false;
      const segment=part.replace(/\{([a-z]+)\}/g,(_,key)=>{if(!values[key])missing=true;return values[key] || '';});
      if(missing)continue;
      const safe=normalizeSegment(segment);
      if(!safe || bytesOf(safe)>LIMITS.segmentBytes)throw Error('INVALID_FOLDER_TEMPLATE');
      out.push(safe);
      if(segmentKinds)segmentKinds.push(part.includes('{author}')?'author':'layout');
      if(segmentTokens)segmentTokens.push(Array.from(part.matchAll(/\{([a-z]+)\}/g),match=>match[1]).join(' '));
    }
    if(out.length>LIMITS.rootDepth*2)throw Error('INVALID_FOLDER_TEMPLATE');
    return out;
  }
  /** Decode only a proven owning-post URL; media IDs and the current page are not publication evidence. */
  function publicationTime(postUrl, now = Date.now()) {
    try {
      const u = new URL(postUrl);
      if (u.protocol !== 'https:' || u.username || u.password || u.port || !['x.com','www.x.com','twitter.com','www.twitter.com'].includes(u.hostname)) return null;
      const id = /^\/(?:[a-zA-Z0-9_]{1,15}\/status|i\/(?:web\/)?status)\/([1-9][0-9]{14,19})\/?$/.exec(u.pathname)?.[1];
      if (!id || BigInt(id) > 9223372036854775807n) return null;
      const time = Number((BigInt(id) >> 22n) + 1288834974657n);
      // shortcut: pre-2011 posts stay unknown to avoid confusing legacy sequential IDs with Snowflakes.
      return time >= Date.UTC(2011,0,1) && validPublicationTime(time, now) ? time : null;
    } catch (_) { return null; }
  }
  const validPublicationTime = (value, now = Date.now()) => Number.isSafeInteger(value) && value >= Date.UTC(2000,0,1) && value <= now;

  /** Compose a name from proven selected fields; only the extension survives from the original.
   * Missing fields are omitted; with none available, keep the original instead of inventing metadata. */
  function templateName(filename, template, metadata = {}, units = Infinity) {
    const tokens = parseNameTemplate(template);
    if (!tokens || !tokens.length || !nameServiceAllowed(metadata.services, metadata.site)) return filename;
    // The download date is the operation's one creation time, never a clock read per file; publication stays unknown unless proven.
    const dateAt = metadata.dateSource === 'download' ? metadata.createdAt : metadata.publishedAt;
    const parts = [];
    let datePrefix = '';
    if (tokens.includes('date') && validPublicationTime(dateAt)) {
      const utc = new Date(dateAt).toISOString();
      datePrefix = tokens.includes('time') ? utc.slice(0,19).replace('T','_').replace(/:/g,'-') : utc.slice(0,10);
      parts.push(datePrefix);
    }
    for (const key of ['site', 'author']) {
      if (!tokens.includes(key)) continue;
      const normalized = normalizeSegment(metadata[key]);
      const value = normalized ? fitName(normalized, '', LIMITS.siteLength) : '';
      if (value && value !== 'unknown-site') parts.push(value);
    }
    if (!parts.length) return filename;
    const original = normalizeSegment(filename), dot = original.lastIndexOf('.');
    const ext = dot > 0 && original.length - dot <= 10 ? original.substring(dot) : '';
    const sequence = Number.isSafeInteger(metadata.index) && metadata.index>=1 && metadata.index<=100 ? '_' + String(metadata.index).padStart(3,'0') : '';
    const tail = sequence + ext;
    const stem = datePrefix && units < datePrefix.length + tail.length ? original.slice(0, original.length - ext.length) : normalizeSegment(parts.join('_'));
    const name = fitName(stem, tail, units);
    if (!name) throw new Error('INVALID_FILENAME');
    return name;
  }

  const bytesOf = (s) => { let n = 0; for (const ch of s) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; }; // UTF-8 length
  const graphemes = (s) => (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (g) => g.segment) : Array.from(s));

  /**
   * The longest whole-grapheme prefix of `stem` that, followed by `tail` (the extension, a uniquifier) and normalized, fits `units` UTF-16 units
   * and byteBudget (default LIMITS.segmentBytes). A combining mark, a surrogate pair or an emoji sequence is never split. '' when nothing fits.
   */
  function fitName(stem, tail, units, byteBudget = LIMITS.segmentBytes) {
    const parts = graphemes(stem);
    for (let n = parts.length; n > 0; n--) {
      const name = normalizeSegment(`${parts.slice(0, n).join('').replace(/[\s.~]+$/, '') || 'file'}${tail}`);
      if (name && name.length <= units && bytesOf(name) <= byteBudget) return name;
    }
    for (let k = 4; k > 0; k--) {
      const name = normalizeSegment(`${'file'.slice(0, k)}${tail}`);
      if (name.length <= units && bytesOf(name) <= byteBudget) return name;
    }
    return '';
  }

  /**
   * Normalizes the user's root. Internal dots ("My..Archive") and nested levels are preserved;
   * whole "." / ".." levels are dropped and a level loses dots at its ends. error: null | 'too_long' | 'too_deep'.
   */
  function normalizeRoot(input) {
    if (typeof input !== 'string') return { root: '', changed: false, error: null };
    const segments = input.replace(/\\/g, '/').split('/')
      .map((s) => normalizeSegment(s)).filter(Boolean);
    const normalized = segments.join('/');
    let error = null;
    if (segments.length > LIMITS.rootDepth) error = 'too_deep';
    else if (normalized.length > LIMITS.rootLength) error = 'too_long';
    else if (segments.some((s) => bytesOf(s) > LIMITS.segmentBytes)) error = 'segment_too_long';
    return { root: normalized, changed: normalized !== input.trim(), error };
  }

  /**
   * Root used for downloads. Missing/non-string -> default root; an empty string stays the
   * Downloads root; an over-limit stored root falls back to the default (reported by onInvalid).
   */
  function resolveRoot(value, onInvalid) {
    if (typeof value !== 'string') return DEFAULT_ROOT;
    const { root, error } = normalizeRoot(value);
    if (error) {
      if (typeof onInvalid === 'function') onInvalid(error);
      return DEFAULT_ROOT;
    }
    return root;
  }

  /** Derived <owning-site> folder. A cut at the length limit is normalized again (its new end, a split surrogate pair). */
  function normalizeSite(site, fallback = 'unknown-site') {
    let s = normalizeSegment(site);
    if (s.length > LIMITS.siteLength) s = normalizeSegment(s.substring(0, LIMITS.siteLength).replace(/[\uD800-\uDBFF]$/, ''));
    return s || fallback;
  }

  /** Joins directory parts and filename; shortens only the filename base when over the path or segment budget (the extension stays). */
  function joinPath(dirParts, filename, template, metadata) {
    if(dirParts.flatMap(p=>p?p.split('/'):[]).some(p=>normalizeSegment(p)!==p) || dirParts.flatMap(p=>p?p.split('/'):[]).length>LIMITS.rootDepth*2)throw Error('INVALID_FOLDER_TEMPLATE');
    const dir = dirParts.filter(Boolean).join('/');
    const prefix = dir ? `${dir}/` : '';
    const budget = LIMITS.relativePath - prefix.length;
    let name = normalizeSegment(templateName(filename, template, metadata, budget));
    if (!name) throw new Error('INVALID_FILENAME');
    if (name.length > budget || bytesOf(name) > LIMITS.segmentBytes) {
      const dot = name.lastIndexOf('.');
      const ext = dot > 0 && name.length - dot <= 10 ? name.substring(dot) : '';
      // Cutting can expose a reserved name; fitName normalizes every candidate, its escaping included.
      name = fitName(name.substring(0, name.length - ext.length), ext, budget);
      if (!name) throw new Error('INVALID_FILENAME');
    }
    return `${prefix}${name}`;
  }

  root.ImageSaverFolderPath = Object.freeze({
    DEFAULT_ROOT, LIMITS, INVISIBLE, NAME_TEMPLATES, NAME_TOKENS, NAME_DATE_SOURCES, nameServiceList, nameServiceKey, normalizeNameServices, nameServiceAllowed, normalizeNameDateSource, FOLDER_TOKENS, FOLDER_PRESETS, TYPE_KEYS, TYPE_DEFAULT_NAMES, parseFolderTemplate, normalizeSiteOverrides, normalizeTypeOverrides, resolveFolderSegments, parseNameTemplate, serializeNameTemplate, normalizeNameTemplate, publicationTime, templateName, isReservedDevice, isTildeShortName, normalizeSegment, normalizeRoot, resolveRoot, normalizeSite, joinPath, fitName
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
