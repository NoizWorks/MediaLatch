(() => {
  const core = globalThis.__medialatchInlineCore;
  const { K, SITE, api, here, stash } = core;


  // Account metadata is local to the selected card; it never grants access to a source. A post's account is given only to that post's own media:
  // never to media inside its header (the avatar), media inside a link to an account page, media inside a comment, reply, quote or nested card
  // (with or without a profile link), or media whose nearest block naming an account does not also hold the post's own attribution; and only
  // with positive evidence that the media is the post's attachment (see below). Unknown or ambiguous stays null: the ordinary folder layout.
  const AUTHOR_SITE_OF_HOST = { 'instagram.com': 'instagram', 'tiktok.com': 'tiktok', 'vk.ru': 'vk', 'vk.com': 'vk', 'redgifs.com': 'redgifs' };
  const ACCOUNT_LINK = {
    instagram: (p) => { const m = /^\/([A-Za-z0-9._]{1,30})\/?$/.exec(p); return m && !/^(?:accounts|explore|direct|reels|stories|about|legal|p)$/i.test(m[1]) ? { site: 'instagram', id: m[1].toLowerCase(), name: m[1] } : null; },
    tiktok: (p) => { const m = /^\/@([A-Za-z0-9._]{1,24})\/?$/.exec(p); return m ? { site: 'tiktok', id: m[1].toLowerCase(), name: m[1] } : null; },
    vk: (p, a) => {
      const m = /^\/([A-Za-z][A-Za-z0-9_.]{1,31})\/?$/.exec(p);
      if (!m || /^(?:wall|photo|video|clip|album|im|feed|away|login|join|search|market)(?:\d|$)/i.test(m[1])) return null;
      const numbered = /^(id|club|public)([1-9]\d{0,11})$/.exec(m[1]);
      const label = a.cloneNode(true);
      for (const child of label.querySelectorAll('button, [role="button"], [aria-hidden="true"], script, style')) child.remove();
      return { site: 'vk', id: numbered ? (numbered[1] === 'id' ? '' : '-') + numbered[2] : m[1].toLowerCase(), name: (label.textContent || '').trim().slice(0, 64) };
    },
    redgifs: (p) => { const m = /^\/users\/([A-Za-z0-9_-]{1,32})\/?$/.exec(p); return m ? { site: 'redgifs', id: m[1].toLowerCase(), name: m[1] } : null; }
  };
  const POST_LINK = { instagram: /^\/(?:p|reel|reels)\/([A-Za-z0-9_-]{1,64})\/?$/, tiktok: /^\/@([A-Za-z0-9._]{1,24})\/(?:video|photo)\/(\d{5,30})\/?$/ };
  const HEADER = 'header, [data-testid="post-header"], .PostHeader, .post_header';
  // someone else's words inside the post: a comment, a reply, a quote or a nested card, with or without a profile link
  const FOREIGN = '[role="comment"], [data-e2e*="comment"], [data-e2e*="reply"], blockquote, q, article, [role="article"]';
  const accountRoot = el => {
    // TapTracker wraps the player; the outer single-video card owns its attribution.
    if (location.hostname === 'www.redgifs.com' && el?.closest('.GifPreview')) return el.closest('.GifPreview');
    return el?.closest('article, [data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], .GifPreview, .TapTracker');
  };
  function postAuthorOf(el, explicitRoot) {
    try {
      if (!el || !['IMG', 'VIDEO'].includes(el.tagName)) return null;
      const host = location.hostname.toLowerCase().replace(/^www\./, ''), site = AUTHOR_SITE_OF_HOST[host];
      const root = site && (explicitRoot || accountRoot(el));
      if (!root || root === el || !root.contains(el)) return null;
      const links = Array.from(root.querySelectorAll('a[href]'));
      if (links.length > 80) return null;
      const path = (a) => { try { const u = new URL(a.getAttribute('href'), location.href); return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname.toLowerCase().replace(/^www\./, '') === host ? u.pathname : ''; } catch (_) { return ''; } };
      const account = (a) => ACCOUNT_LINK[site](path(a), a);
      const unique = (values) => { const ids = new Map(values.filter(Boolean).map((v) => [v.id, v])); return ids.size === 1 ? [...ids.values()][0] : null; };
      // the post's account and the element that proves it
      let author = null, source = null;
      if (site === 'tiktok') {
        const posts = links.map((l) => ({ l, m: POST_LINK.tiktok.exec(path(l)) })).filter((x) => x.m);
        if (new Set(posts.map((x) => x.m[1].toLowerCase() + '/' + x.m[2])).size !== 1) return null;
        author = { site, id: posts[0].m[1].toLowerCase(), name: posts[0].m[1] }; source = posts[0].l;
      } else if (site === 'instagram') {
        if (root.tagName !== 'ARTICLE' || new Set(links.map((l) => POST_LINK.instagram.exec(path(l))?.[1]).filter(Boolean)).size !== 1) return null;
        source = root.querySelector('header');
        author = source && source.closest('article') === root ? unique(Array.from(source.querySelectorAll('a[href]')).map(account)) : null;
      } else if (site === 'vk') {
        source = root.querySelector('[data-testid="post-header"], .PostHeader, .post_header, h5');
        author = source ? unique(Array.from(source.querySelectorAll('a[href]')).map(account)) : null;
      } else {
        const owners = links.filter(account);
        author = unique(owners.map(account)); source = owners[0];
      }
      if (!author || !source) return null;
      // positive evidence that the media is the post's own: a TikTok/RedGIFs post is its one video; an Instagram attachment sits in a branch
      // that names nobody (no text) below the block it shares with the post header. VK keeps its own selected-post checks (authorRoot).
      if (site === 'tiktok' || site === 'redgifs') { const videos = root.querySelectorAll('video'); if (videos.length !== 1 || videos[0] !== el) return null; }
      let branch = el, joined = false;
      for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
        if (p.matches(HEADER) || p.matches(FOREIGN) || (p.tagName === 'A' && account(p))) return null;
        if (joined) continue;
        if (p.contains(source)) { joined = true; continue; }
        if (Array.from(p.querySelectorAll('a[href]')).some(account)) return null; // a block naming an account without the post's attribution
        branch = p;
      }
      if(site === 'instagram' && branch.textContent.trim())return null;
      // Optional explicit account metadata on the proven attribution only; never a media/post ID or wall owner.
      const accounts=source.matches?.('a[href]') ? [source] : Array.from(source.querySelectorAll('a[href]')).filter(a=>account(a)?.id===author.id);
      const ids=accounts.flatMap(a=>['data-user-id','data-author-id'].map(key=>a.getAttribute(key))).filter(Boolean);
      const valid=v=>typeof v==='string' && (site==='vk' ? /^-?[1-9]\d{0,11}$/.test(v) : site==='redgifs' ? /^[A-Za-z0-9_-]{1,64}$/.test(v) : /^[1-9]\d{0,29}$/.test(v));
      if(ids.length && ids.every(valid) && new Set(ids).size===1)author.userId=ids[0];
      return author;
    } catch (_) {}
    return null;
  }
  // Freeze account metadata at the actual gesture, then hand it out only for that admission.
  const accountAdmissions = new Map();
  function accountSnapshot(el) {
    try {
      const root = api.vk ? api.vk.authorRoot(el) : accountRoot(el);
      const author = root && postAuthorOf(el,root);
      return author ? {elRef:new WeakRef(el),rootRef:new WeakRef(root),href:here(),src:String(el.currentSrc || el.src || ''),author} : null;
    } catch (_) { return null; }
  }
  function accountHeld(snap) {
    const fresh = snap && accountSnapshot(snap.elRef.deref());
    return Boolean(fresh && snap.href===fresh.href && snap.src===fresh.src && snap.rootRef.deref()===fresh.rootRef.deref() && JSON.stringify(snap.author)===JSON.stringify(fresh.author));
  }
  api.authorSnapshot = accountSnapshot;
  api.admitAuthor = (proof,el,media,snapshot) => {
    if (typeof proof !== 'string' || proof.length>80 || !snapshot || snapshot.elRef.deref()!==(media || el) || !accountHeld(snapshot)) return;
    stash(accountAdmissions,proof,{at:Date.now(),author:snapshot.author,href:here()},30000,8);
  };
  const accountProof = (message,sender,respond) => {
    if (!['SELECTED_POST_AUTHOR','REDGIFS_INLINE_AUTHOR'].includes(message?.action)) return;
    if (!sender || sender.tab || sender.id!==chrome.runtime.id) return;
    let author = null;
    if (message.action==='SELECTED_POST_AUTHOR') {
      const entry=accountAdmissions.get(message.proof);
      if(entry && Date.now()-entry.at<30000 && entry.href===here())author=entry.author;
    } else {
      const entry=api.redgifs?.state.pending.get(message.token);
      if(entry && Date.now()-entry.at<K.TOKEN_TTL && SITE.redgifs.holds(entry) && accountHeld(entry.account))author=entry.account.author;
    }
    respond({author});return true;
  };
  Object.assign(core, { ACCOUNT_LINK, AUTHOR_SITE_OF_HOST, FOREIGN, HEADER, POST_LINK, accountAdmissions, accountHeld, accountProof, accountRoot, accountSnapshot, postAuthorOf });
})();
