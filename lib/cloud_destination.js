// Cloud destinations: the validated destination object a save captures, the exact vendor endpoints and the error catalogue.
// Pure (no storage, no network): loaded by the worker, the offscreen document and the extension pages. No credential or token ever enters this file.
(function(root){
  const SAVE_PROVIDERS=Object.freeze(['google_drive','yandex_disk','mega']);
  const PROVIDERS=Object.freeze([...SAVE_PROVIDERS,'telegram']);
  // The application-owned logical root of each provider. A Drive "MediaLatch" folder / the Yandex application folder (app:/); never a user path.
  const ROOT=Object.freeze({google_drive:'MediaLatch',yandex_disk:'app:/',mega:'MediaLatch'});
  const SCOPE=Object.freeze({google_drive:'https://www.googleapis.com/auth/drive.file',yandex_disk:'cloud_api:disk.app_folder'});
  // The OPTIONAL Yandex Disk-information right (read-only Disk information: total/used space). It is requested only through the explicit capacity consent (`optional_scope`); the base scope stays required.
  const INFO_SCOPE=Object.freeze({yandex_disk:'cloud_api:disk.info'});
  const ACCOUNT=/^[A-Za-z0-9_.:+-]{1,128}$/, ISSUER=/^[A-Za-z0-9_.:-]{1,200}$/;
  const CHANNEL=/^-(?:100[0-9]{3,16}|[1-9][0-9]{12,15})$/;
  const TELEGRAM_PINS_KEY='pinnedTelegramChannels', TELEGRAM_PINS_MAX=20;
  function telegramPins(value){
    const ids=new Set();
    if(Array.isArray(value))for(const id of value){
      if(typeof id==='string' && CHANNEL.test(id))ids.add(id);
      if(ids.size===TELEGRAM_PINS_MAX)break;
    }
    return [...ids];
  }
  const isProvider=p=>PROVIDERS.includes(p);
  // A private cloud receipt id; never a native integer download id and never a chosen-directory receipt ("file:job-...").
  const isCloudId=id=>typeof id==='string' && /^cloud:job-[a-zA-Z0-9-]{1,80}$/.test(id);
  /** The explicit discriminated destination of one operation: provider, stable account identity, issuing OAuth client (the application whose folder it is)
   *  and logical root are pinned at capture. A credential from another issuing application or account is a different destination. */
  function validDestination(d){
    return Boolean(d && typeof d==='object' && !Array.isArray(d) && d.kind==='cloud' && isProvider(d.provider) && typeof d.account==='string' && ACCOUNT.test(d.account) && typeof d.issuer==='string' && ISSUER.test(d.issuer) && (d.provider==='telegram'?typeof d.root==='string' && CHANNEL.test(d.root) && (d.delivery===undefined || d.delivery==='document' || d.delivery==='media'):d.root===ROOT[d.provider] && d.delivery===undefined) && Object.keys(d).length===(d.delivery===undefined?5:6));
  }
  /** Prefix of every cached folder id of one issuer+account (the cache never crosses either). */
  const cachePrefix=(provider,issuer,account)=>({google_drive:'g',yandex_disk:'y',mega:'m',telegram:'t'}[provider])+'|'+issuer+'|'+account+'|';
  /** What the pages may see of a destination: the provider only (never the account identity). */
  const publicDestination=d=>validDestination(d)?{kind:'cloud',provider:d.provider}:null;

  /** A provider byte count: a nonnegative safe integer, as a decimal string (Google int64) or a JSON number (Yandex). Anything else, including -0, is null. */
  function byteCount(v,kind){
    const n=kind==='string'?(typeof v==='string' && /^(?:0|[1-9][0-9]{0,15})$/.test(v)?Number(v):NaN):typeof v==='number'?v:NaN;
    return Number.isSafeInteger(n) && n>=0 && !Object.is(n,-0)?n:null;
  }
  // The capacity states a page may see. Absent (never read) is not a state: it is the lack of a capacity object.
  const CAPACITY_STATES=Object.freeze(['ok','unlimited','unknown','denied','unavailable']);

  // Exact vendor endpoints. Authorization is only ever attached to these.
  const API=Object.freeze({
    google_drive:Object.freeze({origin:'https://www.googleapis.com',paths:Object.freeze(['/drive/v3/','/upload/drive/v3/'])}),
    yandex_disk:Object.freeze({origin:'https://cloud-api.yandex.net',paths:Object.freeze(['/v1/disk/'])}),
    yandex_login:Object.freeze({origin:'https://login.yandex.ru',paths:Object.freeze(['/info'])}),
    // Google's access-token inspection endpoint (POST, credential in the Authorization header, no query and no body) and revocation; fixed, never caller-supplied.
    google_tokeninfo:Object.freeze({origin:'https://oauth2.googleapis.com',paths:Object.freeze(['/tokeninfo','/revoke'])}),
    yandex_oauth:Object.freeze({origin:'https://oauth.yandex.ru',paths:Object.freeze(['/authorize','/token'])})
  });
  function parse(url){try{const u=new URL(url);return u.protocol==='https:' && !u.username && !u.password && !u.port && !u.hash?u:null;}catch(_){return null;}}
  /** A vendor API URL that may carry an Authorization header: exact origin, a documented path prefix, no credentials, port or fragment. */
  function apiUrl(api,url){const u=parse(url),a=API[api];return Boolean(u && a && u.origin===a.origin && a.paths.some(p=>p.endsWith('/')?u.pathname.startsWith(p):u.pathname===p));}
  /** Drive can return uploadType or upload_protocol in its session URI. Keep the exact Google endpoint and bounded, unique parameters. */
  function driveSession(url){
    const u=parse(url);if(!u || u.origin!==API.google_drive.origin || u.pathname!=='/upload/drive/v3/files')return false;
    // session_crd is an opaque Google session credential: retain the original URI privately, never log or reconstruct it.
    const q=u.searchParams,keys=[...q.keys()],allowed={uploadType:/^resumable$/,upload_protocol:/^resumable$/,upload_id:/^[A-Za-z0-9_.~-]{8,1024}$/,session_crd:/^[A-Za-z0-9_.~-]{1,1024}$/,
      alt:/^json$/,fields:/^[A-Za-z0-9_(),*/]{1,256}$/,supportsAllDrives:/^(true|false)$/,supportsTeamDrives:/^(true|false)$/};
    return url.length<=2048 && keys.length===new Set(keys).size && q.has('upload_id') && (q.has('uploadType') || q.has('upload_protocol')) && keys.every(k=>Object.hasOwn(allowed,k) && allowed[k].test(q.get(k)));
  }
  // The Yandex one-time upload address: the documented sample is https://uploader1d.dst.yandex.net/upload-target/...; the vendor documents no host list,
  // so only these Yandex-owned uploader label shapes on port 443 are accepted. Authorization is never sent to it.
  const YANDEX_UPLOADER=/^uploader[0-9a-z-]{0,24}\.(?:dst|disk)\.yandex\.net$/;
  function yandexUpload(url){const u=parse(url);return Boolean(u && url.length<=4096 && YANDEX_UPLOADER.test(u.hostname) && u.pathname.startsWith('/upload-target/'));}

  /** The relative output path (the one the shared path builder produced), validated into segments. */
  function parts(path,FolderPath){
    if(typeof path!=='string' || !path || path.length>FolderPath.LIMITS.relativePath)throw Error('INVALID_FILENAME');
    const p=path.split('/');
    if(p.length>FolderPath.LIMITS.rootDepth*2+2 || p.some(s=>!s || FolderPath.normalizeSegment(s)!==s))throw Error('INVALID_FILENAME');
    return p;
  }
  // Error catalogue: only these codes (and the existing manager ones) ever leave the cloud layer; raw provider text never does.
  const CODES=Object.freeze(['CLOUD_MFA_REQUIRED','CLOUD_LOGIN_INVALID','CLOUD_TELEGRAM_API_INVALID','CLOUD_TELEGRAM_DISCONNECT_FAILED','CLOUD_TELEGRAM_PHONE_INVALID','CLOUD_TELEGRAM_PHONE_UNSUPPORTED','CLOUD_TELEGRAM_PHONE_RELOAD','CLOUD_TELEGRAM_CODE_EXPIRED','CLOUD_CHANNEL_INVALID','CLOUD_CHANNEL_IS_BOT','CLOUD_CHANNEL_DENIED','CLOUD_CHANNEL_LIMIT','CLOUD_FILE_TOO_LARGE','CLOUD_MEDIA_REJECTED','CLOUD_NOT_CONFIGURED','CLOUD_NOT_CONNECTED','CLOUD_RECONNECT_REQUIRED','CLOUD_ACCOUNT_CHANGED','CLOUD_AUTH_FAILED','CLOUD_QUOTA','CLOUD_RATE_LIMIT','CLOUD_UNAVAILABLE','CLOUD_FOLDER_FAILED','CLOUD_UPLOAD_FAILED','CLOUD_PROTOCOL','CLOUD_UNSUPPORTED','CLOUD_BUSY','CLOUD_CANCELLED','CLOUD_CONNECT_FAILED','CLOUD_CONNECT_CANCELLED','CLOUD_CONNECT_TIMEOUT','CLOUD_TOKEN_INVALID','CLOUD_TOKEN_API_KEY']);
  const code=(e,fallback)=>{const m=e && typeof e.message==='string'?e.message:'';return /^[A-Z][A-Z0-9_]{1,47}$/.test(m)?m:fallback;};
  root.MediaLatchCloud={PROVIDERS,SAVE_PROVIDERS,ROOT,SCOPE,INFO_SCOPE,CODES,API,isProvider,isCloudId,validDestination,cachePrefix,ISSUER,CHANNEL,publicDestination,apiUrl,driveSession,yandexUpload,parts,code,ACCOUNT,byteCount,CAPACITY_STATES,TELEGRAM_PINS_KEY,TELEGRAM_PINS_MAX,telegramPins};
})(globalThis);
