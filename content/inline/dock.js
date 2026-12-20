// Shared inline dock markup and styles.
globalThis.MediaLatchInlineDock = (() => {
  const DOCK_CELL = 32, POST_GAP = 6;
  // The album dock clips its reserved left edge without moving the primary buttons. The keyboard ring stays inside the dock.
  const DOCK_CSS = `
    button{all:initial;box-sizing:border-box}
    .controls{position:relative;display:flex;align-items:flex-start;gap:${POST_GAP}px;width:100%;height:100%;font:600 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif}
    .dock{position:relative;isolation:isolate;box-sizing:border-box;display:flex;flex:1;min-width:0;height:100%;overflow:hidden;border-radius:10px;background-clip:padding-box;background:linear-gradient(rgba(24,24,31,.88),rgba(12,12,16,.92));color:#fff;box-shadow:inset 0 1px rgba(255,255,255,.08),0 2px 8px rgba(0,0,0,.4);font:600 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif}
    .dock::after{content:"";position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 1px rgba(255,255,255,.22);pointer-events:none}
    .dock[data-layout="stack"]{flex-direction:column;font-size:10.5px}
    .group{display:flex;flex:1 1 0;min-width:0;min-height:0}
    .group.local{flex:none;width:100%}
    .dock[data-layout="wide"][data-cloud="true"] .group.local{width:var(--ml-local-width,${DOCK_CELL}px)}
    .dock[data-layout="stack"] .group.local{flex:1 1 0}
    .group>button+button{border-left:1px solid rgba(255,255,255,.2)}
    .local>button:first-child{flex:none;width:var(--ml-primary-width,${DOCK_CELL}px)}
    .dock[data-layout="stack"] .local>button:first-child{flex:1 1 0;width:auto}
    .local>button.format-gif{flex:none;width:${DOCK_CELL}px}
    .local>button.format-gif:not([data-save-state])>svg,.local>button.format-gif[data-save-state]>span{display:none}
    .sep{flex:none;align-self:stretch;width:1px;margin:0;background:rgba(255,255,255,.2)}
    .dock[data-layout="stack"] .sep{width:100%;height:1px}
    .controls button{--ml-hover:rgba(255,255,255,.16);flex:1 1 0;min-width:24px;min-height:24px;display:flex;align-items:center;justify-content:center;gap:4px;color:#fff;cursor:pointer;font:inherit;white-space:nowrap}
    .controls button[data-count]{font-variant-numeric:tabular-nums;font-weight:600;letter-spacing:-.02em;gap:1px}
    .local>button[data-count],.copy>button{--ml-hover:rgba(244,63,94,.25)}
    .group>button[data-cloud-scope]{--ml-hover:rgba(56,189,248,.24)}
    .group>button[data-cloud-scope="all"]{--ml-hover:rgba(45,212,191,.33)}
    .post{position:relative;isolation:isolate;display:flex;flex:0 0 ${DOCK_CELL}px;height:${DOCK_CELL}px;overflow:hidden;border-radius:8px;background-clip:padding-box;background:rgba(24,25,28,.92);color:#fff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.22),0 1px 4px rgba(0,0,0,.5)}
    .post>button{border-radius:inherit;--ml-hover:rgba(42,171,238,.26)}
    :where(.dock[data-layout="stack"][data-cloud="true"])+.post{height:100%;border-radius:10px}
    .copy{position:absolute;right:calc(100% + 4px);top:0;width:32px;height:32px;pointer-events:auto}
    :where(.dock[data-layout="stack"][data-cloud="true"])~.copy{top:calc(50% - 16px)}
    .copy>button{width:32px;height:32px;border-radius:8px;background:rgba(24,25,28,.92);box-shadow:inset 0 0 0 1px rgba(255,255,255,.22),0 1px 4px rgba(0,0,0,.5)}
    .controls svg{width:18px;height:18px;flex:none;pointer-events:none}
    .controls button>span:empty,.dock[data-layout="stack"] .local>button:first-child>span{display:none}
    .controls .dock[data-layout="stack"] button{padding-inline:3px;gap:2.5px}
    .controls .dock[data-layout="stack"] button>svg{width:16px;height:16px}
    .controls .dock[data-layout="stack"][data-cloud="true"] button>svg{width:15px;height:15px}
    .controls .dock button[data-count]{gap:1px}
    .controls .dock .group>button[data-count]>svg{width:12px;height:12px}
    .controls .dock .group>button[data-count="99+"]>svg{width:8px;height:8px}
    .dock[data-layout="stack"] button[data-count][data-save-state="saving"]>span{display:none}
    @media(hover:hover) and (pointer:fine){.controls button:where(:not([data-save-state="saved"])):hover{background-color:var(--ml-hover)}}
    .controls button:focus-visible{outline:2px solid #a5c8ff;outline-offset:-2px;background-color:var(--ml-hover)}
    .controls button[aria-busy="true"]{background:rgba(255,255,255,.22);cursor:progress}
    .controls button[data-save-state="saved"]{background:rgba(6,78,59,.8);color:#6ee7b7;box-shadow:inset 0 0 0 1px rgba(52,211,153,.4)}
    .controls button[data-save-state="failed"]{color:#fda4af}
    :host([data-motion="full"]) .controls button>:is(svg,span){transition:scale 100ms cubic-bezier(.22,1,.36,1)}
    :host([data-motion="full"]) .controls button:active>:is(svg,span){scale:.91}
    :host([data-motion="full"]) .post button>svg{transition:scale 100ms ease-out,translate 140ms cubic-bezier(.22,1,.36,1)}
    @media(hover:hover) and (pointer:fine){:host([data-motion="full"]) .post button:hover>svg{translate:1px -1px}}
    :host([data-motion="full"]) .controls button[data-save-state="saving"]>svg{animation:ml-inline-saving .9s linear infinite}
    :host([data-motion="full"]) .controls button[data-save-state="saved"]>svg{animation:ml-inline-saved 150ms ease-out}
    @media(prefers-reduced-motion:no-preference){:host(:not([data-motion])) .controls button[data-save-state="saving"]>svg{animation:ml-inline-saving .9s linear infinite}}
    @keyframes ml-inline-saving{to{transform:rotate(360deg)}}
    @keyframes ml-inline-saved{from{opacity:.4}}
    .controls [hidden]{display:none!important}
    .dock[data-slide="true"],.dock[data-slide="true"]+.post{pointer-events:auto}
    @media(hover:hover) and (pointer:fine){
      .dock[data-slide="true"]{background:none;box-shadow:none;pointer-events:none}
      .dock[data-slide="true"]::before{content:"";position:absolute;inset:0;border-radius:inherit;background:linear-gradient(rgba(24,24,31,.88),rgba(12,12,16,.92));box-shadow:inset 0 1px rgba(255,255,255,.08),inset 0 0 0 1px rgba(255,255,255,.22),0 2px 8px rgba(0,0,0,.4);transform:translate3d(var(--dock-shift,46px),0,0);pointer-events:none}
      .dock[data-slide="true"]::after{inset:0 0 0 56px;border-radius:0 10px 10px 0;box-shadow:inset -1px 0 0 rgba(255,255,255,.22)}
      .dock[data-slide="true"]>:is(.group,.sep){position:relative;z-index:1}
      .dock[data-slide="true"] :is(.local>button:not([data-count]),.group:not(.local) button){pointer-events:auto}
      .dock[data-slide="true"] .local>button[data-count]{order:-1;border-left:0;position:relative;overflow:hidden;border-radius:10px 0 0 10px;background:transparent!important;box-shadow:none!important;pointer-events:none}
      /* The visible sliding surface is the only pointer target for Save all. */
      .dock[data-slide="true"] .local>button[data-count]::before{content:"";position:absolute;inset:0;border-radius:10px 0 0 0;transform:translate3d(var(--dock-shift,46px),0,0);pointer-events:auto}
      .dock[data-slide="true"] .local>button[data-count]:is(:hover,:focus-visible)::before{background:var(--ml-hover)}
      .dock[data-slide="true"] .local>button[data-count][aria-busy="true"]::before{background:rgba(255,255,255,.22)}
      .dock[data-slide="true"] .local>button[data-count][data-save-state="saved"]::before{background:rgba(6,78,59,.8);box-shadow:inset 0 0 0 1px rgba(52,211,153,.4)}
      .dock[data-slide="true"] .local>button:first-child{border-left:1px solid rgba(255,255,255,.15)}
      .dock[data-slide="true"]:is(:hover,:focus-within,:has(button[aria-expanded="true"],button[data-count][aria-busy="true"])){--dock-shift:0px;--all-label:1;--all-count:0}
      .dock[data-slide="true"] .local>button[data-count]>:is(svg,span){position:relative;z-index:1;opacity:var(--all-label,0)}
      .dock[data-slide="true"] .local>button[data-count]::after{content:attr(data-count);position:absolute;inset:0 0 0 auto;z-index:1;width:26px;display:grid;place-items:center;pointer-events:none;opacity:var(--all-count,1)}
      .dock[data-slide="true"] .local>button[data-count][data-save-state="saved"]::after{content:"✓" attr(data-count)}
      .dock[data-slide="true"] .local>button[data-count][data-save-state="failed"]::after{content:"↻" attr(data-count)}
      :host([data-motion="full"]) :is(.dock[data-slide="true"],.dock[data-slide="true"] .local>button[data-count])::before{transition:transform 150ms cubic-bezier(.22,1,.36,1)}
      :host([data-motion="full"]) .dock[data-slide="true"] .local>button[data-count]>:is(svg,span),:host([data-motion="full"]) .dock[data-slide="true"] .local>button[data-count]::after{transition:opacity 120ms ease-out,scale 100ms ease-out}
    }
    @media(forced-colors:active){.post{background:Canvas;color:CanvasText;outline:1px solid CanvasText;box-shadow:none}.dock{background:Canvas;color:CanvasText;box-shadow:none}.dock::after{box-shadow:inset 0 0 0 1px CanvasText}.dock[data-slide="true"]::before{background:Canvas;box-shadow:inset 0 0 0 1px CanvasText}.dock[data-slide="true"]::after{box-shadow:inset -1px 0 0 CanvasText}.controls button,.controls button[data-save-state]{--ml-hover:ButtonFace;color:ButtonText;background:ButtonFace;box-shadow:none}.dock[data-slide="true"] .local>button[data-count]::before{background:ButtonFace;box-shadow:none}.controls button:focus-visible{outline-color:Highlight}.sep{background:CanvasText}}
  `;
  function makeDock(root, css = "") {
    const host=root.host||root;
    if(!host.hasAttribute?.('data-motion'))globalThis.MediaLatchCopyKit?.bindInlineMotion?.(host);
    const kit = globalThis.MediaLatchCopyKit;
    const style = document.createElement('style'); style.textContent = DOCK_CSS + (kit?.inlineHintStyle || '') + css; root.appendChild(style);
    const part = (cls) => { const el = document.createElement('div'); el.setAttribute('class', cls); return el; };
    const controls=part('controls'),dock = part('dock'), local = part('group local'), sep = part('sep'), cloud = part('group'), post=part('post'), copy=part('copy');
    dock.setAttribute('data-layout', 'wide'); sep.setAttribute('aria-hidden', 'true');
    for (const el of [sep, cloud, post]) el.setAttribute('hidden', '');
    for (const el of [local, sep, cloud]) dock.appendChild(el);
    controls.appendChild(dock);controls.appendChild(post);controls.appendChild(copy);root.appendChild(controls);
    return { dock, local, cloud, sep, post, copy, placeHint: kit?.inlineHint?.(controls, dock) };
  }
  return { makeDock, DOCK_CELL, POST_GAP };
})();
