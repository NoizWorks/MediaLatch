// Page credit is display metadata. Only the normal media resolver may select bytes for a draft.
(() => {
  const families={
    dan:['donmai.us','aibooru.online'],
    gel:['gelbooru.com','safebooru.org','rule34.xxx','realbooru.com','tbib.org','xbooru.com','hypnohub.net','curveybooru.com','inkbooru.com','mspabooru.com','yakui.ru'],
    moe:['yande.re','konachan.com','konachan.net','sakugabooru.com','lolibooru.moe'],
    e6:['e621.net','e926.net','e6ai.net'],
    sankaku:['sankakucomplex.com','sankaku.app'],
    philomena:['derpibooru.org','furbooru.org','manebooru.art','ponerpics.org','ponybooru.org','twibooru.org'],
    shimmie:['rule34.paheal.net','soybooru.com'],
    szuru:['snootbooru.com','equibooru.eu'],
    piwigo:['piwigo.com','piwigo.org'],
    zerochan:['zerochan.net'],
    animePictures:['anime-pictures.net']
  };
  const domains=Object.values(families).flat();
  const family=host=>Object.keys(families).find(key=>families[key].some(domain=>host===domain||host.endsWith('.'+domain)));
  const sources={
    dan:'#post-info-source',
    gel:'#tag-list li',
    moe:'#stats li',
    e6:'#post-info-source,#post-source,#post-sources li,.source-link',
    sankaku:'#stats li,#post-info li,#post-info-source,.source-link,[data-source-url]',
    philomena:'.image-source,.image-source-link',
    shimmie:'#info .source,#post-info li,#stats li,a[rel="source"]',
    szuru:'.post-source,.source',
    piwigo:'#Source,.imageSource',
    zerochan:'#source,.source',
    animePictures:'.post_content .source,#source'
  };
  const artistTags={
    dan:'.tag-type-1 .search-tag,[data-tag-category="1"] .search-tag',
    gel:'.tag-type-artist a.search-tag,.tag-type-artist a[href*="tags="],.tag-type-artist a[href*="tag="]',
    moe:'.tag-type-artist a.search-tag,.tag-type-artist a[href*="tags="]',
    e6:'.artist-tag-list .search-tag,li[data-category="1"] .search-tag,.category-1 .search-tag',
    sankaku:'.tag-type-artist a.search-tag,.tag-type-artist a[href*="tags="],[data-tag-type="artist"] a[href]',
    philomena:'.tag[data-tag-category="artist"] .tag__name,[data-tag-name^="artist:"] .tag__name,.tag[data-tag-category="artist"] a',
    shimmie:'.tag_artist .tag_name,.tag_artist a[href*="list"],.tag-type-artist a[href]',
    szuru:'.tag-list .artist a,.tag-list [data-category="artist"] a',
    piwigo:'#Author',
    zerochan:'#artist,[itemprop="creator"]',
    animePictures:'.tag_artist a,.tag_type_artist a'
  };
  const postMedia='#image,#img,#main-image,#main_image,#image-container img,#image-container video,#post-content img,#post-content video,#post-image,#post-image-container img,#post-image-container video,#image-display img,#image-display video,.image-show-container img,.image-show-container video,.post-view .post-content img,.post-view .post-content video,#theMainImage,#theImage img,.large-sample img,.post_content img,#gelcomVideoPlayer,#gelcomVideoContainer video';
  function sourceUrl(value){
    if(typeof value!=='string')return '';
    const raw=value.trim();
    if(!raw||raw.length>2048||/[\s\\\x00-\x1f\x7f]/.test(raw))return '';
    const input=/^[a-z\d.-]+\.[a-z]{2,}(?::\d+)?\//i.test(raw)?'https://'+raw:raw.startsWith('//')?'https:'+raw:raw;
    if(!/^https?:\/\//i.test(input))return '';
    try{
      const url=new URL(input);
      return ['http:','https:'].includes(url.protocol)&&url.hostname&&!url.username&&!url.password?url.href:'';
    }catch{return '';}
  }
  const text=value=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,' ').replace(/^\s*artist:\s*/i,'').replace(/\s+/g,' ').trim().slice(0,128):'';
  const handle=source=>{
    try{const url=new URL(source);return /^(?:www\.)?(?:x|twitter)\.com$/i.test(url.hostname)?/^\/([\w]{1,15})\/status\/\d+(?:\/|$)/.exec(url.pathname)?.[1] || '':'';}catch{return '';}
  };
  const rendition=value=>{
    try{
      const {hostname,pathname}=new URL(value);
      return /\/(?:_?thumbs?|thumbnails?|preview|previews|small|medium|samples?|large|180x180|360x360|720x720)\/|\/(?:jpeg)\/[a-f0-9]{32}\/|\/_data\/i\/upload\/|\/(?:sample|thumb|preview)[-_][a-f0-9]{16,}/i.test(pathname)||
        hostname==='r34t.paheal-cdn.net'||hostname==='s1.zerochan.net'||/\/img\/[^/]+\/[^/]+\/[^/]+\/\d+\/(?:small|medium|large|thumb)\./.test(pathname);
    }catch{return true;}
  };
  const originalPath=value=>{
    try{return /\/(?:original|images|_images|image|fullsize|full|data|o|img\/view|upload|generated\/content|content)\//i.test(new URL(value).pathname)&&!rendition(value);}
    catch{return false;}
  };
  function preferred(values){
    const urls=values.map(sourceUrl).filter(Boolean);
    const direct=value=>/\.(?:jpg|jpeg|png|webp|gif|mp4|webm)(?:[?#]|$)/i.test(value)||/^(?:pbs\.twimg\.com|i\.pximg\.net)$/.test(new URL(value).hostname);
    return urls.find(value=>!direct(value)) || urls[0] || '';
  }
  function credit(document,engine,page,card){
    const values=[];
    if(card){
      values.push(card.getAttribute('data-source'),card.getAttribute('data-source-url'));
    }else for(const row of document.querySelectorAll(sources[engine])){
      const raw=row.textContent?.trim() || '';
      if(row.matches('li')&&!/^source\s*:/i.test(raw)&&!row.closest('#post-sources'))continue;
      values.push(row.getAttribute('data-source-url'),row.getAttribute('href'));
      for(const a of row.querySelectorAll('a[href]'))values.push(a.getAttribute('href'));
      values.push(...raw.replace(/^source\s*:\s*/i,'').split(/\s+/));
    }
    const external=preferred(values);
    const artist=card?text(card.getAttribute('data-artist')):Array.from(document.querySelectorAll(artistTags[engine]),el=>text(el.textContent)).find(Boolean);
    return {sourceUrl:external || page,author:artist || handle(external)};
  }
  function postPage(value){
    try{
      const url=new URL(value);
      return /^\/(?:[a-z]{2}\/)?(?:posts?|post\/show|images|view)\/[a-z\d]+\/?$/i.test(url.pathname)||
        /^\/post\/view\/\d+\/?$/.test(url.pathname)||/^\/pictures\/view_post\/\d+/.test(url.pathname)||
        url.pathname==='/index.php'&&url.searchParams.get('page')==='post'&&url.searchParams.get('s')==='view'&&/^\d+$/.test(url.searchParams.get('id') || '')||
        /(?:^|[/?])picture(?:\.php)?\/\d+/.test(url.pathname+url.search)||
        family(url.hostname)==='piwigo'&&/\/picture\.php$/.test(url.pathname)&&(/^(?:\?\/\d+(?:\/|$)|\?\d+(?:&|$))/.test(url.search)||/^\d+$/.test(url.searchParams.get('id')||''))||
        family(url.hostname)==='zerochan'&&/^\/\d+\/?$/.test(url.pathname);
    }catch{return false;}
  }
  function selectedCredit(document,engine,current,linked,media){
    const page=linked||current;
    const card=linked?media.closest('article,li,span.thumb,[data-post-id]'):null;
    const owner=media.closest('[data-file-url],[data-original-file-url]');
    if(!card&&(!postPage(page)||!owner&&!media.matches(postMedia)))return null;
    const details=credit(document,engine,page,card);
    const href=owner?.getAttribute('data-file-url')||owner?.getAttribute('data-original-file-url');
    let original='';
    if(href)try{original=sourceUrl(new URL(href,document.baseURI).href);}catch{}
    return {page,...details,original};
  }
  globalThis.MediaLatchBooruInline={domains,family,sourceUrl,author:text,credit,selectedCredit,postPage,rendition,originalPath};
})();
