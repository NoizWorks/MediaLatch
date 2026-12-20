(() => {
  globalThis.__medialatchInlineSites.pinterest = core => {
  const { BOTTOM_LEFT, K, NATIVE_CONTROL, controlSize, cornerBox, createControl, directFormatChoice, fitsCorner, here, mediaCorner, on, visibleMedia } = core;


  function pinterestHandler() {
    const P=globalThis.MediaLatchPinterest,C={...K,Z:2147483000};let ctl;
    const snapshot=el=>P.snapshot(el,here()),holds=s=>P.same(s,snapshot(s?.elRef.deref()));
    const anchors=new WeakMap();
    const surfaceOf=el=>el.closest('a[href*="/pin/"], '+P.CLOSEUP_MEDIA);
    const hitStack=(x,y)=>document.elementsFromPoint(x,y).filter(node=>!ctl.own(node));
    function safeHit(hits,el,owner,surface) {
      for(const node of hits.slice(0,C.MAX_STACK)){
        if(node===el || node===surface)return true;
        const control=node.closest(NATIVE_CONTROL);
        if(!owner.contains(node) || (control && !control.contains(el)))return false;
      }
      return false;
    }
    const layoutOwner=(el,owner)=>el.closest('[data-test-id="pin-closeup-content"], [data-test-id="pin-closeup-body"], [data-test-id="closeup-body"]') || owner;
    function obstacles(owner,el) {
      return Array.from(owner.querySelectorAll(NATIVE_CONTROL+', [data-test-id], [aria-label], span')).filter(node=>
        node!==el && !node.contains(el) && !ctl.own(node) &&
        (node.matches(NATIVE_CONTROL) || node.matches('[data-test-id], [aria-label]') || node.childElementCount===0 && node.textContent.trim())
      );
    }
    function plan(el,snap,follow=false) {
      const owner=layoutOwner(el,snap.ownerRef.deref()),r=el.getBoundingClientRect();
      const {w,h}=controlSize(C,false,false,directFormatChoice(snap));
      const vis=visibleMedia(el,r);
      if(!owner || r.width<C.MIN_W || r.height<C.MIN_H || vis.right<=vis.left || vis.bottom<=vis.top)return null;
      const surface=surfaceOf(el) || snap.ownerRef.deref(), previous=anchors.get(snap);
      const nodes=follow && previous?previous.nodes:obstacles(owner,el);
      const clear=box=>{
        for(const node of nodes){
          const o=node.getBoundingClientRect();
          if(o.left>=box.left+w+2 || o.right<=box.left-2 || o.top>=box.top+h+2 || o.bottom<=box.top-2 || !o.width || !o.height)continue;
          if(!node.matches(NATIVE_CONTROL) && (o.width>240 || o.height>80 || node.querySelector(NATIVE_CONTROL) ||
            (!node.hasAttribute('aria-label') && (node.childElementCount || !node.textContent.trim()))))continue;
          if(node.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false;
        }
        // Hit testing also catches clipping and site overlays outside the pin's own DOM.
        return [[1,1],[w-1,1],[w/2,h/2],[1,h-1],[w-1,h-1]].every(([dx,dy])=>
          safeHit(hitStack(box.left+dx,box.top+dy),el,owner,surface));
      };
      const at=(corner,offset)=>{
        const box=cornerBox(r,w,h,C.INSET,corner);
        if(offset===undefined)return box;
        const top=r.top+offset;
        return {...box,top,bottom:top+h,offset};
      };
      const fits=box=>fitsCorner(box,vis,0) && fitsCorner(box,r,C.INSET-0.01);
      const last=previous && at(previous.corner,previous.offset);
      const locked=previous && (follow || !fitsCorner(last,vis,0)) && previous.width===r.width && previous.height===r.height && previous.viewport===innerWidth+':'+innerHeight;
      let box=(last && fits(last) && clear(last) && last) ||
        (!locked && mediaCorner(r,vis,w,h,C.INSET,BOTTOM_LEFT,clear));
      // Allow an interior slot after a native control takes the last corner, or on a pin clipped at both vertical edges.
      if(!box && !locked && (last || r.top+C.INSET<vis.top && r.bottom-C.INSET>vis.bottom)){
        const start=vis.top-r.top+C.INSET,end=vis.bottom-r.top-C.INSET-h;
        const slots=[end,(start+end)/2].flatMap(offset=>['bl','br'].map(corner=>at(corner,offset)));
        box=slots.find(slot=>fits(slot) && clear(slot));
      }
      if(!box && !last)return null;
      if(box)anchors.set(snap,{corner:box.corner,offset:box.offset,nodes,width:r.width,height:r.height,viewport:innerWidth+':'+innerHeight});
      const lay=box || last;
      return {n:1,compact:false,lay:{...lay,vis,hidden:!box,sig:[lay.corner,lay.offset,w,h].join(':')}};
    }
    ctl=createControl(c=>({name:'pinterest',K:C,fixed:true,align:'flex-start',hideOn:[],rearmOn:['scroll','resize','popstate'],keepScrollTarget:true,allowContainedAnchor:true,formats:directFormatChoice,
      candidate(stack){
        const hits=stack.filter(node=>!c.own(node));
        const surface=hits.slice(0,C.MAX_STACK).map(surfaceOf).find(Boolean);
        // A link can receive hits for its sole image when Pinterest disables the image's pointer events.
        const media=surface?.querySelectorAll('img,video');
        let el=hits.find(node=>['IMG','VIDEO'].includes(node.tagName)) || (media?.length===1?media[0]:null);
        if(!el && P.pin(here()))for(const node of hits.slice(0,6)){
          if(node===document.body || node===document.documentElement || node.matches('main,[role="main"]'))break;
          const children=node.querySelectorAll('img,video');
          if(children.length===1 && snapshot(children[0])){el=children[0];break;}
        }
        const snap=snapshot(el), r=snap && el.getBoundingClientRect();
        if(!r || c.st.x<r.left || c.st.x>r.right || c.st.y<r.top || c.st.y>r.bottom) return null;
        const owner=snap.ownerRef.deref();
        if(!safeHit(hits,el,layoutOwner(el,owner),surfaceOf(el) || owner))return null;
        return {el,kind:snap.kind};
      },snapshot,holds,plan,heldPlan:(el,s)=>plan(el,s,true),
      focusTarget(t){const el=['IMG','VIDEO'].includes(t?.tagName)?t:t?.querySelector?.('video,img');return el && snapshot(el)?{el,kind:el.tagName==='VIDEO'?'video':'image'}:null;},
      showDetail:(_el,s)=>({postId:s.id}),
      watch(observer,el,s){observer.observe(layoutOwner(el,s.ownerRef.deref()),{subtree:true,childList:true,attributes:true,attributeFilter:['src','srcset','poster','href','data-test-pin-id','class','style','hidden']});},
      prepare(_which,shown,cid){const fresh=shown && snapshot(shown.elRef.deref());if(!P.same(shown,fresh) || plan(fresh.elRef.deref(),shown,true)?.lay.hidden!==false)return {gate:'TARGET_CHANGED'};
        return {key:fresh.id+'|'+fresh.src,store:'pending',entry:{snap:fresh,cid},action:'PINTEREST_INLINE_SAVE',start:()=>({postId:fresh.id})};},
      proof:{PINTEREST_INLINE_OWNER:{phase:'proof',detail:()=>null,run(m){const entry=c.pending.get(m.token);c.pending.delete(m.token);
        if(!entry || Date.now()-entry.at>C.TOKEN_TTL || !holds(entry.snap))return {ok:false,reason:'STALE_OWNER'};
        const s=entry.snap;return {ok:true,media:{id:s.id,src:s.src,poster:s.poster,kind:s.kind,postUrl:s.postUrl}};
      }}}
    }));
    on(document,'load',e=>{
      if(e.target?.tagName!=='IMG' || ctl.st.snap || ctl.st.timer)return;
      const r=e.target.getBoundingClientRect(),{x,y}=ctl.st;
      if((x || y) && x>=r.left && x<=r.right && y>=r.top && y<=r.bottom)ctl.evaluate();
    },true);
    return ctl;
  }
  return pinterestHandler;
  };
})();
