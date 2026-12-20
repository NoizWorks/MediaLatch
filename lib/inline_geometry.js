(() => {
  if (globalThis.MediaLatchInlineGeometry) return;
  const clipping = /^(?:hidden|clip|auto|scroll|overlay)$/;
  const TOP_RIGHT = ['tr', 'tl', 'br', 'bl'], TOP_LEFT = ['tl', 'tr', 'bl', 'br'], BOTTOM_LEFT = ['bl', 'br', 'tl', 'tr'];
  const NATIVE_CONTROL = 'a[href],button,input,select,textarea,[role="button"],[role="link"],[role="menuitem"],[tabindex]';
  function visibleMedia(el, r) {
    const vis = { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(window.innerWidth || r.right, r.right), bottom: Math.min(window.innerHeight || r.bottom, r.bottom) };
    for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const css = window.getComputedStyle?.(node);
      if (!css) continue;
      const x = clipping.test(css.overflowX || css.overflow), y = clipping.test(css.overflowY || css.overflow);
      if (!x && !y) continue;
      const b = node.getBoundingClientRect();
      if (x) { vis.left = Math.max(vis.left, b.left); vis.right = Math.min(vis.right, b.right); }
      if (y) { vis.top = Math.max(vis.top, b.top); vis.bottom = Math.min(vis.bottom, b.bottom); }
    }
    return vis;
  }
  function cornerBox(rect, w, h, inset, corner) {
    const left = corner[1] === 'r' ? rect.right - inset - w : rect.left + inset;
    const top = corner[0] === 'b' ? rect.bottom - inset - h : rect.top + inset;
    return { left, top, right: left + w, bottom: top + h, w, h, corner };
  }
  const fitsCorner = (box, vis, inset) => box.left >= vis.left + inset && box.top >= vis.top + inset && box.right <= vis.right - inset && box.bottom <= vis.bottom - inset;
  function mediaCorner(rect, vis, w, h, inset, order, clear) {
    for (const corner of order) {
      const box = cornerBox(rect, w, h, inset, corner);
      // Require padding on the media itself and keep the full rectangle inside the visible clipping area.
      if (fitsCorner(box, rect, inset - 0.01) && fitsCorner(box, vis, 0) && clear(box)) return box;
    }
    return null;
  }
  function cornerHits(box, accepts) {
    if (typeof document.elementFromPoint !== 'function') return true;
    const { left, top, right, bottom } = box;
    return [[left+2,top+2],[right-2,top+2],[left+2,bottom-2],[right-2,bottom-2],[(left+right)/2,(top+bottom)/2]]
      .every(([x,y]) => accepts(document.elementFromPoint(x,y)));
  }
  function mediaHit(hit, el, owner, own, nativeControl = NATIVE_CONTROL) {
    if (hit === el || own(hit)) return true;
    let control;
    if (typeof nativeControl === 'function') {
      for (control = hit; control && !nativeControl(control); control = control.parentElement) {}
    } else control = hit?.closest?.(nativeControl);
    return Boolean(hit && (owner?.contains?.(hit) || hit.contains?.(el)) && (!control || control.contains(el)));
  }
  const playerCorners = new WeakMap();
  function playerCorner(video, host, w, h, own, blocked) {
    const rect = video.getBoundingClientRect(), vis = visibleMedia(video,rect);
    const bounds = host.getBoundingClientRect();
    vis.left=Math.max(vis.left,bounds.left);vis.right=Math.min(vis.right,bounds.right);
    vis.top=Math.max(vis.top,bounds.top);vis.bottom=Math.min(vis.bottom,bounds.bottom);
    const sig = [rect.width,rect.height,window.innerWidth,window.innerHeight,w,h].join(':');
    const previous = playerCorners.get(video);
    const order = previous?.sig === sig ? [previous.corner] : TOP_RIGHT;
    const spot = mediaCorner(rect,vis,w,h,8,order,box=>
      (!blocked || box.right<=blocked.left || box.left>=blocked.right || box.bottom<=blocked.top || box.top>=blocked.bottom) &&
      cornerHits(box,hit=>mediaHit(hit,video,host,own)));
    if(spot)playerCorners.set(video,{corner:spot.corner,sig});
    return spot && {
      x:spot.left,y:spot.top,
      left:spot.left-bounds.left-(host.clientLeft || 0)+(host.scrollLeft || 0),
      top:spot.top-bounds.top-(host.clientTop || 0)+(host.scrollTop || 0),
    };
  }
  globalThis.MediaLatchInlineGeometry = { visibleMedia, cornerBox, fitsCorner, mediaCorner, cornerHits, mediaHit, playerCorner, TOP_RIGHT, TOP_LEFT, BOTTOM_LEFT, NATIVE_CONTROL };
})();
