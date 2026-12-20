// Loaded only by existing supported-site manifest entries. The button owns one exact video reference.
(() => {
  if (globalThis.__medialatchInlineFrameInstalled) return;
  globalThis.__medialatchInlineFrameInstalled = true;
  const i18n = globalThis.ImageSaverI18n;
  const host = document.createElement('div');
  host.setAttribute('data-medialatch-video-frame', '');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483000;pointer-events:none';
  const shadow = host.attachShadow({mode:'closed'});
  const style = document.createElement('style');
  style.textContent = `
    button{display:grid;place-items:center;box-sizing:border-box;width:32px;height:32px;padding:0;border:1px solid #ffffff38;border-radius:8px;background:#17131ce8;color:#fff;cursor:pointer;pointer-events:auto}
    button svg{width:18px;height:18px;pointer-events:none}button:hover{background:#392b40}button:focus-visible{outline:2px solid #f1abdb;outline-offset:2px}
    :host([data-light]) button{background:#faf7ff;color:#2c2335;border-color:#b7a6c8}:host([data-light]) button:hover{background:#ece3f5}
    button[aria-busy=true]{opacity:.65;cursor:wait}
  `;
  const button = document.createElement('button');
  button.type = 'button';
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M8 6l2-2h4l2 2h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><circle cx="12" cy="13" r="3"/></svg>';
  shadow.append(style, button);
  let video, point, find, frame, pending = false;
  const ready = element => element?.tagName === 'VIDEO' && element.isConnected && element.readyState >= 2 && element.videoWidth > 0 &&
    element.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true}) !== false;
  function label(language) {
    const text = i18n?.t(i18n.resolve(language, chrome.i18n?.getUILanguage?.()), 'inline.videoFrame') || 'Save video frame (PNG)';
    button.setAttribute('aria-label', text);
    button.title = text;
  }
  label(null);
  chrome.storage?.local?.get?.(['uiLanguage','uiTheme'])?.then(prefs => {
    label(prefs.uiLanguage); host.toggleAttribute('data-light', prefs.uiTheme === 'light');
  }).catch(() => {});
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.uiLanguage) label(changes.uiLanguage.newValue);
    if (changes.uiTheme) host.toggleAttribute('data-light', changes.uiTheme.newValue === 'light');
  });

  const hits = (root, x, y) => {
    const stack = root.elementsFromPoint(x,y), top = stack[0];
    for (const item of stack) {
      if (ready(item)) {
        const scope = item.parentElement?.parentElement || item.parentElement;
        if (item === top || (scope && !['HTML','BODY'].includes(scope.tagName) && scope.contains(top))) return item;
      }
      if (item.shadowRoot && item.getRootNode() === root) {
        const inner = hits(item.shadowRoot,x,y);
        if (inner) return inner;
      }
    }
    return null;
  };
  function position() {
    const fullscreen = document.fullscreenElement, rect = video?.getBoundingClientRect();
    const left = Math.max(0, rect?.left ?? 0), top = Math.max(0, rect?.top ?? 0);
    if (!ready(video) || fullscreen === video || Math.min(innerWidth,rect.right)-left < 80 || Math.min(innerHeight,rect.bottom)-top < 64) return null;
    let owner = video;
    while (owner && fullscreen && owner !== fullscreen) owner = owner.parentElement || owner.getRootNode().host;
    return owner ? {left:left+8,top:top+8,parent:fullscreen || document.documentElement} : null;
  }
  function update() {
    frame = undefined;
    if (find && shadow.activeElement !== button && !pending) video = find();
    find = null;
    const place = position();
    if (!place) { host.remove(); return; }
    host.style.left = `${place.left}px`;
    host.style.top = `${place.top}px`;
    if (host.parentNode !== place.parent) place.parent.append(host);
  }
  function queue() { frame ??= requestAnimationFrame(update); }
  function locate() { return point && hits(document, ...point); }
  window.addEventListener('pointermove', event => {
    if (event.target === host) return;
    point = [event.clientX, event.clientY];
    find = locate;
    queue();
  }, {passive:true, capture:true});
  window.addEventListener('pointerout', event => {
    if (!event.relatedTarget) { point = null; find = locate; queue(); }
  }, {passive:true});
  window.addEventListener('focusin', event => {
    if (event.target === host || !ready(event.target)) return;
    find = () => event.target;
    queue();
  }, true);
  window.addEventListener('scroll', queue, {capture:true, passive:true});
  window.addEventListener('resize', queue, {passive:true});
  document.addEventListener('fullscreenchange', queue);
  for (const event of ['pointerdown','pointerup','mousedown','mouseup','dblclick']) button.addEventListener(event, e => e.stopPropagation());
  button.addEventListener('click', async event => {
    event.stopPropagation();
    if (!event.isTrusted || pending || !ready(video)) return;
    const place = position(), bounds = button.getBoundingClientRect();
    if (!place || host.parentNode !== place.parent || Math.abs(bounds.left-place.left)>1 || Math.abs(bounds.top-place.top)>1) { queue(); return; }
    pending = true;
    button.setAttribute('aria-busy','true');
    globalThis.__medialatchInlineFrame = {ref:new WeakRef(video),source:video.currentSrc,stream:video.srcObject};
    try { await chrome.runtime.sendMessage({action:'VIDEO_FRAME_INLINE'}); } catch (_) {}
    finally {
      delete globalThis.__medialatchInlineFrame;
      pending = false;
      button.removeAttribute('aria-busy');
      queue();
    }
  });
})();
