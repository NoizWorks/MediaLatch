// feedback.js - pure helpers for download feedback and bug reports (UX-02 / UX-04).
// Loaded by background.js (importScripts), the popup and the details page. No Chrome APIs here:
// everything is a deterministic function of its input so it can be tested and reused safely.
//
// Privacy model: an operation record is an ALLOWLISTED schema. Source and page URLs are reduced
// to a validated hostname plus a media extension at the moment they are recorded; paths, queries,
// fragments, signed parameters, Blob/data contents and local file paths are never stored.
(function (root) {
  const SCHEMA_VERSION = 1;

  const STATES = Object.freeze(['resolving', 'converting', 'saving', 'complete', 'interrupted', 'cancelled', 'failed']);
  const TERMINAL_STATES = Object.freeze(['complete', 'interrupted', 'cancelled', 'failed']);
  const STAGES = Object.freeze(['resolve', 'verify', 'convert', 'save', 'download']);
  const GIF_FRAME_FAILURE = /^(?:SEEK_TIMEOUT|SEEK_FAILED|GIF_DECODE_[A-Z_]+)$/;
  const EXPECTED_TYPES = Object.freeze(['image', 'video', 'gif', 'unknown']);
  const OUTPUT_TYPES = Object.freeze(['pic', 'video', 'gif', 'unknown']);
  const EVIDENCE = Object.freeze(['verified_mime', 'converted_output', 'filename_hint', 'unknown']);
  const CONVERSIONS = Object.freeze(['none', 'x_tweet_video_gif', 'reddit_animation_gif', 'media_animation_gif']);
  // Why the extension chose an output other than the converted GIF. Allowlisted: arbitrary text, URLs and tokens are never a reason.
  const REASONS = Object.freeze(['animation_duration_limit', 'animation_size_limit']);
  // The fixed shared policy: a positively identified animation measured above this many seconds is saved as its verified MP4.
  const ANIMATION_GIF_LIMIT_SEC = 30;
  const SAFE_EXTENSIONS = Object.freeze(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.bmp', '.svg', '.mp4', '.webm', '.mov', '.m4v', '.ogv']);

  const LIMITS = Object.freeze({
    maxOps: 20,                       // records kept (terminal first evicted)
    retentionMs: 24 * 60 * 60 * 1000, // terminal records older than this are dropped
    text: 160,                        // any single free-text field
    host: 100,
    filename: 120,                    // saved basename (never a path)
    notes: 500,                       // user reproduction notes
    report: 3500                      // whole report
  });

  // Legacy callers without an interface language keep their Russian display text.
  const textLang = (lang) => lang === 'en' || Object.hasOwn(LOCALIZED_FEEDBACK, lang) ? lang : 'ru';
  const interpolate = (text, values) => text.replace(/\{([A-Za-z]+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);

  const CATEGORY_TEXT_EN = Object.freeze({
    not_found: ['File not found', 'No suitable media was found.', 'Open the post again: the media may have been removed or the link may be outdated.'],
    server_error: ['Server error', 'The server answered the file request with an error.', 'Try saving again later.'],
    auth: ['Access required', 'The server refused access (sign-in or permissions).', 'Sign in to the site in this browser and save again.'],
    rate_limited: ['Too many requests', 'The site temporarily limited requests.', 'Wait a little and save again.'],
    network: ['Network error', 'The connection was interrupted or timed out.', 'Check the connection and save again.'],
    invalid_content: ['Invalid content', 'The server did not return a file in a verified image or video format.', 'Open the media on the page and save it from there.'],
    ambiguous_ownership: ['Selected media is unclear', 'The selected element cannot be reliably linked to a post or player.', 'Right-click directly on the media you want.'],
    conversion_failed: ['Could not convert to GIF', 'The animation conversion did not finish.', 'Save again; if the error repeats, copy the report.'],
    download_interrupted: ['Download interrupted', 'The browser stopped downloading the file.', 'Check the disk space and folder permissions, then save again.'],
    unsupported_source: ['Source not supported', 'No supported file is available for this player. It may use separate tracks or an unsupported stream.', 'Try another video or source.'],
    not_archived: ['Original not imported', 'Some original files of this post have not been imported by the site. Those files are unavailable for download.', 'The preview was not saved in their place. Try again after the site imports the post.'],
    unresolved: ['Media could not be determined', 'No available source was found for the selected element.', 'Right-click directly on the image or video.'],
    worker_restarted: ['Interrupted by a restart', 'The extension’s background process restarted before the file was saved.', 'Save again.'],
    outcome_unknown: ['Outcome unknown', 'The browser download record is unavailable, so the saved file cannot be confirmed.', 'Check the downloads folder; save again if needed.'],
    cancelled: ['Save cancelled', 'The download was cancelled by the user.', ''],
    unknown: ['Reason not determined', 'The extension did not receive enough information about the cause of the error.', 'Save again; if the error repeats, copy the report.']
  });

  const CATEGORY_TEXT = Object.freeze({
    not_found: ['Файл не найден', 'Подходящее медиа не найдено.', 'Откройте пост заново: возможно, медиа удалено или ссылка устарела.'],
    server_error: ['Ошибка сервера', 'Сервер ответил ошибкой на запрос файла.', 'Повторите сохранение позже.'],
    auth: ['Нужен доступ', 'Сервер отказал в доступе (авторизация или права).', 'Войдите в аккаунт на сайте в этом браузере и повторите сохранение.'],
    rate_limited: ['Слишком много запросов', 'Сайт временно ограничил запросы.', 'Подождите немного и повторите сохранение.'],
    network: ['Сетевая ошибка', 'Соединение прервано или превышено время ожидания.', 'Проверьте подключение и повторите сохранение.'],
    invalid_content: ['Недопустимое содержимое', 'Сервер не вернул файл в подтверждённом формате изображения или видео.', 'Откройте медиа на странице и сохраните его оттуда.'],
    ambiguous_ownership: ['Не удалось определить выбранное медиа', 'Выбранный элемент нельзя надёжно связать с постом или плеером.', 'Щёлкните правой кнопкой прямо по нужному медиа.'],
    conversion_failed: ['Не удалось конвертировать в GIF', 'Конвертация анимации не завершилась.', 'Повторите сохранение; если ошибка повторяется, скопируйте отчёт.'],
    download_interrupted: ['Загрузка прервана', 'Браузер остановил загрузку файла.', 'Проверьте место на диске и права на папку, затем повторите сохранение.'],
    unsupported_source: ['Источник не поддерживается', 'Для этого плеера нет доступного поддерживаемого файла. Возможно, он использует отдельные дорожки или неподдерживаемый поток.', 'Попробуйте другое видео или источник.'],
    not_archived: ['Оригинал не импортирован', 'Некоторые оригинальные файлы этого поста ещё не импортированы сайтом. Эти файлы недоступны для скачивания.', 'Превью вместо них не сохранялось. Повторите после того, как сайт импортирует пост.'],
    unresolved: ['Не удалось определить медиа', 'Для выбранного элемента не найден доступный источник.', 'Щёлкните правой кнопкой прямо по картинке или видео.'],
    worker_restarted: ['Операция прервана перезапуском', 'Фоновый процесс расширения был перезапущен до сохранения файла.', 'Повторите сохранение.'],
    outcome_unknown: ['Итог неизвестен', 'Запись о загрузке в браузере недоступна, поэтому сохранение файла не подтверждено.', 'Проверьте папку загрузок; при необходимости повторите сохранение.'],
    cancelled: ['Сохранение отменено', 'Загрузка отменена пользователем.', ''],
    unknown: ['Причина не определена', 'Расширение не получило достаточно данных о причине ошибки.', 'Повторите сохранение; если ошибка повторяется, скопируйте отчёт.']
  });

  // ---------------------------------------------------------------------------
  // Text / URL sanitization
  // ---------------------------------------------------------------------------

  // Control, line-separator and bidi-override characters (built from code points, not literals).
const UNSAFE_TEXT_CHARS = new RegExp("[" + [[0, 31], [127, 159], [0x2028, 0x2029], [0x202a, 0x202e], [0x2066, 0x2069]]
    .map(([lo, hi]) => String.fromCharCode(lo) + "-" + String.fromCharCode(hi)).join("") + "]", "g");

  /** Masks URLs, local paths and secret-looking tokens; strips control/bidi characters; bounds length. */
  function sanitizeText(value, max = LIMITS.text) {
    if (value === null || value === undefined) return '';
    let s = String(value);
    s = s.replace(UNSAFE_TEXT_CHARS, ' ');
    s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/gi, '[url]');
    s = s.replace(/\b(?:blob|data|file|javascript):[^\s"'<>]*/gi, '[url]');
    s = s.replace(/\b[a-z]:[\\/][^"'<>|?*\r\n]*/gi, '[path]');
    s = s.replace(/\\\\[^"'<>|?*\r\n]+/g, '[path]');
    s = s.replace(/(^|[\s(=:,;'"])\/[\w.\-~%@+]+(?:\/[\w.\-~%@+]*)+/g, '$1[path]');
    s = s.replace(/\b(?:bearer|basic)\s+[a-z0-9._~+\/=-]{8,}/gi, '[redacted]');
    s = s.replace(/\b(?:token|key|secret|password|passwd|auth|authorization|cookie|session|sig|signature|jwt)\s*[=:]\s*\S+/gi, '[redacted]');
    s = s.replace(/[A-Za-z0-9_\-+\/=%.]{32,}/g, '[redacted]');
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length > max) s = s.slice(0, Math.max(0, max - 1)).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';
    return s;
  }

  /** Reduces a URL to { scheme, host, ext } - the only parts ever retained. */
  function safeUrlParts(url) {
    const empty = { scheme: '', host: '', ext: '' };
    if (typeof url !== 'string' || !url) return empty;
    if (/^blob:/i.test(url)) return { scheme: 'blob', host: '', ext: '' };
    if (/^data:/i.test(url)) return { scheme: 'data', host: '', ext: '' };
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return empty;
      const host = u.hostname.toLowerCase().replace(/\.$/, '');
      const extMatch = /\.[a-z0-9]{2,5}$/.exec(u.pathname.toLowerCase());
      const ext = extMatch && SAFE_EXTENSIONS.includes(extMatch[0]) ? extMatch[0] : '';
      return { scheme: u.protocol.slice(0, -1), host: /^[a-z0-9.-]{1,100}$/.test(host) ? host : '', ext };
    } catch (_) {
      return empty;
    }
  }

  // Known post routes only; this validates a link, its caller must still prove selected-media ownership.
  function safePostUrl(url) {
    if (typeof url !== 'string' || url.length > 2048 || /[\x00-\x20\x7f\\]/.test(url) || /^https:\/\/[^/?#]*[:@]/i.test(url)) return '';
    try {
      const rawPath = url.split(/[?#]/)[0].replace(/^https:\/\/[^/]+/i, '');
      if (/%(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(rawPath) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath)) return '';
      const u = new URL(url);
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
      const host = u.hostname.toLowerCase().replace(/^www\./, ''), path = u.pathname;
      let m;
      if (['x.com','twitter.com','mobile.twitter.com'].includes(host)) {
        m = /^\/([A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status\/(\d{1,25})(?:\/|$)/.exec(path);
        return m ? `https://x.com/${m[1]}/status/${m[2]}` : '';
      }
      if (host === 'e-shuushuu.net' && (m=/^\/images\/(\d{1,12})\/?$/.exec(path))) return 'https://e-shuushuu.net/images/'+m[1];
      if ((host==='pinterest.com' || host.endsWith('.pinterest.com')) && (m=/^\/pin\/(\d{5,30})\/?$/.exec(path))) return `https://${host}/pin/${m[1]}/`;
      if (host === 'pixiv.net' && (m = /^\/(?:[a-z]{2}\/)?artworks\/(\d{1,25})\/?$/.exec(path))) return `https://www.pixiv.net/artworks/${m[1]}`;
      if (['reddit.com','old.reddit.com','new.reddit.com'].includes(host) && (m = /^\/(?:r\/[A-Za-z0-9_]{1,50}\/)?comments\/[a-z0-9]{1,15}(?:\/[^/?#]*)?\/?$/i.exec(path))) return 'https://www.reddit.com' + m[0];
      if (['reddit.com','old.reddit.com','new.reddit.com'].includes(host) && /^\/r\/[A-Za-z0-9_]{1,50}\/s\/[A-Za-z0-9_-]{1,64}\/?$/.test(path)) return 'https://www.reddit.com' + path.replace(/\/$/, '');
      if (host === 'redd.it' && /^\/[a-z0-9]{1,15}\/?$/i.test(path)) return 'https://www.reddit.com/comments' + path.replace(/\/$/, '');
      if (host === 'reddit.com' && (m = /^\/gallery\/([a-z0-9]{1,15})\/?$/i.exec(path))) return 'https://www.reddit.com/comments/' + m[1];
      if (host === 'instagram.com' && (m = /^\/(p|reel)\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path))) return `https://www.instagram.com/${m[1]}/${m[2]}/`;
      if (['tiktok.com','m.tiktok.com'].includes(host) && (m = /^\/@([A-Za-z0-9_.-]{1,80})\/video\/(\d{1,25})\/?$/.exec(path))) return `https://www.tiktok.com/@${m[1]}/video/${m[2]}`;
      if (['vk.com','vk.ru','vkvideo.ru'].includes(host) && /^\/(?:video|clip|wall)-?\d{1,12}_\d{1,12}\/?$/.test(path)) return 'https://' + host + path.replace(/\/$/, '');
      if (host === 'redgifs.com' && /^\/watch\/[A-Za-z0-9-]{1,100}\/?$/.test(path)) return 'https://www.redgifs.com' + path.replace(/\/$/, '');
      if (host === 'youtube.com') {
        if (path === '/watch' && /^[A-Za-z0-9_-]{11}$/.test(u.searchParams.get('v') || '')) return 'https://www.youtube.com/watch?v=' + u.searchParams.get('v');
        if (/^\/shorts\/[A-Za-z0-9_-]{11}\/?$/.test(path)) return 'https://www.youtube.com' + path.replace(/\/$/, '');
      }
      if (host === 'bsky.app' && (m = /^\/profile\/([^/]{1,253})\/post\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path))) {
        const profile = m[1];
        if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(profile) || /^did:plc:[a-z2-7]{24}$/.test(profile) || /^did:web:(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(profile)) return `https://bsky.app/profile/${profile}/post/${m[2]}`;
      }
      if (['threads.com','threads.net'].includes(host) && (m = /^\/@([A-Za-z0-9_.]{1,30})\/post\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path))) return `https://www.threads.com/@${m[1]}/post/${m[2]}`;
      if (host === 'clips.twitch.tv' && /^\/[A-Za-z0-9_-]{1,150}\/?$/.test(path)) return 'https://clips.twitch.tv' + path.replace(/\/$/, '');
      if (host === 'twitch.tv' && /^\/(?:[A-Za-z0-9_]{1,25}\/clip\/[A-Za-z0-9_-]{1,150}|videos\/\d{1,25})\/?$/.test(path)) return 'https://www.twitch.tv' + path.replace(/\/$/, '');
      if (host === 'tumblr.com' && (m = /^\/([A-Za-z0-9][A-Za-z0-9-]{0,31})\/(\d{1,25})(?:\/[^/?#]+)?\/?$/.exec(path))) return `https://www.tumblr.com/${m[1]}/${m[2]}`;
      if (/^[A-Za-z0-9][A-Za-z0-9-]{0,31}\.tumblr\.com$/.test(host) && (m = /^\/post\/(\d{1,25})(?:\/[^/?#]+)?\/?$/.exec(path))) return `https://www.tumblr.com/${host.split('.')[0]}/${m[1]}`;
      if (host === 'bilibili.com' && (m = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(video\/(?:BV[A-Za-z0-9]{10}|av\d{1,20})|bangumi\/play\/(?:ep|ss)\d{1,20}|opus\/\d{1,25})\/?$/.exec(path))) {
        const page = u.searchParams.get('p');
        if (page !== null && !/^[1-9]\d{0,3}$/.test(page)) return '';
        return 'https://www.bilibili.com/' + m[1] + (page ? '?p=' + page : '');
      }
      if (host === 'b23.tv' && /^\/[A-Za-z0-9_-]{1,64}\/?$/.test(path)) return 'https://b23.tv' + path.replace(/\/$/, '');
      return '';
    } catch (_) { return ''; }
  }

  // Share presentation is transient. Records and acquisition continue to use safePostUrl.
  function safeShareUrl(value) {
    const post = safePostUrl(typeof value === 'string' ? value.replace(/^(https:\/\/(?:www\.)?instagram\.com)\/reels\//i, '$1/reel/') : value);
    if (!post) return '';
    const source = new URL(value), target = new URL(post);
    if (target.pathname === '/watch' && source.searchParams.getAll('v').length !== 1) return '';
    target.search = source.search;
    target.hash = source.hash;
    return target.href;
  }

  const SHARE_HOSTS = Object.freeze({
    xShareHost: Object.freeze(['x.com','fixupx.com','cunnyx.com','fxtwitter.com','d.fixupx.com','g.fixupx.com','m.fixupx.com','d.fxtwitter.com','g.fxtwitter.com','m.fxtwitter.com']),
    igShareHost: Object.freeze(['instagram.com','oginstagram.com','kirkstagram.com','kkclip.com']),
    ttShareHost: Object.freeze(['tiktok.com','tnktok.com','d.tnktok.com','hq.tnktok.com']),
    youtubeShareHost: Object.freeze(['youtube.com','yfxtube.com','koutube.com']),
    youtubeWatchShareHost: Object.freeze(['youtube.com','yfxtube.com','koutube.com']),
    redditShareHost: Object.freeze(['reddit.com','vxreddit.com','rxddit.com']),
    pixivShareHost: Object.freeze(['pixiv.net','phixiv.net','ppxiv.net']),
    blueskyShareHost: Object.freeze(['bsky.app','fxbsky.app','d.fxbsky.app','g.fxbsky.app','m.fxbsky.app']),
    threadsShareHost: Object.freeze(['threads.com','fzthreads.com']),
    twitchShareHost: Object.freeze(['twitch.tv','fxtwitch.seria.moe']),
    tumblrShareHost: Object.freeze(['tumblr.com','tpmblr.com']),
    bilibiliShareHost: Object.freeze(['bilibili.com','vxbilibili.com'])
  });

  function sharePostUrl(value, prefs = {}) {
    const post = safeShareUrl(value);
    if (!post) return '';
    const u = new URL(post), host = u.hostname.replace(/^www\./, '');
    const tracking = host === 'x.com' ? ['s','t']
      : host === 'tiktok.com' ? ['is_from_webapp','sender_device','web_id','_r','_t','t']
      : ['instagram.com','threads.com'].includes(host) ? ['igsh','igshid']
      : host === 'youtube.com' ? ['si','pp']
      : host === 'reddit.com' ? ['rdt','share_id']
      : host === 'bilibili.com' || host === 'b23.tv' ? ['share_source','vd_source','spm_id_from','trackid']
      : host === 'twitch.tv' || host === 'clips.twitch.tv' || host === 'tumblr.com' ? ['tt_content'] : [];
    const cleanParams = params => {
      for (const key of [...params.keys()]) {
        const name = key.toLowerCase();
        if (name.startsWith('utm_') || tracking.includes(name)) params.delete(key);
        else if (host === 'youtube.com' && name === 'feature') params.delete(key, 'share');
      }
    };
    if (prefs.stripShareTracking !== false) {
      cleanParams(u.searchParams);
      if (u.hash.includes('=')) {
        const fragment = new URLSearchParams(u.hash.slice(1));
        const original = fragment.toString();
        cleanParams(fragment);
        if (fragment.toString() !== original) u.hash = fragment.size ? '#' + fragment.toString() : '';
      }
    }
    const choose = (key, allowed, fallback) => (SHARE_HOSTS[key] || allowed).includes(prefs[key]) ? prefs[key] : fallback;
    if (host === 'x.com') u.hostname = choose('xShareHost', ['x.com','fixupx.com','cunnyx.com'], 'fixupx.com');
    else if (host === 'instagram.com') u.hostname = choose('igShareHost', ['instagram.com','oginstagram.com','kirkstagram.com','kkclip.com'], 'oginstagram.com');
    else if (host === 'tiktok.com') u.hostname = choose('ttShareHost', ['tiktok.com','tnktok.com','d.tnktok.com'], 'tnktok.com');
    else if (host === 'youtube.com') u.hostname = choose(u.pathname === '/watch' ? 'youtubeWatchShareHost' : 'youtubeShareHost', ['youtube.com','yfxtube.com','koutube.com'], u.pathname === '/watch' ? 'yfxtube.com' : 'koutube.com');
    else if (host === 'reddit.com') u.hostname = choose('redditShareHost', ['reddit.com','vxreddit.com','rxddit.com'], 'vxreddit.com');
    else if (host === 'pixiv.net') u.hostname = choose('pixivShareHost', ['pixiv.net','phixiv.net','ppxiv.net'], 'phixiv.net');
    else if (host === 'bsky.app') u.hostname = choose('blueskyShareHost', ['bsky.app','fxbsky.app'], 'fxbsky.app');
    else if (host === 'threads.com') u.hostname = choose('threadsShareHost', ['threads.com','fzthreads.com'], 'fzthreads.com');
    else if (host === 'twitch.tv' || host === 'clips.twitch.tv') {
      const clip = host === 'clips.twitch.tv' ? u.pathname.slice(1) : u.pathname.split('/clip/')[1];
      if (clip && choose('twitchShareHost', ['twitch.tv','fxtwitch.seria.moe'], 'fxtwitch.seria.moe') !== 'twitch.tv') { u.hostname = 'fxtwitch.seria.moe'; u.pathname = '/clip/' + clip; }
      return u.href; // The clip service does not handle VODs; keep their validated original.
    }
    else if (host === 'tumblr.com') u.hostname = choose('tumblrShareHost', ['tumblr.com','tpmblr.com'], 'tpmblr.com');
    else if (host === 'bilibili.com' || host === 'b23.tv') {
      const original = choose('bilibiliShareHost', ['bilibili.com','vxbilibili.com'], 'vxbilibili.com') === 'bilibili.com';
      u.hostname = host === 'b23.tv' ? (original ? 'b23.tv' : 'vxb23.tv') : (original ? 'bilibili.com' : 'vxbilibili.com');
    }
    return u.href;
  }

  function safeHost(url) {
    return safeUrlParts(url).host;
  }

  // Any scheme:// form, plus blob:/data:/javascript:/about:/filesystem:/view-source:. Windows drive paths
  // (C:\dir, C:/dir), UNC and POSIX paths do not match.
  const URL_LIKE = /^(?:[a-z][a-z0-9+.-]+:\/\/|(?:blob|data|javascript|about|filesystem|view-source):)/i;

  /**
   * Reduces a path or name to a bounded, display-safe BASENAME. Handles Windows and POSIX separators,
   * strips control/bidi characters and never returns a directory, drive or URL. Ordinary Unicode and the
   * extension are preserved (an over-long name keeps its extension). Returns '' when nothing usable remains.
   */
  function safeBasename(value) {
    if (typeof value !== 'string' || !value) return '';
    // URL-like input is rejected whole, BEFORE truncation or segment extraction (the prefix would be lost and
    // the last segment, query and fragment would look like a file name). A URL is never turned into a name.
    if (URL_LIKE.test(value.replace(UNSAFE_TEXT_CHARS, ' ').trimStart().slice(0, 64))) return '';
    let s = value.slice(-1024).replace(UNSAFE_TEXT_CHARS, '_');
    s = s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1).trim();
    if (!s || s === '.' || s === '..') return '';
    const max = LIMITS.filename;
    if (s.length > max) {
      const ext = (/\.[^.\s]{1,10}$/.exec(s) || [''])[0];
      const stem = s.slice(0, Math.max(1, max - ext.length - 1)).replace(/[\uD800-\uDBFF]$/, '');
      s = stem + '…' + ext;
    }
    return s;
  }

  function extensionOf(filename) {
    const m = /\.[a-z0-9]{2,5}$/.exec(String(filename || '').toLowerCase());
    return m && SAFE_EXTENSIONS.includes(m[0]) ? m[0] : '';
  }

  /** Allows only a leading machine-code token (NOT_FOUND, or "CODE: detail"); any other text is dropped. */
  function normalizeCode(value) {
    if (typeof value !== 'string') return '';
    const m = /^\s*([A-Z][A-Z0-9_]{2,47})(?=$|:)/.exec(value);
    if (!m || /^(HTTP|HTTPS|ERROR|FAIL|FAILED|WARN|WARNING|NULL|UNDEFINED|TRUE|FALSE|NAN)$/.test(m[1])) return '';
    return m[1];
  }

  function normalizeStatus(value) {
    return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
  }

  function pick(list, value, fallback) {
    return list.includes(value) ? value : fallback;
  }

  function finiteNumber(value, min, max) {
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
  }

  function normalizeReason(value) {
    return REASONS.includes(value) ? value : '';
  }

  /** A measured or configured number of seconds: finite and bounded, else null. */
  function normalizeSeconds(value) {
    return finiteNumber(value, 0, 36000);
  }

  /**
   * The policy explanation of a record, or null: an allowlisted reason, a finite measured duration strictly above the fixed
   * threshold and the fixed threshold itself. Anything else (unknown reason, invalid or inconsistent numbers) explains nothing.
   */
  function durationLimitOf(record) {
    const r = record && typeof record === 'object' ? record : {};
    const o = r.output && typeof r.output === 'object' ? r.output : {};
    const reason = normalizeReason(r.reason) || normalizeReason(o.reason);
    const d1 = normalizeSeconds(r.durationSec);
    const t1 = normalizeSeconds(r.thresholdSec);
    const duration = d1 !== null ? d1 : normalizeSeconds(o.durationSec);
    const threshold = t1 !== null ? t1 : normalizeSeconds(o.thresholdSec);
    return reason === 'animation_duration_limit' && duration !== null && threshold === ANIMATION_GIF_LIMIT_SEC && duration > threshold
      ? { reason, durationSec: duration, thresholdSec: threshold } : null;
  }

  // ---------------------------------------------------------------------------
  // Records (allowlisted schema)
  // ---------------------------------------------------------------------------

  function sanitizeOutput(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const evidence = pick(EVIDENCE, o.evidence, 'unknown');
    const sizeBytes = finiteNumber(o.sizeBytes, 0, 4e9);
    const mime = typeof o.mime === 'string' && /^(image|video)\/[a-z0-9.+-]{1,40}$/.test(o.mime) &&
      (evidence === 'verified_mime' || evidence === 'converted_output') ? o.mime : '';
    return {
      type: pick(OUTPUT_TYPES, o.type, 'unknown'),
      ext: SAFE_EXTENSIONS.includes(o.ext) ? o.ext : '',
      evidence,
      mime,
      sizeBytes,
      sizeKind: sizeBytes === null ? null : pick(['measured', 'estimated'], o.sizeKind, 'estimated'),
      ...(/^\d{1,4}×\d{1,4}$/.test(o.frameSize || '') ? {frameSize:o.frameSize} : {}),
      frames: finiteNumber(o.frames, 0, 100000),
      durationSec: finiteNumber(o.durationSec, 0, 36000),
      reason: normalizeReason(o.reason),
      thresholdSec: finiteNumber(o.thresholdSec, 0, 36000)
    };
  }

  function sanitizeFailure(raw) {
    const f = raw && typeof raw === 'object' ? raw : null;
    if (!f) return null;
    const code = normalizeCode(f.code), status = normalizeStatus(f.status);
    // Older rows could have recorded a frame seek as a failed network request.
    const frameFailure = status === null && GIF_FRAME_FAILURE.test(code);
    return {
      stage: frameFailure ? 'convert' : pick(STAGES, f.stage, 'resolve'),
      category: frameFailure ? 'conversion_failed' : Object.prototype.hasOwnProperty.call(CATEGORY_TEXT, f.category) ? f.category : 'unknown',
      code,
      status,
      downloadError: normalizeCode(f.downloadError)
    };
  }

  /** Returns a clean allowlisted copy of untrusted input (storage contents, messages), or null. */
  function sanitizeRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.id !== 'string' || !/^[a-z0-9-]{6,48}$/.test(raw.id)) return null;
    const createdAt = finiteNumber(raw.createdAt, 1, 1e15);
    if (createdAt === null) return null;
    let noticeTarget = null;
    try {
      const target = raw.noticeTarget;
      const url = new URL(target?.origin);
      if (Number.isSafeInteger(target.tabId) && target.tabId >= 0 && /^https?:$/.test(url.protocol) && url.origin === target.origin && target.origin.length <= 200) noticeTarget = { tabId: target.tabId, origin: url.origin };
    } catch (_) { /* Old records have no notification route. */ }
    return {
      v: SCHEMA_VERSION,
      id: raw.id,
      createdAt,
      updatedAt: finiteNumber(raw.updatedAt, 1, 1e15) || createdAt,
      state: pick(STATES, raw.state, 'failed'),
      attempt: 1,
      site: /^[a-z0-9.-]{1,50}$/.test(raw.site || '') ? raw.site : '',
      sourceHost: /^[a-z0-9.-]{1,100}$/.test(raw.sourceHost || '') ? raw.sourceHost : '',
      sourceExt: SAFE_EXTENSIONS.includes(raw.sourceExt) ? raw.sourceExt : '',
      pageHost: /^[a-z0-9.-]{1,100}$/.test(raw.pageHost || '') ? raw.pageHost : '',
      postUrl: safePostUrl(raw.postUrl),
      ...(safeAuthor(raw.site, raw.author) ? {author: safeAuthor(raw.site, raw.author)} : {}),
      filename: safeBasename(raw.filename),
      filenameKind: safeBasename(raw.filename) ? pick(['actual', 'intended'], raw.filenameKind, 'intended') : '',
      expectedType: pick(EXPECTED_TYPES, raw.expectedType, 'unknown'),
      conversion: pick(CONVERSIONS, raw.conversion, 'none'),
      reason: normalizeReason(raw.reason),
      durationSec: finiteNumber(raw.durationSec, 0, 36000),
      thresholdSec: finiteNumber(raw.thresholdSec, 0, 36000),
      fallback: raw.fallback === true,
      downloadId: Number.isInteger(raw.downloadId) && raw.downloadId >= 0 ? raw.downloadId : null,
      output: sanitizeOutput(raw.output),
      failure: sanitizeFailure(raw.failure),
      notified: raw.notified === true,
      seen: raw.seen === true,
      ...(noticeTarget ? { noticeTarget } : {}),
      ...(raw.historyPending === true ? { historyPending: true, ...(raw.dismissed === true ? {dismissed:true} : {}) } : {})
    };
  }

  // Account metadata is private display/folder metadata, never acquisition authority or public diagnostics.
  function safeAuthorId(site, value) {
    if (typeof value !== 'string') return '';
    if (site === 'x') return /^[1-9]\d{0,19}$/.test(value) && (value.length < 20 || value <= '18446744073709551615') ? value : '';
    if (site === 'reddit') return /^t2_[a-z0-9]{1,16}$/.test(value) ? value : '';
    if (site === 'pixiv') return /^[1-9]\d{0,11}$/.test(value) ? value : '';
    if (site === 'vk') return /^-?[1-9]\d{0,11}$/.test(value) ? value : '';
    if (site === 'instagram' || site === 'tiktok') return /^[1-9]\d{0,29}$/.test(value) ? value : '';
    if (site === 'redgifs') return /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : '';
    return '';
  }
  function safeAuthor(site, value) {
    if (!value || typeof value !== 'object' || value.site !== site || typeof value.id !== 'string') return null;
    const id = value.id;
    let author = null;
    if (site === 'x' && /^[A-Za-z0-9_]{1,15}$/.test(id) && id.toLowerCase() !== 'i') author = {site, id: id.toLowerCase(), name: id};
    if (site === 'reddit' && /^[A-Za-z0-9_-]{3,20}$/.test(id)) author = {site, id: id.toLowerCase(), name: id};
    if (site === 'pixiv' && /^\d{1,12}$/.test(id)) author = {site, id, name: typeof value.name === 'string' ? sanitizeText(value.name, 64) : ''};
    const rules={vk:/^(?:-?[1-9]\d{0,11}|[A-Za-z][A-Za-z0-9_.]{1,31})$/,redgifs:/^[A-Za-z0-9_-]{1,32}$/,instagram:/^(?=.*[A-Za-z0-9_])[A-Za-z0-9._]{1,30}$/,tiktok:/^(?=.*[A-Za-z0-9_])[A-Za-z0-9._]{1,24}$/};
    if (Object.hasOwn(rules,site) && rules[site].test(id)) author = {site,id:id.toLowerCase(),name:site==='vk' && typeof value.name==='string'?sanitizeText(value.name,64):id};
    if (!author) return null;
    // Existing numeric identities are authoritative; an optional field cannot redirect them to another account.
    const userId = safeAuthorId(site, (site === 'pixiv' || site === 'vk') && safeAuthorId(site,id) ? id : value.userId);
    return userId ? {...author,userId} : author;
  }
  function sameAuthor(a, b) {
    return !!a && !!b && a.site === b.site && (a.userId && b.userId ? a.userId === b.userId : a.id === b.id);
  }
  function mergeAuthor(previous, next) {
    return sameAuthor(previous,next) && previous.userId && !next.userId ? {...next,userId:previous.userId} : next;
  }

  function authorProfileUrl(site, value) {
    const a = safeAuthor(site, value);
    if (!a) return '';
    switch (a.site) {
      case 'x': return a.userId ? `https://x.com/i/user/${a.userId}` : `https://x.com/${a.id}`;
      case 'reddit': return `https://www.reddit.com/user/${a.id}`;
      case 'pixiv': return `https://www.pixiv.net/users/${a.id}`;
      case 'vk': { const id=a.userId || a.id; return 'https://vk.com/' + (/^-\d+$/.test(id) ? 'club' + id.slice(1) : /^\d+$/.test(id) ? 'id' + id : id); }
      case 'redgifs': return `https://www.redgifs.com/users/${a.id}`;
      case 'instagram': return `https://www.instagram.com/${a.id}/`;
      case 'tiktok': return `https://www.tiktok.com/@${a.id}`;
      default: return '';
    }
  }

  function authorLabel(site, value) {
    const a = safeAuthor(site, value);
    return !a ? '' : a.site === 'x' ? '@' + a.id : a.site === 'reddit' ? 'u/' + a.id : ['redgifs','instagram','tiktok'].includes(a.site) ? '@' + a.id : a.name ? `${sanitizeText(a.name, 32)} (${a.id})` : `ID ${a.id}`;
  }

  function isTerminal(state) {
    return TERMINAL_STATES.includes(state);
  }

  // ---------------------------------------------------------------------------
  // Failure classification (plain language, evidence-bound)
  // ---------------------------------------------------------------------------

  /**
   * Maps observed evidence to a category. `status` must be a numeric status the pipeline actually
   * observed; it is never parsed out of message text. Missing evidence stays 'unknown'.
   */
  function classifyFailure({ stage, code, status, downloadError } = {}) {
    const st = normalizeStatus(status);
    const c = normalizeCode(code);
    const d = normalizeCode(downloadError);

    if (d === 'USER_CANCELED' || c === 'USER_CANCELED' || c === 'JOB_CANCELLED_OR_EXPIRED') return 'cancelled';
    if (c === 'WORKER_RESTARTED') return 'worker_restarted';
    if (c === 'DOWNLOAD_OUTCOME_UNKNOWN') return 'outcome_unknown';
    // NOT_FOUND without a status is "the pipeline found nothing", not an HTTP claim; a contradicting status wins.
    if (st === 404 || st === 410 || (c === 'NOT_FOUND' && st === null)) return 'not_found';
    if (st === 401 || st === 403 || c === 'AUTH_REQUIRED' || d === 'SERVER_FORBIDDEN' || d === 'SERVER_UNAUTHORIZED') return 'auth';
    if (st === 429 || c === 'RATE_LIMIT') return 'rate_limited';
    if (st !== null && st >= 500) return 'server_error';
    // the site itself states that it has not imported the originals (BUGFIX-MULTISITE-01): neither a guessed HTTP 404 nor an unresolved click (an observed status still wins)
    if (/^NOT_ARCHIVED(?:_P\d{1,3}_V\d{1,3})?$/.test(c)) return 'not_archived';
    if (/^(AMBIGUOUS|OWNERSHIP)/.test(c)) return 'ambiguous_ownership';
    if (c === 'FORMAT_UNSUPPORTED') return 'unsupported_source';
    if (c === 'ANIMATION_DURATION_LIMIT' || c === 'ANIMATION_SIZE_LIMIT' || GIF_FRAME_FAILURE.test(c)) return 'conversion_failed';
    if (stage === 'convert') return 'conversion_failed';
    if (['HLS_ONLY', 'UNSUPPORTED_SOURCE', 'UNSUPPORTED_MEDIA'].includes(c)) return 'unsupported_source';
    if (c === 'UNRESOLVED_BLOB_MEDIA' || c === 'NO_MEDIA' || c === 'INVALID_PLAN') return 'unresolved';
    if (['NON_IMAGE', 'EMPTY_BODY', 'HTML_PAGE', 'MIME_NOT_VERIFIED', 'INVALID_MEDIA', 'INVALID_CONTAINER'].includes(c) || d === 'SERVER_BAD_CONTENT') return 'invalid_content';
    if (/^NETWORK|TIMEOUT/.test(c) || /^NETWORK/.test(d) || /TIMEOUT/.test(d)) return 'network';
    if (stage === 'download' || d) return 'download_interrupted';
    return 'unknown';
  }

  // The counts a NOT_ARCHIVED_P<n>_V<n> code carries (the site's own missing-files line), else null.
  function missingCounts(code) {
    const m = /^NOT_ARCHIVED_P(\d{1,3})_V(\d{1,3})$/.exec(normalizeCode(code));
    return m ? { photos: Number(m[1]), videos: Number(m[2]) } : null;
  }

  function categoryText(category, status, lang, code) {
    if (['UGOIRA_PIXEL_LIMIT','UGOIRA_GIF_LIMIT','UGOIRA_TIMEOUT'].includes(code) && root.ImageSaverI18n) {
      const {t} = root.ImageSaverI18n;
      return {title:t(lang,'ugoira.failedTitle'),explanation:t(lang,'posting.error.' + code),nextStep:''};
    }
    const frameKey = {VIDEO_FRAME_EMPTY:'videoFrame.empty', VIDEO_FRAME_PROTECTED:'videoFrame.protected', VIDEO_FRAME_FAILED:'videoFrame.failed'}[code];
    if (frameKey && root.ImageSaverI18n) return {title:root.ImageSaverI18n.t(lang,'videoFrame.title'), explanation:root.ImageSaverI18n.t(lang,frameKey), nextStep:''};
    const localized = LOCALIZED_FEEDBACK[textLang(lang)];
    if (localized) {
      const [title, label, nextStep] = localized.categories[category] || localized.categories.unknown;
      const dynamic = localized.dynamic;
      const counts = category === 'not_archived' ? missingCounts(code) : null;
      let explanation = label;
      if (counts && counts.photos + counts.videos > 0) {
        const parts = [];
        if (counts.photos) parts.push(interpolate(dynamic.missingPhotos[Number(counts.photos !== 1)], { count: counts.photos }));
        if (counts.videos) parts.push(interpolate(dynamic.missingVideos[Number(counts.videos !== 1)], { count: counts.videos }));
        explanation += ' ' + interpolate(dynamic.missingList, { list: new Intl.ListFormat(lang).format(parts) });
      }
      if (category === 'not_found') {
        explanation = status === 404 || status === 410 ? interpolate(dynamic.notFoundHttp, { status }) : dynamic.notFoundNoHttp;
      } else if (category === 'server_error' && Number.isInteger(status)) {
        explanation = interpolate(dynamic.serverErrorHttp, { status });
      }
      return { title, explanation, nextStep };
    }
    const en = textLang(lang) === 'en';
    const table = en ? CATEGORY_TEXT_EN : CATEGORY_TEXT;
    const t = table[category] || table.unknown;
    let explanation = t[1];
    const counts = category === 'not_archived' ? missingCounts(code) : null;
    if (counts && counts.photos + counts.videos > 0) {
      const ruPhotos = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'изображение' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'изображения' : 'изображений');
      const parts = [];
      if (counts.photos) parts.push(en ? `${counts.photos} full-resolution image${counts.photos === 1 ? '' : 's'}` : `${counts.photos} ${ruPhotos(counts.photos)} в полном размере`);
      if (counts.videos) parts.push(en ? `${counts.videos} video${counts.videos === 1 ? '' : 's'}` : `${counts.videos} видео`);
      explanation += en ? ` The site reports missing: ${parts.join(', ')}.` : ` Сайт сообщает, что отсутствуют: ${parts.join(', ')}.`;
    }
    // The HTTP claim is made only from an observed status, never from the category alone.
    if (category === 'not_found') {
      explanation = status === 404 || status === 410
        ? (en ? `The server answered HTTP ${status}: the file is missing.` : `Сервер ответил HTTP ${status}: файл отсутствует.`)
        : (en ? 'No suitable media was found; no HTTP status was observed.' : 'Подходящее медиа не найдено; HTTP-статус не наблюдался.');
    } else if (category === 'conversion_failed' && code === 'SEEK_TIMEOUT') {
      explanation = en ? 'Reading a frame from the downloaded video took too long.' : 'Чтение кадра из загруженного видео заняло слишком много времени.';
    } else if (category === 'server_error' && Number.isInteger(status)) {
      explanation = en ? `The server answered the file request with HTTP error ${status}.` : `Сервер ответил ошибкой HTTP ${status} на запрос файла.`;
    }
    return { title: t[0], explanation, nextStep: t[2] };
  }

  // ---------------------------------------------------------------------------
  // Display
  // ---------------------------------------------------------------------------

  const LOCALIZED_FEEDBACK = {
    "ja": {
      "display": {
        "states": {
          "resolving": "ソースを検索中",
          "converting": "変換中",
          "saving": "保存中",
          "complete": "保存しました",
          "interrupted": "ダウンロードが中断されました",
          "cancelled": "キャンセルされました",
          "failed": "保存できませんでした"
        },
        "types": {
          "pic": "画像",
          "video": "動画",
          "gif": "GIF",
          "unknown": "種類不明"
        },
        "expected": {
          "image": "画像",
          "video": "動画",
          "gif": "GIF",
          "unknown": "不明"
        },
        "stages": {
          "resolve": "ソースを検索中",
          "verify": "内容を確認中",
          "convert": "変換",
          "save": "保存を開始しています",
          "download": "ファイルをダウンロード中"
        },
        "units": [
          "B",
          "KiB",
          "MiB"
        ],
        "decimal": ".",
        "typeUnknown": "種類不明",
        "converted": "変換で生成、形式を確認済み",
        "verified": "種類を確認済み",
        "hinted": "ファイル名から判定、種類は未確認",
        "sizeUnknown": "サイズ不明",
        "measured": "実測",
        "estimated": "ヘッダーから推定",
        "stageUnknown": "不明",
        "siteUnknown": "不明なサイト",
        "resource": "サイト",
        "result": "結果",
        "expectedLine": "予想: {expected}（未確認）",
        "conversionDone": "変換: MP4 → GIF 完了",
        "conversion": "変換: MP4 → GIF",
        "durationLimit": "変換: 未実行 — アニメーションは {duration} 秒続き、GIF の上限（{limit} 秒）を超えています。元の MP4 動画を保存しました",
        "sizeLimit": "変換: GIF のサイズ上限を超えました。元の MP4 動画を保存しました",
        "fallback": "ソースリンクから保存しました。形式と元の状態は未確認です",
        "size": "サイズ",
        "frames": "GIF フレーム: {count}（エンコード時に計測）",
        "stage": "段階",
        "httpStatus": "HTTP ステータス",
        "notObserved": "未確認",
        "code": "コード",
        "chromeCode": "Chrome コード"
      },
      "categories": {
        "not_found": [
          "ファイルが見つかりません",
          "適切なメディアが見つかりませんでした。",
          "投稿をもう一度開いてください。メディアが削除されたか、リンクが古くなっている可能性があります。"
        ],
        "server_error": [
          "サーバーエラー",
          "サーバーがファイル要求にエラーで応答しました。",
          "後でもう一度保存してください。"
        ],
        "auth": [
          "アクセスが必要です",
          "サーバーがアクセスを拒否しました（サインインまたは権限）。",
          "このブラウザでサイトにサインインして、もう一度保存してください。"
        ],
        "rate_limited": [
          "リクエストが多すぎます",
          "サイトが一時的にリクエストを制限しています。",
          "少し待ってから、もう一度保存してください。"
        ],
        "network": [
          "ネットワークエラー",
          "接続が中断されたか、タイムアウトしました。",
          "接続を確認して、もう一度保存してください。"
        ],
        "invalid_content": [
          "無効なコンテンツ",
          "サーバーは、検証済みの画像または動画形式でファイルを返しませんでした。",
          "ページ上でメディアを開き、そこから保存してください。"
        ],
        "ambiguous_ownership": [
          "選択したメディアを特定できません",
          "選択した要素を投稿またはプレーヤーに確実に関連付けられません。",
          "目的のメディアを直接右クリックしてください。"
        ],
        "conversion_failed": [
          "GIF に変換できませんでした",
          "アニメーションの変換が完了しませんでした。",
          "もう一度保存してください。エラーが繰り返される場合は、レポートをコピーしてください。"
        ],
        "download_interrupted": [
          "ダウンロードが中断されました",
          "ブラウザがファイルのダウンロードを停止しました。",
          "ディスクの空き容量とフォルダーの権限を確認してから、もう一度保存してください。"
        ],
        "unsupported_source": [
          "ソースがサポートされていません",
          "このプレーヤーで利用できるサポート対象のファイルはありません。別々のトラックや、サポートされていないストリームを使用している可能性があります。",
          "別の動画またはソースを試してください。"
        ],
        "not_archived": [
          "元ファイルがインポートされていません",
          "この投稿の一部の元ファイルはサイトにインポートされていません。これらのファイルはダウンロードできません。",
          "代わりにプレビューが保存されたわけではありません。サイトが投稿をインポートしてから、もう一度お試しください。"
        ],
        "unresolved": [
          "メディアを特定できませんでした",
          "選択した要素に利用可能なソースが見つかりませんでした。",
          "画像または動画を直接右クリックしてください。"
        ],
        "worker_restarted": [
          "再起動により中断されました",
          "ファイルが保存される前に、拡張機能のバックグラウンドプロセスが再起動しました。",
          "もう一度保存してください。"
        ],
        "outcome_unknown": [
          "結果は不明です",
          "ブラウザのダウンロード記録を利用できないため、保存されたファイルを確認できません。",
          "ダウンロードフォルダを確認し、必要に応じてもう一度保存してください。"
        ],
        "cancelled": [
          "保存はキャンセルされました",
          "ダウンロードはユーザーによってキャンセルされました。",
          ""
        ],
        "unknown": [
          "理由は特定できませんでした",
          "拡張機能は、エラーの原因に関する十分な情報を受け取っていません。",
          "もう一度保存してください。エラーが繰り返される場合は、レポートをコピーしてください。"
        ]
      },
      "dynamic": {
        "missingPhotos": [
          "フル解像度の画像{count}枚",
          "フル解像度の画像{count}枚"
        ],
        "missingVideos": [
          "動画{count}本",
          "動画{count}本"
        ],
        "missingList": "サイトから、{list}が不足していると報告されています。",
        "notFoundHttp": "サーバーがHTTP {status}を返しました: ファイルが見つかりません。",
        "notFoundNoHttp": "適切なメディアが見つかりませんでした。HTTPステータスは確認されていません。",
        "serverErrorHttp": "サーバーはファイル要求に対してHTTPエラー {status}を返しました。"
      }
    },
    "zh-CN": {
      "display": {
        "states": {
          "resolving": "正在查找来源",
          "converting": "正在转换",
          "saving": "正在保存",
          "complete": "已保存",
          "interrupted": "下载已中断",
          "cancelled": "已取消",
          "failed": "无法保存"
        },
        "types": {
          "pic": "图片",
          "video": "视频",
          "gif": "GIF",
          "unknown": "类型未知"
        },
        "expected": {
          "image": "图片",
          "video": "视频",
          "gif": "GIF",
          "unknown": "未知"
        },
        "stages": {
          "resolve": "正在查找来源",
          "verify": "正在检查内容",
          "convert": "转换",
          "save": "正在启动保存",
          "download": "正在下载文件"
        },
        "units": [
          "B",
          "KiB",
          "MiB"
        ],
        "decimal": ".",
        "typeUnknown": "类型未知",
        "converted": "由转换生成，格式已验证",
        "verified": "类型已验证",
        "hinted": "来自文件名，类型未验证",
        "sizeUnknown": "大小未知",
        "measured": "已测量",
        "estimated": "根据响应头估算",
        "stageUnknown": "未知",
        "siteUnknown": "未知站点",
        "resource": "站点",
        "result": "结果",
        "expectedLine": "预期：{expected}（未确认）",
        "conversionDone": "转换：MP4 → GIF 已完成",
        "conversion": "转换：MP4 → GIF",
        "durationLimit": "转换：未完成 — 动画时长为 {duration} s，超过 GIF 限制（{limit} s）；源 MP4 视频已保存",
        "sizeLimit": "转换：已超出 GIF 的大小限制；源 MP4 视频已保存",
        "fallback": "从源链接保存；格式和原始状态未验证",
        "size": "大小",
        "frames": "GIF 帧数：{count}（编码时测量）",
        "stage": "阶段",
        "httpStatus": "HTTP 状态",
        "notObserved": "未观察到",
        "code": "代码",
        "chromeCode": "Chrome 代码"
      },
      "categories": {
        "not_found": [
          "找不到文件",
          "未找到合适的媒体。",
          "请重新打开帖子：媒体可能已被移除，或者链接可能已失效。"
        ],
        "server_error": [
          "服务器错误",
          "服务器在响应文件请求时返回了错误。",
          "请稍后重试保存。"
        ],
        "auth": [
          "需要访问权限",
          "服务器拒绝了访问（登录或权限问题）。",
          "请在此浏览器中登录该网站，然后重新保存。"
        ],
        "rate_limited": [
          "请求过多",
          "网站暂时限制了请求。",
          "请稍等片刻，然后重新保存。"
        ],
        "network": [
          "网络错误",
          "连接已中断或超时。",
          "请检查连接，然后重新保存。"
        ],
        "invalid_content": [
          "内容无效",
          "服务器未返回经过验证的图片或视频格式文件。",
          "请在页面上打开该媒体，然后从那里保存。"
        ],
        "ambiguous_ownership": [
          "所选媒体不明确",
          "无法可靠地将所选元素关联到帖子或播放器。",
          "请直接右键点击所需的媒体。"
        ],
        "conversion_failed": [
          "无法转换为 GIF",
          "动画转换未完成。",
          "请重新保存；如果错误再次出现，请复制报告。"
        ],
        "download_interrupted": [
          "下载已中断",
          "浏览器已停止下载该文件。",
          "请检查磁盘空间和文件夹权限，然后重新保存。"
        ],
        "unsupported_source": [
          "不支持此来源",
          "此播放器没有可用的受支持文件。它可能使用单独的音视频轨或不支持的流。",
          "请尝试其他视频或来源。"
        ],
        "not_archived": [
          "原始文件未导入",
          "该帖子的一些原始文件尚未被网站导入。这些文件无法下载。",
          "未保存预览文件来替代这些文件。请在网站导入该帖子后重试。"
        ],
        "unresolved": [
          "无法确定媒体",
          "未找到所选元素的可用来源。",
          "请直接右键点击图片或视频。"
        ],
        "worker_restarted": [
          "因重启而中断",
          "文件保存前，扩展程序的后台进程已重启。",
          "请再次保存。"
        ],
        "outcome_unknown": [
          "结果未知",
          "浏览器下载记录不可用，因此无法确认已保存的文件。",
          "请检查下载文件夹；如有需要，请再次保存。"
        ],
        "cancelled": [
          "保存已取消",
          "下载已被用户取消。",
          ""
        ],
        "unknown": [
          "原因未确定",
          "扩展程序未收到关于错误原因的足够信息。",
          "请再次保存；如果错误再次出现，请复制报告。"
        ]
      },
      "dynamic": {
        "missingPhotos": [
          "{count} 张全分辨率图片",
          "{count} 张全分辨率图片"
        ],
        "missingVideos": [
          "{count} 个视频",
          "{count} 个视频"
        ],
        "missingList": "网站报告缺失：{list}。",
        "notFoundHttp": "服务器返回 HTTP {status}：文件缺失。",
        "notFoundNoHttp": "未找到合适的媒体；未观察到 HTTP 状态。",
        "serverErrorHttp": "服务器对文件请求返回 HTTP 错误 {status}。"
      }
    },
    "ko": {
      "display": {
        "states": {
          "resolving": "소스 찾는 중",
          "converting": "변환 중",
          "saving": "저장 중",
          "complete": "저장됨",
          "interrupted": "다운로드 중단됨",
          "cancelled": "취소됨",
          "failed": "저장할 수 없음"
        },
        "types": {
          "pic": "이미지",
          "video": "동영상",
          "gif": "GIF",
          "unknown": "유형 알 수 없음"
        },
        "expected": {
          "image": "이미지",
          "video": "동영상",
          "gif": "GIF",
          "unknown": "알 수 없음"
        },
        "stages": {
          "resolve": "소스 찾는 중",
          "verify": "콘텐츠 확인 중",
          "convert": "변환",
          "save": "저장 시작 중",
          "download": "파일 다운로드 중"
        },
        "units": [
          "B",
          "KiB",
          "MiB"
        ],
        "decimal": ".",
        "typeUnknown": "유형 알 수 없음",
        "converted": "변환으로 생성됨, 형식 확인됨",
        "verified": "유형 확인됨",
        "hinted": "파일 이름 기준, 유형 미확인",
        "sizeUnknown": "크기 알 수 없음",
        "measured": "측정됨",
        "estimated": "헤더에서 추정",
        "stageUnknown": "알 수 없음",
        "siteUnknown": "알 수 없는 사이트",
        "resource": "사이트",
        "result": "결과",
        "expectedLine": "예상: {expected} (확인되지 않음)",
        "conversionDone": "변환: MP4 → GIF 완료",
        "conversion": "변환: MP4 → GIF",
        "durationLimit": "변환: 완료되지 않음 — 애니메이션 길이가 {duration}초로 GIF 제한({limit}초)을 초과함; 원본 MP4 동영상 저장됨",
        "sizeLimit": "변환: GIF 크기 제한을 초과함; 원본 MP4 동영상 저장됨",
        "fallback": "소스 링크에서 저장됨; 형식과 원본 상태는 확인되지 않음",
        "size": "크기",
        "frames": "GIF 프레임: {count} (인코딩 중 측정됨)",
        "stage": "단계",
        "httpStatus": "HTTP 상태",
        "notObserved": "관찰되지 않음",
        "code": "코드",
        "chromeCode": "Chrome 코드"
      },
      "categories": {
        "not_found": [
          "파일을 찾을 수 없음",
          "적합한 미디어를 찾지 못했습니다.",
          "게시물을 다시 여세요: 미디어가 삭제되었거나 링크가 오래되었을 수 있습니다."
        ],
        "server_error": [
          "서버 오류",
          "서버가 파일 요청에 오류로 응답했습니다.",
          "나중에 다시 저장해 보세요."
        ],
        "auth": [
          "접근 권한 필요",
          "서버가 접근을 거부했습니다(로그인 또는 권한).",
          "이 브라우저에서 사이트에 로그인한 후 다시 저장하세요."
        ],
        "rate_limited": [
          "요청이 너무 많음",
          "사이트가 일시적으로 요청을 제한했습니다.",
          "잠시 기다렸다가 다시 저장하세요."
        ],
        "network": [
          "네트워크 오류",
          "연결이 중단되었거나 시간 초과되었습니다.",
          "연결을 확인하고 다시 저장하세요."
        ],
        "invalid_content": [
          "유효하지 않은 콘텐츠",
          "서버가 확인된 이미지 또는 동영상 형식의 파일을 반환하지 않았습니다.",
          "페이지에서 미디어를 열고 거기서 저장하세요."
        ],
        "ambiguous_ownership": [
          "선택한 미디어가 불분명함",
          "선택한 요소를 게시물이나 플레이어에 확실히 연결할 수 없습니다.",
          "원하는 미디어를 직접 마우스 오른쪽 버튼으로 클릭하세요."
        ],
        "conversion_failed": [
          "GIF로 변환할 수 없음",
          "애니메이션 변환이 완료되지 않았습니다.",
          "다시 저장하세요. 오류가 반복되면 보고서를 복사하세요."
        ],
        "download_interrupted": [
          "다운로드 중단됨",
          "브라우저가 파일 다운로드를 중지했습니다.",
          "디스크 공간과 폴더 권한을 확인한 후 다시 저장하세요."
        ],
        "unsupported_source": [
          "지원되지 않는 소스",
          "이 플레이어에 사용할 수 있는 지원되는 파일이 없습니다. 별도 트랙이나 지원되지 않는 스트림을 사용할 수 있습니다.",
          "다른 동영상이나 소스를 사용해 보세요."
        ],
        "not_archived": [
          "원본을 가져오지 않음",
          "이 게시물의 일부 원본 파일은 사이트에 가져와지지 않았습니다. 해당 파일은 다운로드할 수 없습니다.",
          "미리보기가 그 자리에 저장되지 않았습니다. 사이트에서 게시물을 가져온 후 다시 시도하세요."
        ],
        "unresolved": [
          "미디어를 판별할 수 없음",
          "선택한 요소에 사용할 수 있는 소스를 찾지 못했습니다.",
          "이미지나 동영상을 직접 마우스 오른쪽 버튼으로 클릭하세요."
        ],
        "worker_restarted": [
          "재시작으로 인해 중단됨",
          "확장 프로그램의 백그라운드 프로세스가 파일을 저장하기 전에 다시 시작되었습니다.",
          "다시 저장하세요."
        ],
        "outcome_unknown": [
          "결과 알 수 없음",
          "브라우저 다운로드 기록을 사용할 수 없어 저장된 파일을 확인할 수 없습니다.",
          "다운로드 폴더를 확인하고 필요하면 다시 저장하세요."
        ],
        "cancelled": [
          "저장 취소됨",
          "사용자가 다운로드를 취소했습니다.",
          ""
        ],
        "unknown": [
          "이유가 확인되지 않음",
          "확장 프로그램이 오류 원인에 대한 충분한 정보를 받지 못했습니다.",
          "다시 저장하세요. 오류가 반복되면 보고서를 복사하세요."
        ]
      },
      "dynamic": {
        "missingPhotos": [
          "원본 해상도 이미지 {count}개",
          "원본 해상도 이미지 {count}개"
        ],
        "missingVideos": [
          "동영상 {count}개",
          "동영상 {count}개"
        ],
        "missingList": "사이트에서 누락된 항목을 보고합니다: {list}.",
        "notFoundHttp": "서버가 HTTP {status}로 응답했습니다: 파일이 없습니다.",
        "notFoundNoHttp": "적합한 미디어를 찾지 못했으며 HTTP 상태는 확인되지 않았습니다.",
        "serverErrorHttp": "서버가 파일 요청에 HTTP 오류 {status}로 응답했습니다."
      }
    },
    "es": {
      "display": {
        "states": {
          "resolving": "Buscando la fuente",
          "converting": "Convirtiendo",
          "saving": "Guardando",
          "complete": "Guardado",
          "interrupted": "Descarga interrumpida",
          "cancelled": "Cancelado",
          "failed": "No se pudo guardar"
        },
        "types": {
          "pic": "imagen",
          "video": "vídeo",
          "gif": "GIF",
          "unknown": "tipo desconocido"
        },
        "expected": {
          "image": "imagen",
          "video": "vídeo",
          "gif": "GIF",
          "unknown": "desconocido"
        },
        "stages": {
          "resolve": "buscando la fuente",
          "verify": "comprobando el contenido",
          "convert": "conversión",
          "save": "iniciando el guardado",
          "download": "descargando el archivo"
        },
        "units": [
          "B",
          "KiB",
          "MiB"
        ],
        "decimal": ",",
        "typeUnknown": "tipo desconocido",
        "converted": "generado mediante conversión, formato verificado",
        "verified": "tipo verificado",
        "hinted": "a partir del nombre del archivo, tipo no verificado",
        "sizeUnknown": "tamaño desconocido",
        "measured": "medido",
        "estimated": "estimación a partir de las cabeceras",
        "stageUnknown": "desconocido",
        "siteUnknown": "sitio desconocido",
        "resource": "Sitio",
        "result": "Resultado",
        "expectedLine": "Esperado: {expected} (sin confirmar)",
        "conversionDone": "Conversión: MP4 → GIF completada",
        "conversion": "Conversión: MP4 → GIF",
        "durationLimit": "Conversión: no completada — la animación dura {duration} s, lo que supera el límite de GIF ({limit} s); se guardó el vídeo MP4 de origen",
        "sizeLimit": "Conversión: se superó el límite de tamaño para GIF; se guardó el vídeo MP4 de origen",
        "fallback": "Guardado desde el enlace de origen; no se verificaron el formato ni el estado original",
        "size": "Tamaño",
        "frames": "Fotogramas GIF: {count} (medidos durante la codificación)",
        "stage": "Etapa",
        "httpStatus": "Estado HTTP",
        "notObserved": "no observado",
        "code": "Código",
        "chromeCode": "Código de Chrome"
      },
      "categories": {
        "not_found": [
          "Archivo no encontrado",
          "No se encontró ningún contenido multimedia adecuado.",
          "Vuelve a abrir la publicación: es posible que se haya eliminado el contenido multimedia o que el enlace esté desactualizado."
        ],
        "server_error": [
          "Error del servidor",
          "El servidor respondió a la solicitud del archivo con un error.",
          "Intenta guardar de nuevo más tarde."
        ],
        "auth": [
          "Acceso requerido",
          "El servidor denegó el acceso (inicio de sesión o permisos).",
          "Inicia sesión en el sitio en este navegador y vuelve a guardar."
        ],
        "rate_limited": [
          "Demasiadas solicitudes",
          "El sitio limitó temporalmente las solicitudes.",
          "Espera un poco y vuelve a guardar."
        ],
        "network": [
          "Error de red",
          "La conexión se interrumpió o se agotó el tiempo de espera.",
          "Comprueba la conexión y vuelve a guardar."
        ],
        "invalid_content": [
          "Contenido no válido",
          "El servidor no devolvió un archivo en un formato de imagen o vídeo verificado.",
          "Abre el contenido multimedia en la página y guárdalo desde allí."
        ],
        "ambiguous_ownership": [
          "El contenido multimedia seleccionado no está claro",
          "El elemento seleccionado no se puede vincular de forma fiable a una publicación o un reproductor.",
          "Haz clic derecho directamente sobre el contenido multimedia que quieras."
        ],
        "conversion_failed": [
          "No se pudo convertir a GIF",
          "La conversión de la animación no finalizó.",
          "Vuelve a guardar; si el error se repite, copia el informe."
        ],
        "download_interrupted": [
          "Descarga interrumpida",
          "El navegador detuvo la descarga del archivo.",
          "Comprueba el espacio en disco y los permisos de la carpeta, y vuelve a guardar."
        ],
        "unsupported_source": [
          "Fuente no compatible",
          "No hay ningún archivo compatible disponible para este reproductor. Puede que utilice pistas separadas o una transmisión no compatible.",
          "Prueba con otro vídeo u otra fuente."
        ],
        "not_archived": [
          "Original no importado",
          "El sitio no ha importado algunos archivos originales de esta publicación. Esos archivos no están disponibles para descargar.",
          "La vista previa no se guardó en su lugar. Inténtalo de nuevo después de que el sitio importe la publicación."
        ],
        "unresolved": [
          "No se pudo determinar el contenido multimedia",
          "No se encontró ninguna fuente disponible para el elemento seleccionado.",
          "Haz clic derecho directamente sobre la imagen o el vídeo."
        ],
        "worker_restarted": [
          "Interrumpido por un reinicio",
          "El proceso en segundo plano de la extensión se reinició antes de que se guardara el archivo.",
          "Vuelve a guardar."
        ],
        "outcome_unknown": [
          "Resultado desconocido",
          "El registro de descargas del navegador no está disponible, por lo que no se puede confirmar el archivo guardado.",
          "Revisa la carpeta de descargas; vuelve a guardar si es necesario."
        ],
        "cancelled": [
          "Guardado cancelado",
          "El usuario canceló la descarga.",
          ""
        ],
        "unknown": [
          "Motivo no determinado",
          "La extensión no recibió suficiente información sobre la causa del error.",
          "Vuelve a guardar; si el error se repite, copia el informe."
        ]
      },
      "dynamic": {
        "missingPhotos": [
          "{count} imagen de resolución completa",
          "{count} imágenes de resolución completa"
        ],
        "missingVideos": [
          "{count} vídeo",
          "{count} vídeos"
        ],
        "missingList": "El sitio indica que faltan: {list}.",
        "notFoundHttp": "El servidor respondió con HTTP {status}: falta el archivo.",
        "notFoundNoHttp": "No se encontró contenido multimedia adecuado; no se observó ningún estado HTTP.",
        "serverErrorHttp": "El servidor respondió a la solicitud del archivo con el error HTTP {status}."
      }
    },
    "pt-BR": {
      "display": {
        "states": {
          "resolving": "Localizando a fonte",
          "converting": "Convertendo",
          "saving": "Salvando",
          "complete": "Salvo",
          "interrupted": "Download interrompido",
          "cancelled": "Cancelado",
          "failed": "Não foi possível salvar"
        },
        "types": {
          "pic": "imagem",
          "video": "vídeo",
          "gif": "GIF",
          "unknown": "tipo desconhecido"
        },
        "expected": {
          "image": "imagem",
          "video": "vídeo",
          "gif": "GIF",
          "unknown": "desconhecido"
        },
        "stages": {
          "resolve": "localizando a fonte",
          "verify": "verificando o conteúdo",
          "convert": "conversão",
          "save": "iniciando o salvamento",
          "download": "baixando o arquivo"
        },
        "units": [
          "B",
          "KiB",
          "MiB"
        ],
        "decimal": ",",
        "typeUnknown": "tipo desconhecido",
        "converted": "produzido pela conversão, formato verificado",
        "verified": "tipo verificado",
        "hinted": "do nome do arquivo, tipo não verificado",
        "sizeUnknown": "tamanho desconhecido",
        "measured": "medido",
        "estimated": "estimativa a partir dos cabeçalhos",
        "stageUnknown": "desconhecido",
        "siteUnknown": "site desconhecido",
        "resource": "Site",
        "result": "Resultado",
        "expectedLine": "Esperado: {expected} (não confirmado)",
        "conversionDone": "Conversão: MP4 → GIF concluída",
        "conversion": "Conversão: MP4 → GIF",
        "durationLimit": "Conversão: não concluída — a animação dura {duration} s, acima do limite do GIF ({limit} s); o vídeo MP4 de origem foi salvo",
        "sizeLimit": "Conversão: o limite de tamanho para GIF foi excedido; o vídeo MP4 de origem foi salvo",
        "fallback": "Salvo a partir do link de origem; o formato e o status original não foram verificados",
        "size": "Tamanho",
        "frames": "Quadros do GIF: {count} (medidos durante a codificação)",
        "stage": "Etapa",
        "httpStatus": "Status HTTP",
        "notObserved": "não observado",
        "code": "Código",
        "chromeCode": "Código do Chrome"
      },
      "categories": {
        "not_found": [
          "Arquivo não encontrado",
          "Nenhuma mídia adequada foi encontrada.",
          "Abra a publicação novamente: a mídia pode ter sido removida ou o link pode estar desatualizado."
        ],
        "server_error": [
          "Erro no servidor",
          "O servidor respondeu à solicitação do arquivo com um erro.",
          "Tente salvar novamente mais tarde."
        ],
        "auth": [
          "Acesso necessário",
          "O servidor recusou o acesso (login ou permissões).",
          "Faça login no site neste navegador e salve novamente."
        ],
        "rate_limited": [
          "Muitas solicitações",
          "O site limitou temporariamente as solicitações.",
          "Aguarde um pouco e salve novamente."
        ],
        "network": [
          "Erro de rede",
          "A conexão foi interrompida ou atingiu o tempo limite.",
          "Verifique a conexão e salve novamente."
        ],
        "invalid_content": [
          "Conteúdo inválido",
          "O servidor não retornou um arquivo em um formato de imagem ou vídeo verificado.",
          "Abra a mídia na página e salve-a de lá."
        ],
        "ambiguous_ownership": [
          "Mídia selecionada indefinida",
          "O elemento selecionado não pode ser vinculado de forma confiável a uma publicação ou player.",
          "Clique com o botão direito diretamente na mídia desejada."
        ],
        "conversion_failed": [
          "Não foi possível converter para GIF",
          "A conversão da animação não foi concluída.",
          "Salve novamente; se o erro se repetir, copie o relatório."
        ],
        "download_interrupted": [
          "Download interrompido",
          "O navegador parou de baixar o arquivo.",
          "Verifique o espaço em disco e as permissões da pasta e salve novamente."
        ],
        "unsupported_source": [
          "Fonte não suportada",
          "Nenhum arquivo compatível está disponível para este player. Ele pode usar faixas separadas ou um stream não suportado.",
          "Tente outro vídeo ou fonte."
        ],
        "not_archived": [
          "Original não importado",
          "Alguns arquivos originais desta publicação não foram importados pelo site. Esses arquivos não estão disponíveis para download.",
          "A prévia não foi salva no lugar deles. Tente novamente depois que o site importar a publicação."
        ],
        "unresolved": [
          "Não foi possível determinar a mídia",
          "Nenhuma fonte disponível foi encontrada para o elemento selecionado.",
          "Clique com o botão direito diretamente na imagem ou no vídeo."
        ],
        "worker_restarted": [
          "Interrompido por uma reinicialização",
          "O processo em segundo plano da extensão foi reiniciado antes que o arquivo fosse salvo.",
          "Salve novamente."
        ],
        "outcome_unknown": [
          "Resultado desconhecido",
          "O registro de download do navegador não está disponível, portanto não é possível confirmar o arquivo salvo.",
          "Verifique a pasta de downloads; salve novamente se necessário."
        ],
        "cancelled": [
          "Salvamento cancelado",
          "O download foi cancelado pelo usuário.",
          ""
        ],
        "unknown": [
          "Motivo não determinado",
          "A extensão não recebeu informações suficientes sobre a causa do erro.",
          "Salve novamente; se o erro se repetir, copie o relatório."
        ]
      },
      "dynamic": {
        "missingPhotos": [
          "{count} imagem em resolução máxima",
          "{count} imagens em resolução máxima"
        ],
        "missingVideos": [
          "{count} vídeo",
          "{count} vídeos"
        ],
        "missingList": "O site informa que faltam: {list}.",
        "notFoundHttp": "O servidor respondeu HTTP {status}: o arquivo está ausente.",
        "notFoundNoHttp": "Não foi encontrada nenhuma mídia adequada; nenhum status HTTP foi observado.",
        "serverErrorHttp": "O servidor respondeu à solicitação do arquivo com erro HTTP {status}."
      }
    }
  };
  const DISPLAY = Object.freeze({
    ...Object.fromEntries(Object.entries(LOCALIZED_FEEDBACK).map(([lang, { display }]) => [lang, {
      ...display,
      expectedLine: expected => interpolate(display.expectedLine, { expected }),
      durationLimit: (duration, limit) => interpolate(display.durationLimit, { duration, limit }),
      frames: count => interpolate(display.frames, { count })
    }])),
    ru: Object.freeze({
      states: Object.freeze({ resolving: 'Поиск источника', converting: 'Конвертация', saving: 'Сохранение', complete: 'Сохранено', interrupted: 'Загрузка прервана', cancelled: 'Отменено', failed: 'Не удалось сохранить' }),
      types: Object.freeze({ pic: 'изображение', video: 'видео', gif: 'GIF', unknown: 'тип неизвестен' }),
      expected: Object.freeze({ image: 'изображение', video: 'видео', gif: 'GIF', unknown: 'неизвестно' }),
      stages: Object.freeze({ resolve: 'определение источника', verify: 'проверка содержимого', convert: 'конвертация', save: 'запуск сохранения', download: 'загрузка файла' }),
      units: ['Б', 'КиБ', 'МиБ'], decimal: ',',
      typeUnknown: 'тип неизвестен', converted: 'получен конвертацией, формат подтверждён', verified: 'тип подтверждён', hinted: 'по имени файла, тип не подтверждён',
      sizeUnknown: 'размер неизвестен', measured: 'измерено', estimated: 'оценка по заголовкам', stageUnknown: 'неизвестен', siteUnknown: 'сайт неизвестен',
      resource: 'Сайт', result: 'Результат', expectedLine: (x) => `Ожидался: ${x} (не подтверждено)`,
      conversionDone: 'Конвертация: MP4 → GIF выполнена', conversion: 'Конвертация: MP4 → GIF',
      durationLimit: (d, l) => `Конвертация: не выполнена — длительность анимации ${d} с больше лимита GIF (${l} с); сохранено исходное видео MP4`,
      sizeLimit: 'Конвертация: превышен лимит размера для GIF; сохранено исходное видео MP4',
      fallback: 'Сохранён файл по исходной ссылке: формат и статус оригинала не подтверждены', size: 'Размер', frames: (n) => `Кадров в GIF: ${n} (измерено при кодировании)`,
      stage: 'Этап', httpStatus: 'HTTP-статус', notObserved: 'не наблюдался', code: 'Код', chromeCode: 'Код Chrome'
    }),
    en: Object.freeze({
      states: Object.freeze({ resolving: 'Finding source', converting: 'Converting', saving: 'Saving', complete: 'Saved', interrupted: 'Download interrupted', cancelled: 'Cancelled', failed: 'Could not save' }),
      types: Object.freeze({ pic: 'image', video: 'video', gif: 'GIF', unknown: 'type unknown' }),
      expected: Object.freeze({ image: 'image', video: 'video', gif: 'GIF', unknown: 'unknown' }),
      stages: Object.freeze({ resolve: 'finding the source', verify: 'checking the content', convert: 'conversion', save: 'starting the save', download: 'downloading the file' }),
      units: ['B', 'KiB', 'MiB'], decimal: '.',
      typeUnknown: 'type unknown', converted: 'produced by conversion, format verified', verified: 'type verified', hinted: 'from the file name, type not verified',
      sizeUnknown: 'size unknown', measured: 'measured', estimated: 'estimate from headers', stageUnknown: 'unknown', siteUnknown: 'unknown site',
      resource: 'Site', result: 'Result', expectedLine: (x) => `Expected: ${x} (not confirmed)`,
      conversionDone: 'Conversion: MP4 → GIF done', conversion: 'Conversion: MP4 → GIF',
      durationLimit: (d, l) => `Conversion: not done — the animation lasts ${d} s, above the GIF limit (${l} s); the source MP4 video was saved`,
      sizeLimit: 'Conversion: the size limit for GIF was exceeded; the source MP4 video was saved',
      fallback: 'Saved from the source link; format and original status were not verified', size: 'Size', frames: (n) => `GIF frames: ${n} (measured while encoding)`,
      stage: 'Stage', httpStatus: 'HTTP status', notObserved: 'not observed', code: 'Code', chromeCode: 'Chrome code'
    })
  });

  function formatSize(bytes, lang) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
    const d = DISPLAY[textLang(lang)];
    if (bytes < 1024) return `${Math.round(bytes)} ${d.units[0]}`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} ${d.units[1]}`.replace('.', d.decimal);
    return `${(bytes / (1024 * 1024)).toFixed(1)} ${d.units[2]}`.replace('.', d.decimal);
  }

  function describeType(output, lang) {
    const d = DISPLAY[textLang(lang)];
    const type = d.types[output.type] || d.types.unknown;
    const ext = output.ext ? ` ${output.ext}` : '';
    if (output.type === 'unknown') return d.typeUnknown;
    if (output.evidence === 'converted_output') return `${type}${ext} (${d.converted})`;
    if (output.evidence === 'verified_mime') return `${type}${ext} (${d.verified}${output.mime ? ': ' + output.mime : ''})`;
    return `${type}${ext} (${d.hinted})`;
  }

  function describeSize(output, lang) {
    const d = DISPLAY[textLang(lang)];
    if (output.sizeBytes === null) return d.sizeUnknown;
    const label = formatSize(output.sizeBytes, lang);
    return output.sizeKind === 'measured' ? `${label} (${d.measured})` : `≈ ${label} (${d.estimated})`;
  }

  function stageLabel(stage, lang) {
    const d = DISPLAY[textLang(lang)];
    return d.stages[stage] || d.stageUnknown;
  }

  function siteLabel(site) {
    return site === 'x' ? 'x.com' : site;
  }

  /** Human-readable summary of a record for notifications and the UI (Russian by default). Unknown stays unknown. */
  function summarize(record, lang) {
    const r = record;
    const d = DISPLAY[textLang(lang)];
    const lines = [];
    const site = siteLabel(r.site || r.sourceHost || r.pageHost || d.siteUnknown);
    lines.push(`${d.resource}: ${site}`);
    if (r.state === 'complete' || r.state === 'saving' || r.output.type !== 'unknown') {
      lines.push(`${d.result}: ${describeType(r.output, lang)}`);
    } else {
      lines.push(d.expectedLine(d.expected[r.expectedType]));
    }
    if (r.conversion !== 'none') {
      lines.push(r.state === 'complete' ? d.conversionDone : d.conversion);
    }
    const limit = r.state === 'complete' || r.state === 'saving' ? durationLimitOf(r) : null;
    if (limit) {
      const fmt = (n) => String(Number.isInteger(n) ? n : Math.round(n * 10) / 10).replace('.', d.decimal);
      lines.push(d.durationLimit(fmt(limit.durationSec), fmt(limit.thresholdSec)));
    }
    if ((r.state === 'complete' || r.state === 'saving') && r.conversion === 'none' &&
        r.reason === 'animation_size_limit' && r.output.type === 'video' && r.output.mime === 'video/mp4' && r.output.evidence === 'verified_mime') {
      lines.push(d.sizeLimit);
    }
    if (r.fallback) lines.push(d.fallback);
    if (r.state === 'complete') {
      lines.push(`${d.size}: ${describeSize(r.output, lang)}`);
      if (r.output.frames !== null) lines.push(d.frames(r.output.frames));
    }
    const label = d.states[r.state] || r.state;
    const out = { state: r.state, stateLabel: label, filename: r.filename, filenameKind: r.filenameKind, lines, category: null, title: label, explanation: '', nextStep: '' };
    if (r.failure && (r.state === 'failed' || r.state === 'interrupted' || r.state === 'cancelled')) {
      const text = categoryText(r.failure.category, r.failure.status, lang, r.failure.code);
      out.category = r.failure.category;
      out.title = r.state === 'interrupted' && r.failure.category === 'download_interrupted' ? d.states.interrupted : text.title;
      out.explanation = text.explanation;
      out.nextStep = text.nextStep;
      lines.push(`${d.stage}: ${stageLabel(r.failure.stage, lang)}`);
      lines.push(`${d.httpStatus}: ${r.failure.status === null ? d.notObserved : r.failure.status}`);
      if (r.failure.code) lines.push(`${d.code}: ${r.failure.code}`);
      if (r.failure.downloadError) lines.push(`${d.chromeCode}: ${r.failure.downloadError}`);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Bug report
  // ---------------------------------------------------------------------------

  function expectedActual(r) {
    const expected = r.conversion !== 'none'
      ? 'Animation converted to a genuine GIF and saved'
      : `Selected ${r.expectedType === 'unknown' ? 'media' : r.expectedType} saved in its verified format`;
    let actual;
    if (r.state === 'complete') actual = 'Saved (download completed)';
    else if (r.state === 'cancelled') actual = 'Cancelled by the user';
    else if (r.failure) actual = `Not saved: ${r.failure.category} at stage ${r.failure.stage}`;
    else actual = `Unfinished (${r.state})`;
    return { expected, actual };
  }

  /**
   * Builds the copyable report from an allowlisted record only. `env` = { version, browser } where
   * browser is included only when the caller could read it reliably. `notes` is sanitized user text.
   */
  function buildReport(record, { notes = '', env = {}, now = Date.now() } = {}) {
    const r = sanitizeRecord(record);
    if (!r) return '';
    const f = r.failure;
    const ea = expectedActual(r);
    const line = (k, v) => `${k}: ${v === '' || v === null || v === undefined ? 'unknown' : v}`;
    const version = /^[0-9][0-9A-Za-z.\-+]{0,30}$/.test(env.version || '') ? env.version : 'unknown';
    const out = [
      'MediaLatch bug report',
      line('extension_version', version)
    ];
    if (typeof env.browser === 'string' && /^[A-Za-z][A-Za-z ._-]{0,30} [0-9][0-9.]{0,20}$/.test(env.browser)) out.push(line('browser', env.browser));
    out.push(
      line('timestamp', new Date(finiteNumber(now, 1, 1e15) || Date.now()).toISOString()),
      line('operation_created', new Date(r.createdAt).toISOString()),
      line('correlation_id', r.id),
      line('resource_site', r.site),
      line('source_host', r.sourceHost),
      line('source_extension', r.sourceExt),
      line('page_host', r.pageHost),
      line('expected_type', `${r.expectedType} (unverified)`),
      line('conversion', r.conversion),
      line('fallback_saved', r.fallback ? 'yes (unverified source URL)' : 'no'),
      line('final_state', r.state),
      line('failing_stage', f ? f.stage : (r.state === 'complete' ? 'none' : 'unknown')),
      line('category', f ? f.category : 'none'),
      line('http_status', f ? (f.status === null ? 'not observed' : f.status) : 'not applicable'),
      line('error_code', f ? f.code : ''),
      line('download_error', f ? (f.downloadError || 'not observed') : 'not applicable'),
      line('output_type', r.output.type),
      line('output_extension', r.output.ext),
      line('type_evidence', r.output.evidence),
      line('verified_mime', r.output.mime),
      line('output_size', r.output.sizeBytes === null ? '' : `${r.output.sizeBytes} bytes (${r.output.sizeKind})`),
      line('expected_outcome', ea.expected),
      line('actual_outcome', ea.actual)
    );
    const cleanNotes = sanitizeText(notes, LIMITS.notes);
    out.push(line('user_notes', cleanNotes));
    let text = out.join('\n');
    if (text.length > LIMITS.report) text = text.slice(0, LIMITS.report - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
    return text;
  }

  // ---------------------------------------------------------------------------
  // Statistics over a list of retained (terminal) records - never lifetime totals
  // ---------------------------------------------------------------------------

  /**
   * Counts outcomes, media types and measured size for the given records only. Honest by construction:
   * - outcome "unknown" = Chrome lost the download record (category outcome_unknown), not a guess;
   * - a type counts as verified only with verified_mime / converted_output evidence; a filename hint is
   *   reported separately and a missing type stays "unknown";
   * - only successful saves with a MEASURED size are summed; estimated and missing sizes are counted apart.
   */
  function computeStats(records) {
    const list = (Array.isArray(records) ? records : []).map(sanitizeRecord).filter((r) => r && isTerminal(r.state));
    const mk = () => ({ total: 0, verified: 0, hinted: 0 });
    const s = {
      total: list.length, success: 0, failed: 0, cancelled: 0, unknown: 0,
      types: { pic: mk(), video: mk(), gif: mk(), unknown: 0 },
      size: { knownBytes: 0, measuredCount: 0, estimatedCount: 0, missingCount: 0 }
    };
    for (const r of list) {
      if (r.state === 'complete') {
        s.success++;
        const t = s.types[r.output.type];
        if (t && typeof t === 'object') {
          t.total++;
          if (r.output.evidence === 'verified_mime' || r.output.evidence === 'converted_output') t.verified++;
          else if (r.output.evidence === 'filename_hint') t.hinted++;
        } else {
          s.types.unknown++;
        }
        if (r.output.sizeBytes !== null && r.output.sizeKind === 'measured') { s.size.knownBytes += r.output.sizeBytes; s.size.measuredCount++; }
        else if (r.output.sizeBytes !== null) s.size.estimatedCount++;
        else s.size.missingCount++;
      } else if (r.state === 'cancelled') {
        s.cancelled++;
      } else if (r.failure && r.failure.category === 'outcome_unknown') {
        s.unknown++;
      } else {
        s.failed++;
      }
    }
    return s;
  }

  root.ImageSaverFeedback = Object.freeze({
    SCHEMA_VERSION, STATES, TERMINAL_STATES, STAGES, LIMITS, SAFE_EXTENSIONS,
    REASONS, ANIMATION_GIF_LIMIT_SEC, normalizeReason, normalizeSeconds, durationLimitOf,
    sanitizeText, safeUrlParts, safeHost, safePostUrl, safeShareUrl, sharePostUrl, SHARE_HOSTS, authorProfileUrl, safeBasename, safeAuthorId, safeAuthor, sameAuthor, mergeAuthor, authorLabel, extensionOf, normalizeCode, normalizeStatus,
    sanitizeRecord, isTerminal, classifyFailure, categoryText, siteLabel, summarize, formatSize, buildReport, computeStats
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
