// content/content_copy_kit.js - the scaffolding the "copy link" buttons of X, Instagram, TikTok and YouTube share (UA-02/UA-05 sweep). Loaded before each of those scripts; it
// reaches them through globalThis.MediaLatchCopyKit. A site script keeps what is its own: the hosts it may copy, how a post is found and what its button looks like.
(() => {
  if (globalThis.MediaLatchCopyKit) return;
  // Private identity survives provider reinjection; cloned DOM does not inherit a working control's binding.
  const controlAnchors = new WeakMap();
  function bindControl(control, anchorOf) {
    control.setAttribute('data-medialatch-inline', '');
    // Fullscreen blocks actions without invalidating ownership and triggering repeated provider reconstruction.
    if (!controlAnchors.has(control)) {
      const guard = event => {
        if (document.fullscreenElement && (event.type === 'click' || event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); event.stopImmediatePropagation(); }
      };
      for (const type of ['click', 'keydown']) control.addEventListener(type, guard, true);
    }
    controlAnchors.set(control, anchorOf);
  }
  function isBoundControl(control) {
    if (!control || control.isConnected === false || !control.parentElement) return false;
    const anchorOf = controlAnchors.get(control);
    try { return Boolean(anchorOf && anchorOf() === control.parentElement); } catch (_) { return false; }
  }
  // The user's share host (chrome.storage.local[key]), kept current while the page lives. Only one of `allowed` is ever used: a stored value outside it is the default, and an
  // invalid change is ignored unless `resetOnInvalid`. get()/set() read and replace the cached choice.
  function shareHost(key, allowed, fallback, resetOnInvalid = false) {
    let host = fallback;
    let revision = 0;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get({ [key]: fallback }, (res) => {
          if (revision || (chrome.runtime && chrome.runtime.lastError)) return;
          host = res && allowed.includes(res[key]) ? res[key] : fallback;
        });
      }
    } catch (_) {}
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local' || !changes || !changes[key]) return;
          const next = changes[key].newValue;
          if (allowed.includes(next) || resetOnInvalid) {
            revision++; // a late initial read must not undo a newer storage change
            host = allowed.includes(next) ? next : fallback;
          }
        });
      }
    } catch (_) {}
    return { get: () => host, set: (value) => { revision++; host = value; } };
  }

  const tracking = shareHost('stripShareTracking', [true, false], true, true);
  const sharePreferences = () => ({ stripShareTracking: tracking.get() });
  // Recover presentation parameters only from a link proving the already selected post.
  function shareSource(post, owner) {
    const links = globalThis.MediaLatchShareLinks;
    if (!links) return post;
    const identity = links.safePostUrl(post);
    if (!identity) return '';
    const candidates = [globalThis.location?.href || globalThis.window?.location?.href, ...Array.from(owner?.querySelectorAll?.('a[href]') || [], a => a.href)];
    return candidates.find(value => links.safePostUrl(value) === identity) || post;
  }

  // A scan that runs at most once per frame (50 ms without animation frames). A request for another root while one is pending widens the scan to the whole document.
  function scheduler(scan) {
    let pending = false;
    let pendingRoot = null;
    return function request(root = null) {
      if (pending) {
        if (!root || pendingRoot !== root) pendingRoot = null;
        return;
      }
      pending = true;
      pendingRoot = root || null;
      const run = () => {
        pending = false;
        const target = pendingRoot || (typeof document !== 'undefined' ? document : null);
        pendingRoot = null;
        scan(target);
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
      else setTimeout(run, 50);
    };
  }

  // Native anchors can disappear without additions; either kind of child mutation needs reconciliation.
  function observer({ prepare, scan, request }) {
    let current = null;
    return function init() {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return null;
      prepare();
      scan();
      if (current) {
        try { current.disconnect(); } catch (_) {}
      }
      current = new MutationObserver((mutations) => {
        let wanted = false;
        for (const m of mutations) {
          if (m.addedNodes?.length || m.removedNodes?.length) { wanted = true; break; }
        }
        if (wanted) request();
      });
      const target = document.body || document.documentElement;
      if (target) current.observe(target, { childList: true, subtree: true });
      return current;
    };
  }

  // Single-page navigation: a back/forward step and every history.pushState/replaceState ask for a scan.
  function navigation(request) {
    if (typeof window === 'undefined') return;
    window.addEventListener('popstate', () => request());
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('fullscreenchange', () => request());
    if (typeof history === 'undefined') return;
    for (const name of ['pushState', 'replaceState']) {
      if (typeof history[name] !== 'function') continue;
      const original = history[name];
      history[name] = function (...args) {
        const result = original.apply(this, args);
        request();
        return result;
      };
    }
  }

  // Run once the document can be queried: now, or when it has been parsed.
  function whenReady(start) {
    if (typeof document === 'undefined') return;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { start(); }, { once: true });
    else start();
  }

  // Writes text to the clipboard: the async API, else a hidden textarea and execCommand with the copy event shielded from page handlers. Resolves { copied, method, unconfirmed }.
  // The fallback counts as copied only when our own copy handler wrote the text: a page capture listener on window/document runs first and
  // can stop the event or substitute its data while execCommand still returns true (native case: p7-clipboard-native.json). That case is
  // `unconfirmed`, neither copied nor failed: the clipboard may hold our text (a listener that only stopped the event) or the page's data
  // (a listener that replaced it), and telling them apart would need a clipboard-read permission. An execCommand refusal or error stays a failure.
  async function copyText(text) {
    let copied = false;
    let unconfirmed = false;
    let method = 'none';
    const nav = (typeof window !== 'undefined' && window.navigator) ? window.navigator : (typeof navigator !== 'undefined' ? navigator : null);
    try {
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        await nav.clipboard.writeText(text);
        copied = true;
        method = 'writeText';
      }
    } catch (_) {}

    if (!copied && typeof document !== 'undefined') {
      const previousFocus = document.activeElement;
      let ta = null;
      let wrote = false;
      try {
        ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';

        // Shield copy event against page-level capture/bubble interference
        const copyShield = (ce) => {
          if (ce?.isTrusted !== true) return; // a page-dispatched event cannot prove a native clipboard write
          if (ce && ce.clipboardData && typeof ce.clipboardData.setData === 'function') {
            ce.clipboardData.setData('text/plain', text);
            if (typeof ce.preventDefault === 'function') ce.preventDefault();
            wrote = true;
          }
          if (ce && typeof ce.stopImmediatePropagation === 'function') {
            ce.stopImmediatePropagation();
          } else if (ce && typeof ce.stopPropagation === 'function') {
            ce.stopPropagation();
          }
        };
        if (typeof ta.addEventListener === 'function') {
          ta.addEventListener('copy', copyShield, { capture: true });
        }

        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const accepted = document.execCommand('copy') === true;
        copied = accepted && wrote;
        unconfirmed = accepted && !wrote;
        if (copied) method = 'execCommand_shielded';
        else if (unconfirmed) method = 'execCommand_unconfirmed';
      } catch (_) {}
      finally {
        const restoreFocus = ta && document.activeElement === ta;
        const parent = ta && (ta.parentNode || ta.parentElement);
        if (parent) parent.removeChild(ta);
        if (restoreFocus && previousFocus?.isConnected !== false && typeof previousFocus?.focus === 'function') {
          previousFocus.focus({ preventScroll: true });
        }
      }
    }
    return { copied, method, unconfirmed };
  }

  // Decorative glyphs for the provider buttons (aria-hidden, never focusable; the button carries the label). Callers pass a fixed class name;
  // anything that is not a plain class list is dropped rather than interpolated into markup.
  const iconClass = (className) => (typeof className === 'string' && /^[\w -]*$/.test(className) ? className : '');
  // Lucide Copy from the pinned lucide-react 1.50.0 (ISC; THIRD_PARTY_NOTICES.txt). The action copies a link, not HTML embed code.
  function copyIcon(className = '') {
    return `<svg xmlns="http://www.w3.org/2000/svg" class="${iconClass(className)}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
    </svg>`;
  }

  // success check; YouTube keeps the 24-unit box so the check stays the size of the glyph it swaps with
  function checkIcon(className = '', box = '2 2 20 20') {
    return `<svg class="${iconClass(className)}" viewBox="${box === '0 0 24 24' ? box : '2 2 20 20'}" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>`;
  }
  // the download glyph of the shared inline controls (content/inline/core.js)
  function saveIcon(className = '') {
    return `<svg class="${iconClass(className)}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>`;
  }
  // a non-color failure glyph
  function errorIcon(className = '') {
    return `<svg class="${iconClass(className)}" viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd"/></svg>`;
  }

  // isLabel(element, field, key, fallback, vars): text or an attribute that follows the interface language (lib/i18n.js); without the catalogue it is the plain fallback.
  function labeler() {
    const i18n = globalThis.ImageSaverI18n;
    const labels = i18n && typeof chrome !== 'undefined' ? i18n.follow(chrome, typeof navigator !== 'undefined' ? navigator : null, () => {}) : null;
    return (element, field, key, fallback, vars) => {
      if (labels) labels.label(element, field, key, vars, fallback);
      else if (field === 'textContent') element.textContent = fallback;
      else if (fallback === null) element.removeAttribute(field);
      else element.setAttribute(field, fallback);
    };
  }

  const inlineHintStyle = `
    .ml-inline-tip{position:absolute;box-sizing:border-box;z-index:3;padding:2px 7px;border:1px solid #ffffff38;border-radius:99px;background:#171920f5;color:#fff;font:500 11px/15px system-ui,sans-serif;pointer-events:none;width:max-content;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:0;visibility:hidden}
    .ml-inline-tip[data-open]{opacity:1;visibility:visible}
    .ml-inline-tip[data-motion="full"]{transform:translateY(var(--ml-tip-offset,2px));transition:opacity 120ms ease-out,transform 120ms cubic-bezier(.22,1,.36,1)}
    .ml-inline-tip[data-motion="full"][data-open]{transform:translateY(0)}
    @media(forced-colors:active){.ml-inline-tip{background:Canvas;color:CanvasText;border-color:CanvasText}}
  `;
  const visibleInlineHints = new Set();
  let dismissedHover;
  if (typeof window !== 'undefined') window.addEventListener?.('keydown', e => {
    if (e.key === 'Escape') for (const dismiss of visibleInlineHints) dismiss();
  }, true);
  function releaseDismissedHover(e) {
    const r = dismissedHover;
    if (r && e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) return;
    dismissedHover = null;
    window.removeEventListener('pointermove', releaseDismissedHover, true);
  }
  function inlineHint(controls, dock = controls) {
    const tip = document.createElement('span');
    tip.className = 'ml-inline-tip';
    tip.setAttribute('aria-hidden', 'true');
    controls.appendChild(tip);
    bindInlineMotion(tip);
    let bounds, hover, focus, suppressed, statusOpen;
    const hideTip = () => { visibleInlineHints.delete(escape); tip.removeAttribute('data-open'); };
    const escape = () => {
      if (hover) {
        dismissedHover = hover.getBoundingClientRect();
        window.addEventListener('pointermove', releaseDismissedHover, true);
      } else suppressed = focus;
      hideTip();
    };
    function show() {
      const button = hover || focus;
      if (button !== suppressed) suppressed = null;
      const label = button?.getAttribute('data-tip') || button?.getAttribute('aria-label')?.replace(/^MediaLatch:\s*/, '');
      if (statusOpen || !bounds || !label || (hover ? dismissedHover : button === suppressed) || button.hidden || button.getAttribute('aria-expanded') === 'true') {
        hideTip();
        return;
      }
      const left = Math.max(0, bounds.left) + 2, right = Math.min(window.innerWidth, bounds.right) - 2;
      const top = Math.max(0, bounds.top) + 2, bottom = Math.min(window.innerHeight, bounds.bottom) - 2;
      if (right - left < 20 || bottom - top < 23) { hideTip(); return; }
      const anchor = controls.getBoundingClientRect(), target = button.getBoundingClientRect();
      const detail = button.getAttribute('data-tip-detail');
      tip.textContent = detail ? label + ' · ' + detail : label;
      tip.style.maxWidth = Math.min(190, right - left) + 'px';
      if (detail && tip.scrollWidth > tip.clientWidth) tip.textContent = detail + ' · ' + label;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      const below = Math.max(anchor.bottom, target.bottom), above = below + 5 + h > bottom && anchor.top - top > bottom - below;
      const y = above ? anchor.top - 5 - h : below + 5;
      const x = Math.max(left, Math.min((target.left + target.right - w) / 2, right - w));
      tip.style.left = x - anchor.left + 'px';
      tip.style.top = Math.max(top, Math.min(y, bottom - h)) - anchor.top + 'px';
      tip.style.setProperty('--ml-tip-offset', above ? '2px' : '-2px');
      tip.setAttribute('data-open', '');
      visibleInlineHints.add(escape);
    }
    const action = target => {
      const b = target?.closest?.('button'), group = b?.parentElement;
      return group && (group === controls || group.parentElement === controls || group.parentElement === dock) ? b : null;
    };
    controls.addEventListener('pointerover', e => {
      if (dismissedHover) releaseDismissedHover(e);
      if (e.pointerType !== 'touch' && action(e.target) !== hover) { hover = action(e.target); show(); }
    });
    controls.addEventListener('pointerout', e => { if (hover && action(e.relatedTarget) !== hover) { hover = null; show(); } });
    controls.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) { hover = null; focus = action(e.target); show(); } });
    controls.addEventListener('focusout', () => { focus = null; show(); });
    const dismiss = () => { hover = focus = null; show(); };
    controls.addEventListener('pointerdown', dismiss, true);
    const place = rect => { bounds = rect; if (!bounds) dismiss(); else if (hover || focus) show(); };
    place.setStatus = open => { statusOpen = open; show(); };
    return place;
  }

  // The top layer keeps popovers above fullscreen; suppress only our own inline hosts, including controls inside the player.
  if (typeof document !== 'undefined' && document.createElement && typeof document.addEventListener === 'function') {
    // :has(:fullscreen) cannot see a fullscreen target inside a player's shadow root; the document API can.
    const syncFullscreen = () => document.documentElement?.toggleAttribute?.('data-medialatch-fullscreen', Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFullscreen, true);
    whenReady(() => {
      const style = document.createElement('style');
      style.textContent = ':root[data-medialatch-fullscreen] :is([data-image-saver-inline],[data-medialatch-inline]){visibility:hidden!important;pointer-events:none!important}';
      (document.head || document.documentElement)?.appendChild(style);
      syncFullscreen();
    });
  }
  // One coarse capability subscription per document. No account data, polling or network token requests.
  const cloudListeners=new Set();let cloudProviders=[],postingAvailable=false,copyPostText=true,mp4Choice=false,inlineFeedback=false,cloudRevision=-1,cloudEpoch=null,cloudStarted=false,cloudPending=false,cloudVersion=0;
  const validCloud=p=>['google_drive','yandex_disk','mega'].includes(p);
  function cloudState(state){
    if(!Number.isSafeInteger(state?.revision) || typeof state.epoch!=='string' || (state.epoch===cloudEpoch && state.revision<cloudRevision) || !Array.isArray(state.providers) || !state.providers.every(validCloud))return;
    cloudVersion++;cloudEpoch=state.epoch;cloudRevision=state.revision;cloudProviders=[...new Set(state.providers)];postingAvailable=state.posting===true;copyPostText=state.copyPostText!==false;mp4Choice=state.mp4Choice===true;inlineFeedback=state.inlineFeedback===true;
    for(const ref of cloudListeners){const fn=ref.deref();if(fn)fn();else cloudListeners.delete(ref);}
  }
  function refreshCloud(){
    if(cloudPending)return;cloudPending=true;const started=cloudVersion;
    try{Promise.resolve(chrome.runtime.sendMessage({action:'INLINE_CLOUD_CAPABILITIES'})).then(r=>{if(r?.success && (started===cloudVersion || r.epoch===cloudEpoch))cloudState(r);},()=>{}).finally(()=>{cloudPending=false;});}catch(_){cloudPending=false;}
  }
  function watchCloud(fn){
    const ref=new WeakRef(fn);cloudListeners.add(ref);
    if(!cloudStarted){
      cloudStarted=true;refreshCloud();
      try{chrome.runtime.onMessage.addListener((m,s)=>{if(m?.action==='INLINE_CLOUD_CHANGED' && s?.id===chrome.runtime.id && !s.tab)cloudState(m);});}catch(_){}
      chrome.storage?.onChanged?.addListener((changes,area)=>{if(area==='local' && Object.hasOwn(changes,'askMp4Format'))refreshCloud();});
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCloud();});
      window.addEventListener('pageshow',refreshCloud);
    }
    fn();return ()=>cloudListeners.delete(ref);
  }
  // Both hover-created docks and per-player docks follow one storage read and subscription per document.
  const motionQuery='(prefers-reduced-motion: reduce)',motionHosts=new Set(),motionListeners=new Set();
  let motionPreference,motionStarted=false;
  const inlineMotionReduced=()=>motionPreference==='reduced' || motionPreference!=='full'&&Boolean(window.matchMedia?.(motionQuery)?.matches);
  function startInlineMotion(){
    if(motionStarted)return;
    motionStarted=true;
    const storage=globalThis.chrome?.storage;
    let changed=false;
    const reflect=()=>{
      const mode=inlineMotionReduced()?'reduced':'full';
      for(const ref of motionHosts){const host=ref.deref();if(host)host.setAttribute('data-motion',mode);else motionHosts.delete(ref);}
      for(const listener of motionListeners)listener();
    };
    window.matchMedia?.(motionQuery)?.addEventListener?.('change',reflect);
    storage?.onChanged?.addListener?.((changes,area)=>{
      if(area!=='local'||!changes.uiMotion)return;
      changed=true;motionPreference=changes.uiMotion.newValue;reflect();
    });
    try{storage?.local?.get?.(['uiMotion'])?.then?.(stored=>{if(!changed){motionPreference=stored?.uiMotion;reflect();}},()=>{});}catch{}
  }
  function bindInlineMotion(host){
    startInlineMotion();
    for(const ref of motionHosts)if(!ref.deref())motionHosts.delete(ref);
    motionHosts.add(new WeakRef(host));
    host.setAttribute('data-motion',inlineMotionReduced()?'reduced':'full');
  }
  function watchInlineMotion(listener){
    startInlineMotion();
    motionListeners.add(listener);
    return ()=>motionListeners.delete(listener);
  }
  const cloudControls=new WeakMap();let closeCloudMenu=null;
  if(typeof window!=='undefined' && typeof document!=='undefined')for(const [node,type] of [[window,'scroll'],[window,'resize'],[window,'popstate'],[document,'fullscreenchange'],[window,'pagehide']])node.addEventListener?.(type,()=>closeCloudMenu?.(),true);
  const cloudIcon=()=>'<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18a4 4 0 0 1-1-7.9A7 7 0 0 1 18.5 8a5 5 0 0 1-.5 10M12 19V10m-3 3 3-3 3 3"/></svg>';
  const cloudStyleRoots=new WeakSet();
  function cloudStyle(anchor){
    const root=anchor.getRootNode?.(),mount=root?.nodeType===11?root:document.head || document.documentElement;
    if(!mount || cloudStyleRoots.has(mount))return;
    cloudStyleRoots.add(mount);
    const style=document.createElement('style');style.setAttribute('data-medialatch-cloud-style','');
    // Neutral graphite like the inline dock: a short colour change only, no icon or box movement, and a visible keyboard ring.
    style.textContent='[data-medialatch-cloud][data-motion="full"]{transition:background-color .12s ease,border-color .12s ease!important}[data-medialatch-cloud]:hover{background:rgba(60,62,68,.96)!important;border-color:#ffffffa0!important}[data-medialatch-cloud][data-cloud-inside]:hover{background:rgba(20,20,20,.88)!important}[data-medialatch-cloud]:focus-visible{outline:2px solid #a5c8ff!important;outline-offset:2px!important}';
    mount.appendChild(style);
  }
  // Lives inside the original owner's host: hiding/removing that host also removes its cloud action and menu.
  // `into` = a dock group that receives the button and owns its look and place (the dock stylesheet); `iconless` = a count-only button (the caller writes its text).
  // Without `into` the button is a stand-alone tile; `inside` matches the 40 px native Save tile it sits beside.
  function cloudSave(anchor,{save,all=()=>false,scope='this',count=()=>0,available=()=>true,flow=false,inside=false,inPlayer=false,tileSize=inside && !inPlayer?40:32,offset=null,onTab=null,changed=()=>{},into=null,iconless=false,hint=Boolean(into)}){
    if(cloudControls.has(anchor))return cloudControls.get(anchor);
    const label=labeler(),button=document.createElement('button');button.type='button';button.innerHTML=iconless?'':cloudIcon();
    button.setAttribute('data-medialatch-cloud','');
    bindInlineMotion(button);
    button.setAttribute('data-cloud-scope',scope);
    if(inside)button.setAttribute('data-cloud-inside','');
    const tile=tileSize;
    button.style.cssText=into?'display:none':`all:initial;box-sizing:border-box;display:none;position:absolute;left:calc(100% + 3px);top:0;width:${tile}px;height:${tile}px;border-radius:8px;border:${inside?'0':'1px solid #ffffff50'};background:${inside?'rgba(20,20,20,.72)':'rgba(24,24,28,.88)'};color:#fff;cursor:pointer;align-items:center;justify-content:center;pointer-events:auto`;
    if(flow && !into){button.style.position='relative';button.style.left='auto';button.style.top='auto';}
    if(!into)cloudStyle(anchor);
    const parent=into||(inside?anchor:anchor.parentNode);
    parent.appendChild(button);
    const post=inside?button.cloneNode(false):null;
    if(post){post.removeAttribute('data-cloud-scope');post.setAttribute('data-medialatch-post','');post.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m21 3-7 18-4-7-7-4 18-7ZM10 14 21 3"/></svg>';parent.appendChild(post);
      bindInlineMotion(post);
      for(const type of ['pointerdown','mousedown','pointerup','mouseup'])post.addEventListener(type,e=>e.stopPropagation());
      for(const type of ['click','keydown'])post.addEventListener(type,e=>{if(type==='keydown'&&!['Enter',' '].includes(e.key))return;e.preventDefault();e.stopImmediatePropagation();if(e.isTrusted&&postingAvailable&&usable())save('draft','this',e);});
    }
    let menu=null,returnFocus=false;
    function close(){if(!menu)return;try{menu.hidePopover?.();}catch(_){}menu.remove();menu=null;if(closeCloudMenu===close)closeCloudMenu=null;button.setAttribute('aria-expanded','false');if(returnFocus && button.isConnected)button.focus();returnFocus=false;}
    function usable(){return available() && anchor.isConnected && !document.fullscreenElement && !anchor.closest('[inert],[aria-hidden="true"]');}
    function sync(){
      close();const visible=cloudProviders.length>0 && available();button.style.display=visible?'inline-flex':'none';button.hidden=!visible;
      button.setAttribute('aria-haspopup',cloudProviders.length>1 || all()?'menu':'false');
      const provider=({google_drive:'Google Drive',yandex_disk:'Yandex Disk',mega:'MEGA'})[cloudProviders[0]];
      const n=count(),key=scope==='all'?(n>=2?'inline.cloudSaveAllCount':'inline.cloudSaveAll'):'inline.cloudSave';
      const single=cloudProviders.length===1, fullKey=single?key+'.'+cloudProviders[0]:key;
      const fallback=`MediaLatch: Save ${scope==='all'?(n>=2?'all '+n:'all'):'selected'} media to ${single?provider:'cloud'}`;
      label(button,'aria-label',fullKey,fallback,{n});
      if(hint){
        label(button,'data-tip',single?'cloud.name.'+cloudProviders[0]:'quick.cloud',single?provider:'Cloud');
        if(scope==='all')label(button,'data-tip-detail','inline.allCount',`All ${n}`,{n});
      }
      else label(button,'title',fullKey,fallback,{n});
      if(post){post.hidden=!postingAvailable;post.style.display=postingAvailable?'inline-flex':'none';for(const field of ['aria-label','title'])label(post,field,'posting.inline','MediaLatch: Prepare a post');}
      if(inside){const main=anchor.firstElementChild;if(visible||postingAvailable){anchor.setAttribute('role','group');anchor.removeAttribute('tabindex');if(main){main.setAttribute('role','button');main.tabIndex=0;main.setAttribute('aria-label',anchor.getAttribute('aria-label')||'Save media');}}place();}
      changed(visible);
    }
    const stop=watchCloud(sync);
    function place(){
      if(flow && !menu)return;
      const a=flow?null:anchor.getBoundingClientRect();
      // Native right-hand player rails have no space to their right.
      if(inPlayer && anchor.parentElement){
        const box=anchor.parentElement.getBoundingClientRect(),step=tile+4;
        const actions=[button,post].filter(control=>control && !control.hidden);
        const room=actions.length*step, right=a.right+room<=box.right, below=!right && a.left-room<box.left;
        actions.forEach((control,index)=>{
          const n=index+1;
          control.style.left=below?'0':right?`${n*step}px`:`-${n*step}px`;
          control.style.top=below?`${n*step}px`:'0';
        });
      } else {
        if(!flow){button.style.left=inside && a.right+tile+3>window.innerWidth?`-${tile+3}px`:inside?'calc(100% + 3px)':(offset?offset():anchor.offsetLeft+(anchor.offsetWidth || 32)+3)+'px';button.style.top=inside?'0':anchor.offsetTop+'px';}
        if(post){const n=button.hidden?1:2;post.style.left=a.right+n*(tile+3)>window.innerWidth?`-${n*(tile+3)}px`:`calc(100% + ${(n-1)*tile+n*3}px)`;post.style.top='0';}
      }
      if(menu){const r=button.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,window.innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(r.bottom+4,window.innerHeight-menu.offsetHeight-8))+'px';}
    }
    function select(target,scope,e){try{if(usable() && cloudProviders.includes(target))save(target,scope,e);}finally{returnFocus=true;close();}}
    function press(e){
      if(e.type==='keydown' && e.key==='Tab' && onTab){close();onTab(e);return;}
      if(e.type==='keydown' && !['Enter',' ','Escape'].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();if(!e.isTrusted || !cloudProviders.length || !usable())return;
      if(e.key==='Escape'){returnFocus=true;close();return;}
      if(menu){close();return;}
      if(cloudProviders.length===1 && !all()){select(cloudProviders[0],scope,e);return;}
      closeCloudMenu?.();closeCloudMenu=close;
      menu=document.createElement('div');menu.setAttribute('role','menu');menu.setAttribute('popover','auto');menu.setAttribute('data-medialatch-cloud-menu','');
      menu.style.cssText='position:fixed;inset:auto;margin:0;padding:6px;min-width:160px;max-width:calc(100vw - 16px);border:1px solid #ffffff1f;border-radius:12px;background:rgba(13,13,18,.95);color:#fff;z-index:2147483647;box-shadow:0 14px 32px #000d';
      label(menu,'aria-label','inline.cloudSave','Save to cloud');
      menu.addEventListener('toggle',ev=>{if(ev.newState==='closed')close();});
      for(const provider of cloudProviders)for(const choice of all()?['this','all']:[scope]){
        const item=document.createElement('button');item.type='button';item.setAttribute('role','menuitem');item.style.cssText='all:initial;display:block;box-sizing:border-box;width:100%;padding:9px;border-radius:6px;font:500 12px/1.4 system-ui;color:inherit;cursor:pointer';
        label(item,'textContent',choice==='all'?'inline.cloudAll':'inline.cloudSelected',choice==='all'?'{provider} · All media':'{provider} · Selected media',{provider:({google_drive:'Google Drive',yandex_disk:'Yandex Disk',mega:'MEGA'})[provider]});
        item.addEventListener('click',ev=>{ev.preventDefault();ev.stopImmediatePropagation();if(ev.isTrusted)select(provider,choice,ev);});
        item.addEventListener('focus',()=>{item.style.background='#ffffff22';});item.addEventListener('blur',()=>{item.style.background='transparent';});
        menu.appendChild(item);
      }
      menu.addEventListener('keydown',ev=>{
        ev.stopPropagation(); // Enter/Space retain native button activation, never the enclosing site's local Save.
        if(ev.key==='Escape' || ev.key==='Tab'){ev.preventDefault();ev.stopPropagation();returnFocus=true;close();}
        else if(ev.key==='ArrowDown' || ev.key==='ArrowUp'){ev.preventDefault();const items=[...menu.children],i=items.indexOf(menu.getRootNode().activeElement || document.activeElement);items[(i+(ev.key==='ArrowDown'?1:items.length-1))%items.length].focus();}
      });
      parent.appendChild(menu);button.setAttribute('aria-expanded','true');try{menu.showPopover?.();}catch(_){}place();menu.firstElementChild?.focus();
    }
    for(const type of ['pointerdown','mousedown','pointerup','mouseup'])button.addEventListener(type,e=>e.stopPropagation());
    button.addEventListener('click',press);button.addEventListener('keydown',press);
    if(!flow)button.addEventListener('pointerenter',place);
    button.addEventListener('focus',place);
    const ctl={button,place,close,refresh:sync,destroy(){close();stop();button.remove();post?.remove();cloudControls.delete(anchor);}};cloudControls.set(anchor,ctl);return ctl;
  }
  function postingMenu(anchor,{count,choose}){
    const label=labeler();let menu;
    function close(focus=false){if(!menu)return;try{menu.hidePopover?.();}catch{}menu.remove();menu=null;anchor.setAttribute('aria-expanded','false');if(focus&&anchor.isConnected)anchor.focus();}
    function press(e){
      e.preventDefault();e.stopPropagation();if(!e.isTrusted||document.fullscreenElement||!anchor.isConnected)return;
      const n=count();if(n<2){choose('this',e);return;}if(menu){close(true);return;}
      menu=document.createElement('div');menu.setAttribute('role','menu');menu.setAttribute('popover','auto');menu.setAttribute('data-medialatch-post-menu','');
      menu.style.cssText='position:fixed;inset:auto;margin:0;padding:6px;min-width:180px;max-width:calc(100vw - 16px);max-height:min(70vh,400px);overflow-y:auto;border:1px solid #ffffff1f;border-radius:12px;background:rgba(13,13,18,.95);color:#fff;z-index:2147483647;box-shadow:0 14px 32px #000d';
      label(menu,'aria-label','posting.inline','Prepare post');
      const choices=[['this','posting.scopeThis',null],...(n<=10?[['all','posting.scopeAll',null],...Array.from({length:n},(_,i)=>['all','posting.scopeItem',i])]:[])];
      for(const [scope,key,index] of choices){const item=document.createElement('button');item.type='button';item.setAttribute('role','menuitem');item.style.cssText='all:initial;display:block;box-sizing:border-box;width:100%;padding:9px;border-radius:6px;font:500 12px/1.4 system-ui;color:inherit;cursor:pointer';label(item,'textContent',key,key,{n:index===null?n:index+1});item.addEventListener('focus',()=>{item.style.background='#ffffff22';});item.addEventListener('blur',()=>{item.style.background='transparent';});item.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();if(ev.isTrusted){close(true);choose(scope,ev,index);}});menu.appendChild(item);}
      menu.addEventListener('toggle',ev=>{if(ev.newState==='closed')close();});
      menu.addEventListener('keydown',ev=>{ev.stopPropagation();if(ev.key==='Escape'||ev.key==='Tab'){ev.preventDefault();close(true);}else if(ev.key==='ArrowDown'||ev.key==='ArrowUp'||ev.key==='Home'||ev.key==='End'){ev.preventDefault();const items=[...menu.children],i=items.indexOf(menu.getRootNode().activeElement||document.activeElement);items[ev.key==='Home'?0:ev.key==='End'?items.length-1:(i+(ev.key==='ArrowDown'?1:items.length-1))%items.length].focus();}});
      anchor.parentNode.appendChild(menu);anchor.setAttribute('aria-expanded','true');try{menu.showPopover?.();}catch{}const r=anchor.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(r.bottom+4,innerHeight-menu.offsetHeight-8))+'px';menu.firstElementChild?.focus();
    }
    return {press,close,ownsEvent:e=>Boolean(menu&&(e.composedPath?.().includes(menu)||e.target===anchor.getRootNode().host))};
  }
  function saveFeedback(anchor,{freeze,store,action,glyph}) {
    const label=labeler();
    let generation=0,timer,saveTarget='local';
    anchor.setAttribute('data-medialatch-save-control','');
    bindInlineMotion(anchor);
    if(!document.querySelector('[data-medialatch-save-feedback-style]')){
      const style=document.createElement('style');
      style.setAttribute('data-medialatch-save-feedback-style','');
      style.textContent=`
        [data-medialatch-save-control]{transform:none!important}
        [data-medialatch-save-state="saved"]{color:#6ee7b7!important;background:#064e3bcc!important;box-shadow:inset 0 0 0 1px #34d39966}
        [data-medialatch-save-state="failed"]{color:#fda4af!important}
        @media(forced-colors:active){[data-medialatch-save-control][data-medialatch-save-state]{color:ButtonText!important;background:ButtonFace!important;box-shadow:none;outline:1px solid ButtonText}}
        [data-motion="full"][data-medialatch-save-state="saving"] [data-medialatch-save-glyph]>svg{animation:medialatch-save-spin .9s linear infinite}
        @keyframes medialatch-save-spin{to{transform:rotate(360deg)}}
      `;
      (document.head || document.documentElement).appendChild(style);
    }
    const valid=frozen=>{
      const current=freeze();
      return current && current.item===frozen.item && current.stream===frozen.stream && current.href===frozen.href &&
        current.ref.deref()===frozen.ref.deref() && current.card.deref()===frozen.card.deref();
    };
    function paint(result) {
      const state=['saving','saved','failed'].includes(result?.state)?result.state:'';
      const target=anchor.querySelector(glyph);
      if(!target)return;
      target.setAttribute('data-medialatch-save-glyph','');
      if(state)anchor.setAttribute('data-medialatch-save-state',state);else anchor.removeAttribute('data-medialatch-save-state');
      if(state==='saving')anchor.setAttribute('aria-busy','true');else anchor.removeAttribute('aria-busy');
      anchor.classList.toggle('is-error',state==='failed');
      const path=state==='saved'?'m5 12 4 4 10-10':state==='saving'?'M20 12a8 8 0 1 1-4-6.9':state==='failed'?'M20 8V3l-3 3a8 8 0 1 0 3 6M20 3h-5':'';
      target.innerHTML=path?'<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="'+path+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>':saveIcon();
      const key=state==='saved'?'inline.savedBefore':state==='saving'?'inline.processing':state==='failed'?'inline.retry':'inline.saveThisAria';
      for(const field of ['title','aria-label'])label(anchor,field,key,key);
    }
    function stop(){clearTimeout(timer);generation++;paint();}
    function probe(){
      if(!inlineFeedback || !anchor.isConnected || document.hidden || document.fullscreenElement || store.size>=7)return;
      const frozen=freeze();
      if(!frozen){paint();return;}
      const ticket=++generation;
      const token=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      store.set(token,frozen);
      try{Promise.resolve(chrome.runtime.sendMessage({action,token,item:frozen.item,saveTarget,inlineStatusOnly:true})).then(reply=>{
        if(ticket!==generation || !anchor.isConnected)return;
        if(!valid(frozen)){paint();return;}
        paint(reply?.inlineStatus);
        if(reply?.inlineStatus?.state==='saving')timer=setTimeout(probe,900);
      },()=>{}).finally(()=>store.delete(token));}catch{store.delete(token);}
    }
    anchor.addEventListener('pointerenter',probe);
    anchor.addEventListener('focus',probe);
    anchor.addEventListener('pointerleave',stop);
    anchor.addEventListener('blur',stop);
    watchCloud(probe);
    return {track(frozen,sent,target='local'){
      if(!inlineFeedback)return;
      saveTarget=target;
      stop();
      const ticket=generation;
      paint({state:'saving'});
      Promise.resolve(sent).then(reply=>{
        if(ticket!==generation || !anchor.isConnected)return;
        if(!valid(frozen)){paint();return;}
        paint(reply?.received===false?{state:'failed'}:reply?.inlineStatus);
        if(reply?.inlineStatus?.state==='saving')timer=setTimeout(probe,900);
      },()=>{if(ticket===generation && anchor.isConnected && valid(frozen))paint({state:'failed'})});
    }};
  }
  globalThis.MediaLatchCopyKit = { shareHost, sharePreferences, shareSource, scheduler, observer, navigation, whenReady, labeler, copyText, copyIcon, checkIcon, saveIcon, errorIcon, bindControl, isBoundControl, cloudSave, postingMenu, saveFeedback, watchCloud, bindInlineMotion, watchInlineMotion, inlineMotionReduced, inlineHint, inlineHintStyle, cloudProviders:()=>cloudProviders.slice(),postingAvailable:()=>postingAvailable,copyPostText:()=>copyPostText,mp4Choice:()=>mp4Choice,inlineFeedback:()=>inlineFeedback };
})();
