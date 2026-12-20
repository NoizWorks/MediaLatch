// Settings of the full page as a controller. Remaining keys and defaults follow the former popup/popup.js and
// popup/app.js:
// - "Saving" (subfolder, folder organization) and "Embed" (share hosts) are saved together by the
//   explicit "Save settings" action; nothing is written before it. "Saving" is edited per destination profile (PROFILES): the form shows the
//   profile of the chosen destination (setProfile); every profile keeps its own unsaved draft, a destination change saves or drops nothing, and
//   Save / Discard act on all profiles. A cloud profile is written merged into the latest stored object (only the fields this page changed).
//   Input is validated and normalized by the shared
//   folder rules (lib/folder_path.js, the same code the background uses); an over-long or too deep path is rejected, never
//   silently shortened. A share host outside its allow-list falls back to the configured preview default.
//   `dirty` compares these draft fields with the last successfully loaded/saved values; a selected directory handle that is not
//   yet written also counts. A failed save keeps the draft dirty and its error visible until the next attempt.
//   A save writes only the fields this page changed from what it loaded: another settings tab's newer destination or folder is
//   never put back by an unrelated edit (two tabs share one storage).
// - The success-notification preference (`notifySuccess`, default on) is saved immediately; a failed write reverts it to the last
//   stored value. An older read or write that finishes after a newer choice never overrides that choice (revision, as in theme.js).
//   A change written by another page (or the echo of this page's own write) is the newest stored value: a failed write reverts to it. While
//   none of this page's choices is being written it is also shown and outdates an older pending read. dispose() ends the subscription.
// - Messages are stored as catalogue keys (lib/i18n.js: '' | key | { key, vars }) and translated when rendered, so a language
//   change also re-renders a message that is already shown.
import { createStore } from './store.js';
import { translator } from './i18n.js';
import { uiLog } from './debuglog.js';
import { watchStorage } from './keys.js';
import { DEFAULT_THEME, knownTheme, normalizeTheme } from './theme.js';
import { I18n } from './i18n.js';
import '../../../lib/thumbnails.js';

import '../../../lib/feedback.js';
export const ALLOWED_HOSTS = Reflect.get(globalThis, 'ImageSaverFeedback').SHARE_HOSTS;
const embedField = key => key.endsWith('ShareHost') || key === 'stripShareTracking';

import '../../../lib/sites.js';
/** The author-folder choices of the Saving menu: [settings key, brand name], one per service of lib/sites.js. */
export const AUTHOR_SERVICES = Object.freeze(/** @type {readonly (readonly [string, string])[]} */ (Reflect.get(globalThis, 'MediaLatchSites').AUTHOR_SERVICES).map(([id, name]) => Object.freeze([id + 'AuthorFolders', name])));
const authorChoices = (/** @type {any} */ src) => Object.fromEntries(AUTHOR_SERVICES.map(([key]) => [key, src[key] === true]));

export const DEFAULTS = Object.freeze({
  askMp4Format: true,
  imageConversion: 'original',
  stripShareTracking: true,
  subfolder: 'SavedImages',
  filenameTemplate: 'original',
  filenameServices: 'all', // 'all' | list of service keys (lib/folder_path.js nameServiceList); an empty list turns naming off
  filenameDateSource: 'publication', // 'publication' | 'download' (the operation's start time)
  folderOrganizationMode: 'single',
  customFolderTemplate: '',
  siteSubfolderOverrides: Object.freeze({}),
  typeSubfolderOverrides: Object.freeze({}),
  booruAuthorFolders: false,
  saveDirectoryId: '',
  ...authorChoices({}),
  xShareHost: 'fixupx.com',
  igShareHost: 'oginstagram.com',
  ttShareHost: 'tnktok.com',
  youtubeShareHost: 'koutube.com',
  youtubeWatchShareHost: 'yfxtube.com',
  redditShareHost: 'vxreddit.com',
  pixivShareHost: 'phixiv.net',
  blueskyShareHost: 'fxbsky.app',
  threadsShareHost: 'fzthreads.com',
  twitchShareHost: 'fxtwitch.seria.moe',
  tumblrShareHost: 'tpmblr.com',
  bilibiliShareHost: 'vxbilibili.com',
});

/** Independent Saving profiles, one per destination. This PC stays in the top-level keys (every earlier version and reader keeps working); each cloud has
 *  one scoped object holding exactly PROFILE_FIELDS. The folder handle, format prompt, share hosts, accounts and credentials are never part of a profile.
 *  A cloud without an object inherits the PC policy; the first save that changes a policy writes the pre-edit PC policy into every missing object.
 *  worker/download_paths.js keeps the same key names and fields; tests/test_saving_profiles.js compares them. */
export const PROFILES = Object.freeze(['local', 'google_drive', 'yandex_disk', 'mega', 'telegram']);
export const PROFILE_STORAGE = Object.freeze({ google_drive: 'savingProfileGoogleDrive', yandex_disk: 'savingProfileYandexDisk', mega: 'savingProfileMega', telegram: 'savingProfileTelegram' });
export const PROFILE_FIELDS = Object.freeze(Object.keys(DEFAULTS).filter(key => !['saveDirectoryId','askMp4Format','imageConversion'].includes(key) && !embedField(key)));
const CLOUD_PROFILES = Object.freeze(Object.keys(PROFILE_STORAGE));
const PROFILE_KEYS = Object.freeze(Object.values(PROFILE_STORAGE));
const PROFILE_DEFAULTS = Object.freeze(Object.fromEntries(PROFILE_KEYS.map(key => [key, null])));
const PRESETS_KEY = 'namedSavingPresetsV1';
export const SAVING_PRESET_LIMIT = 12;
const PRESET_SIZE_LIMIT = 12000;
const FLAT_ONLY = Object.freeze(Object.keys(DEFAULTS).filter(key => !PROFILE_FIELDS.includes(key))); // folder handle, format prompt and share hosts: one value for every profile
const pick = (/** @type {any} */ src, /** @type {readonly string[]} */ keys) => Object.fromEntries(keys.map(key => [key, src[key]]));
const isObject = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The ready-made "Universal setup": site/author/type folders, every author service, date+time+site+author names for all services, dated by the download.
 *  Destination, root, folder labels and every unrelated preference are left alone. Applied to the drafts of all three profiles only; Save decides. */
export const UNIVERSAL_SETUP = Object.freeze({
  folderOrganizationMode: 'by_site_and_type',
  booruAuthorFolders: true,
  ...Object.fromEntries(AUTHOR_SERVICES.map(([key]) => [key, true])),
  filenameTemplate: 'date+time+site+author',
  filenameServices: 'all',
  filenameDateSource: 'download',
});

const EXAMPLE_EXT = Object.freeze({ pic: 'jpg', video: 'mp4', gif: 'gif' });
export const STATUS_MS = 2500;
/** Where the page notification card appears (lib/notice_renderer.js); a missing or unknown stored value is the default. */
export const NOTICE_CORNERS = Object.freeze(['bottom-right', 'bottom-left', 'top-right', 'top-left']);
export const NOTICE_DURATIONS = Object.freeze([2000,4000,8000,0]);
export const IMAGE_CONVERSION_FORMATS = Object.freeze(['original','auto','png','jpeg']);
const cleanDuration = value => NOTICE_DURATIONS.includes(value) ? value : 4000;
const cleanCorner = (v) => (NOTICE_CORNERS.includes(v) ? v : NOTICE_CORNERS[0]);

/** A stored/selected host inside its allow-list, otherwise the preview default. */
export function cleanHost(key, value) {
  return ALLOWED_HOSTS[key].includes(value) ? value : DEFAULTS[key];
}

/**
 * @param {{ chrome: any, FolderPath: any, setTimeout?: any, clearTimeout?: any, now?:()=>number }} deps
 */
export function createSettings(deps) {
  const { chrome: chromeApi, FolderPath } = deps;
  const exampleCreatedAt=(deps.now || Date.now)(),examplePublishedAt=exampleCreatedAt-86400000;
  const locks=deps.locks || globalThis.navigator?.locks;
  // Same-origin settings pages serialize their profile merge and import transactions, as update cooldown writes do.
  const mutate=write=>locks?.request?locks.request('medialatch-saving-profiles',()=>{if(disposed)throw Error('SETTINGS_CLOSED');return write();}):write();
  // shortcut: hosts without Web Locks keep best-effort writes; require a serialized writer before supporting them.
  const directory=deps.directory || (globalThis.indexedDB && globalThis.MediaLatchDirectory?globalThis.MediaLatchDirectory.database(globalThis.indexedDB):null);
  const chooseDirectory=deps.chooseDirectory || (()=>globalThis.showDirectoryPicker({id:'medialatch-media',mode:'readwrite',startIn:'downloads'}));
  let pendingHandle=null;
  let cachedDirectory=null,directoryRevision=0;
  const canonical=v=>v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
  let notifyRevision = 0; // bumped by every choice: an older read/write completion must not override a newer one
  let notifyStored = true; // the last value known to be in storage (the documented default until read)
  let notifyWrite = Promise.resolve(); // finish each write before starting the next choice
  let notifyWriting = 0; // choices of this page not yet written
  const setT = deps.setTimeout || globalThis.setTimeout;
  const clearT = deps.clearTimeout || globalThis.clearTimeout;
  const store = createStore({
    loaded: false,
    ...DEFAULTS,
    saving: false,
    dirty: false, dirtySections: [],
    profile: 'local', dirtyProfiles: [], // the Saving profile the form edits (PROFILES) and the profiles that differ from storage
    directoryName:'',picking:false,directoryError:'',directoryPermission:'',requestingDirectory:false,
    status: { message: '', type: '' }, // message: catalogue key or { key, vars }; type: 'success' | 'error' | ''
    notify: { checked: true, error: '' }, // error: catalogue key
    corner: { value: NOTICE_CORNERS[0], error: '' },
    duration: { value: 4000, error: '' },
    transfer: { preview: null, error: '', busy: false }, // the notification corner, saved immediately like notify
    presets: [], presetBusy:false, presetError:'',
  });
  let importing = false;
  let statusTimer = null;
  let disposed = false;
  let cornerStored = NOTICE_CORNERS[0], cornerRevision = 0, cornerWriting = 0, cornerWrite = Promise.resolve();
  let durationStored=4000,durationRevision=0,durationWriting=0,durationWrite=Promise.resolve();
  const unwatch = watchStorage(chromeApi, (changes, area) => {
    if(!disposed && area==='local' && changes[PRESETS_KEY]){
      try{store.setState({presets:presetList(changes[PRESETS_KEY].newValue || []),presetError:''});}catch{store.setState({presetError:'saving.presetsFailed'});}
    }
    if(!disposed && area==='local' && changes.noticeDurationMs){durationStored=cleanDuration(changes.noticeDurationMs.newValue);if(!durationWriting){durationRevision++;store.setState({duration:{value:durationStored,error:''}});}}
    if (!disposed && area === 'local' && changes.noticeCorner) {
      cornerStored = cleanCorner(changes.noticeCorner.newValue);
      if (!cornerWriting) { cornerRevision++; store.setState({ corner: { value: cornerStored, error: '' } }); }
    }
    if (disposed || area !== 'local' || !changes.notifySuccess) return;
    notifyStored = changes.notifySuccess.newValue !== false;
    if (notifyWriting) return; // the pending choice stays shown; its completion (or rollback to this value) decides
    notifyRevision++;
    store.setState({ notify: { checked: notifyStored, error: '' } });
  });
  let stored = null; // the PC draft fields (policy, folder handle id, share hosts) as last loaded or saved
  let storedProfiles = null; // { google_drive, yandex_disk }: the policy of each cloud as last loaded or saved (a cloud never saved shows the PC policy it inherits)
  let activeProfile = 'local'; // the profile whose fields the flat store keys show
  let drafts = {}; // the policy drafts of every profile; the one of activeProfile is the flat store keys (see draftOf)
  let storedDirectory = { directoryName: '', directoryError: '', directoryPermission: '' };
  let written = null; // the values storage held for those keys when this page last read or wrote them (raw: an invalid stored value differs from its cleaned draft and is rewritten)
  const draftOf = (profile, s = store.getState()) => profile === activeProfile ? pick(s, PROFILE_FIELDS) : drafts[profile];
  const storedOf = profile => profile === 'local' ? pick(stored, PROFILE_FIELDS) : storedProfiles[profile];
  const profileDirty = (profile, s) => !same(draftOf(profile, s), storedOf(profile));
  /** Applies a draft change and recomputes `dirty` in the same update. */
  const dirtySections = s => stored === null ? [] : ['saving', 'embed'].filter(section => section === 'saving'
    ? !!pendingHandle || FLAT_ONLY.some(k => !embedField(k) && !same(s[k],stored[k])) || PROFILES.some(profile => profileDirty(profile, s))
    : FLAT_ONLY.some(k => embedField(k) && !same(s[k],stored[k])));
  const isDirty = s => !!pendingHandle || dirtySections(s).length > 0;
  const edit = patch => store.setState(s => { const next = {...s,...patch}; return {...patch,dirty:isDirty(next),dirtySections:dirtySections(next),dirtyProfiles:stored === null ? [] : PROFILES.filter(profile => profileDirty(profile, next))}; });

  /** Success messages clear themselves; errors stay until the next attempt. */
  function showMessage(message, type = 'success') {
    if (statusTimer) clearT(statusTimer);
    statusTimer = null;
    store.setState({ status: { message, type } });
    if (type === 'success') statusTimer = setT(() => { statusTimer = null; if (!disposed) store.setState({ status: { message: '', type: '' } }); }, STATUS_MS);
  }

  /** The validation message of a rejected folder input, as a catalogue message. */
  function describeRootError(error) {
    if (error === 'segment_too_long') return { key: 'settings.error.segmentTooLong' };
    return error === 'too_deep'
      ? { key: 'settings.error.tooDeep', vars: { max: FolderPath.LIMITS.rootDepth } }
      : { key: 'settings.error.tooLong', vars: { max: FolderPath.LIMITS.rootLength } };
  }

  /** The example path under the folder field, or the validation message of the current input, in `lang` (Russian by default). */
  function preview(lang = 'ru', s = store.getState(), exampleSite = '', exampleType = 'pic') {
    const tr = translator(lang);
    const backend = s.cloudBackend ?? s.profile;
    const { root: cleanFolder, error } = FolderPath.normalizeRoot(backend==='telegram'?'':s.subfolder);
    if (error) return { text: tr.msg(describeRootError(error)), error: true };
    // A cloud backend names its own root (an explicit cloudBackend, else the edited profile); the folder choice below it is that profile's layout and file-name rules.
    const downloads = backend && backend !== 'local' ? tr.t('cloud.root.' + backend) : s.saveDirectoryId?s.directoryName || tr.t('saving.selectedFolder'):tr.t('saving.downloads');
    // the example follows the first selected author service (x.com, Reddit, Pixiv); with none, the plain x.com layout
    const record = globalThis.MediaLatchSites.SITES.find(record => record.id === exampleSite);
    const site = record?.id || AUTHOR_SERVICES.find(([key]) => s[key] === true)?.[0].replace(/AuthorFolders$/, '') || 'x';
    const filenameAuthor = record?.booru ? 'uploader' : 'username';
    const author = s[site+'AuthorFolders'] ? (site==='pixiv'?tr.t('saving.pixivAuthorExample'):'username') : record?.booru && s.booruAuthorFolders ? filenameAuthor : '';
    try{
      const kinds=[],tokens=[];
      const parts=backend==='telegram'?[]:FolderPath.resolveFolderSegments({root:cleanFolder,...s,site,author,type:exampleType,ext:EXAMPLE_EXT[exampleType] || 'jpg',publishedAt:examplePublishedAt,createdAt:exampleCreatedAt,segmentKinds:kinds,segmentTokens:tokens});
      // One stable example per page: today's download and yesterday's post distinguish the two date sources without a timer.
      return {text:downloads+'/'+FolderPath.joinPath(parts,'photo.'+(EXAMPLE_EXT[exampleType] || 'jpg'),s.filenameTemplate,{site,author:filenameAuthor,publishedAt:examplePublishedAt,createdAt:exampleCreatedAt,services:s.filenameServices,dateSource:s.filenameDateSource}),kinds:['root',...kinds,'file'],tokens:['root',...tokens,'file'],error:false};
    }catch(_){return {text:tr.t('saving.templateInvalid'),error:true};}
  }

  /** The stored form of the policy fields of one profile, from storage (load) or from the form (save): one normalization for both. Only PROFILE_FIELDS are read. */
  const cleanFields = (/** @type {any} */ src, /** @type {string} */ subfolder) => ({
    subfolder,
    // one canonical spelling (legacy presets unchanged); an invalid stored value falls back to the original name
    filenameTemplate: FolderPath.normalizeNameTemplate(src.filenameTemplate) ?? 'original',
    // missing or invalid scope/date source keep the earlier behavior: every service, publication date
    filenameServices: FolderPath.normalizeNameServices(src.filenameServices) ?? 'all',
    filenameDateSource: FolderPath.normalizeNameDateSource(src.filenameDateSource) ?? 'publication',
    folderOrganizationMode: Object.hasOwn(FolderPath.FOLDER_PRESETS,src.folderOrganizationMode) || src.folderOrganizationMode==='custom' ? src.folderOrganizationMode : 'single',
    customFolderTemplate: FolderPath.parseFolderTemplate(src.customFolderTemplate)!==null ? src.customFolderTemplate : '',
    siteSubfolderOverrides: FolderPath.normalizeSiteOverrides(src.siteSubfolderOverrides) || {},
    typeSubfolderOverrides: FolderPath.normalizeTypeOverrides(src.typeSubfolderOverrides) || {},
    booruAuthorFolders:src.booruAuthorFolders===true,
    ...authorChoices(src),
  });
  /** The stored form of the whole PC draft: its policy plus the folder handle id and the share hosts. */
  const clean = (/** @type {any} */ src, /** @type {string} */ subfolder) => ({
    ...cleanFields(src, subfolder),
    askMp4Format: src.askMp4Format !== false,
    imageConversion: IMAGE_CONVERSION_FORMATS.includes(src.imageConversion) ? src.imageConversion : 'original',
    stripShareTracking: src.stripShareTracking !== false,
    saveDirectoryId: /^directory-[a-zA-Z0-9-]{1,80}$/.test(src.saveDirectoryId) ? src.saveDirectoryId : '',
    ...Object.fromEntries(Object.keys(ALLOWED_HOSTS).map(key => [key, cleanHost(key, src[key])])),
  });
  /** The policy a cloud shows and uses: its stored object, sanitized field by field (a missing field is the default), or - never saved - the PC policy it inherits. */
  const profileOf = (/** @type {any} */ raw, /** @type {any} */ legacy) => isObject(raw) ? cleanFields(raw, typeof raw.subfolder === 'string' ? raw.subfolder : DEFAULTS.subfolder) : pick(legacy, PROFILE_FIELDS);

  /** Reads the stored settings. Never runs over a loaded draft with unsaved changes (the retry is offered only before loading). */
  async function load() {
    const durationStarted=durationRevision;
    if (store.getState().loaded && store.getState().dirty) return;
    const cornerStarted = cornerRevision;
    const started = notifyRevision; // a choice made during any part of this load wins over its notification read
    store.setState({ loaded: false, status: { message: '', type: '' } });
    try {
      const data = await chromeApi.storage.local.get({ ...DEFAULTS, ...PROFILE_DEFAULTS, [PRESETS_KEY]:[] });
      try{store.setState({presets:presetList(data[PRESETS_KEY]),presetError:''});}catch{store.setState({presetError:'saving.presetsFailed'});}
      const values = clean(data, typeof data.subfolder === 'string' ? data.subfolder : DEFAULTS.subfolder);
      stored = values; pendingHandle = null; written = Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, data[k]]));
      storedProfiles = Object.fromEntries(CLOUD_PROFILES.map(profile => [profile, profileOf(data[PROFILE_STORAGE[profile]], values)]));
      drafts = { local: pick(values, PROFILE_FIELDS), ...storedProfiles };
      // A valid alias is the same choice, not an edit; invalid raw values still need repair on save.
      written.filenameTemplate = FolderPath.normalizeNameTemplate(data.filenameTemplate) ?? data.filenameTemplate;
      written.filenameServices = FolderPath.normalizeNameServices(data.filenameServices) ?? data.filenameServices;
      // The preferences are valid whatever the saved folder says: choose/reset stay usable while the folder is inspected.
      store.setState({ ...values, ...drafts[activeProfile], profile: activeProfile, dirtyProfiles: [], dirtySections: [], directoryName:'', directoryError:'', directoryPermission:'', requestingDirectory:false, loaded: true, dirty: false, status: { message: '', type: '' } });
      const directoryInfo = await inspectDirectory(values.saveDirectoryId);
      if (directoryInfo && stored?.saveDirectoryId === values.saveDirectoryId && store.getState().saveDirectoryId===values.saveDirectoryId && !pendingHandle) storedDirectory = directoryInfo; // not over a newer destination
    } catch (error) {
      console.error('[MediaLatch Popup] Settings could not be loaded:', error);
      store.setState({ status: { message: 'settings.error.load', type: 'error' } });
    }
    // The notification preference: unreadable storage keeps the documented default (on) and says so. A choice made while this read was pending wins.
    try {
      const prefs = await chromeApi.storage.local.get({ notifySuccess: true });
      if (notifyRevision === started) { notifyStored = prefs.notifySuccess !== false; store.setState({ notify: { checked: notifyStored, error: '' } }); }
    } catch (_) {
      if (notifyRevision === started) store.setState({ notify: { checked: true, error: 'notify.error.read' } });
    }
    try {
      const prefs = await chromeApi.storage.local.get({ noticeCorner: NOTICE_CORNERS[0] });
      if (cornerRevision === cornerStarted) { cornerStored = cleanCorner(prefs.noticeCorner); store.setState({ corner: { value: cornerStored, error: '' } }); }
    } catch (_) {
      if (cornerRevision === cornerStarted) store.setState({ corner: { value: NOTICE_CORNERS[0], error: 'notify.error.read' } });
    }
    try{const prefs=await chromeApi.storage.local.get({noticeDurationMs:4000});if(!disposed && durationRevision===durationStarted){durationStored=cleanDuration(prefs.noticeDurationMs);store.setState({duration:{value:durationStored,error:''}});}}
    catch{if(!disposed && durationRevision===durationStarted)store.setState({duration:{value:4000,error:'notify.durationReadFailed'}});}
  }

  /** The notification corner: shown at once, saved, reverted to the last stored value with a message when the write fails. */
  async function setNoticeCorner(value) {
    if (!NOTICE_CORNERS.includes(value)) return;
    const revision = ++cornerRevision;
    store.setState({ corner: { value, error: '' } });
    cornerWriting++;
    cornerWrite = cornerWrite.then(async () => {
      try {
        await chromeApi.storage.local.set({ noticeCorner: value });
        cornerStored = value;
        if (cornerRevision === revision) store.setState({ corner: { value, error: '' } });
      } catch (_) {
        if (cornerRevision === revision) store.setState({ corner: { value: cornerStored, error: 'notify.error.save' } });
        uiLog('settings', 'notify', 'failed', 'STORAGE_WRITE');
      } finally { cornerWriting--; }
    });
    return cornerWrite;
  }

  async function setNoticeDuration(value){
    if(disposed || importing || !NOTICE_DURATIONS.includes(value))return;
    const revision=++durationRevision;store.setState({duration:{value,error:''}});durationWriting++;
    durationWrite=durationWrite.then(async()=>{
      try{await chromeApi.storage.local.set({noticeDurationMs:value});durationStored=value;if(!disposed && durationRevision===revision)store.setState({duration:{value,error:''}});}
      catch{if(!disposed && durationRevision===revision)store.setState({duration:{value:durationStored,error:'notify.error.save'}});}
      finally{durationWriting--;}
    });return durationWrite;
  }

  /** Keep the stored handle private and distinguish a browser permission prompt from a missing folder. */
  async function inspectDirectory(id) {
    const revision=++directoryRevision;cachedDirectory=null;
    if (!id) return {directoryName:'',directoryError:'',directoryPermission:''};
    let name = '', error = '', permission='unavailable',handle=null;
    try {
      handle = directory ? await directory.get(id) : null;
      name = handle?.name || '';
      if(handle){
        permission=await handle.queryPermission({ mode: 'readwrite' });
        if(!['granted','prompt','denied'].includes(permission) || (permission!=='granted' && typeof handle.requestPermission!=='function'))permission='unavailable';
      }
      error=permission==='denied'?'saving.directoryPermissionDenied':permission==='unavailable'?'saving.directoryAccess':'';
    } catch (_) {
      error = 'saving.directoryAccess';permission='unavailable';
      uiLog('settings', 'directory', 'failed', 'DIRECTORY_READ');
    }
    if(disposed || revision!==directoryRevision || store.getState().saveDirectoryId!==id || pendingHandle)return null;
    if(handle && permission!=='unavailable')cachedDirectory={id,handle};
    const info={directoryName:name,directoryError:error,directoryPermission:permission};
    store.setState(info);
    return info;
  }

  async function restoreDirectoryAccess(){
    const s=store.getState(),cached=cachedDirectory,revision=directoryRevision;
    if(disposed || !s.loaded || s.saving || s.picking || s.requestingDirectory || !['prompt','denied'].includes(s.directoryPermission) || pendingHandle || !cached || cached.id!==s.saveDirectoryId || typeof cached.handle.requestPermission!=='function')return false;
    store.setState({requestingDirectory:true,directoryError:''});
    try{
      // Call the cached handle before any awaited storage/RPC so the click's user activation is retained.
      const permission=await cached.handle.requestPermission({mode:'readwrite'});
      if(disposed || revision!==directoryRevision || store.getState().saveDirectoryId!==cached.id)return false;
      const info={directoryName:cached.handle.name,directoryPermission:permission==='granted'?'granted':permission==='prompt'?'prompt':'denied',directoryError:permission==='granted'?'':'saving.directoryPermissionDenied'};
      store.setState(info);
      if(stored?.saveDirectoryId===cached.id)storedDirectory=info;
      return permission==='granted';
    }catch(_){
      if(!disposed && revision===directoryRevision && store.getState().saveDirectoryId===cached.id)store.setState({directoryError:'saving.directoryPermissionFailed'});
      return false;
    }finally{if(!disposed && revision===directoryRevision)store.setState({requestingDirectory:false});}
  }

  /** Edits the form only; nothing is persisted before save(). */
  function setField(key, value) {
    if (importing || !(key in DEFAULTS)) return;
    if(key==='saveDirectoryId' && value!==store.getState().saveDirectoryId){directoryRevision++;pendingHandle=null;edit({saveDirectoryId:value,directoryName:'',directoryError:'',directoryPermission:'',requestingDirectory:false});return;}
    edit({ [key]: value });
  }

  /** Persisted routing is independent of whichever profile/draft the Saving form currently shows. */
  function savedProfile(prefs) {
    const backend=PROFILES.includes(prefs.saveBackend)&&prefs.saveBackend!=='telegram'?prefs.saveBackend:'local';
    const legacy=clean({...DEFAULTS,...prefs},typeof prefs.subfolder==='string'?prefs.subfolder:DEFAULTS.subfolder);
    return {...prefs,...(backend==='local'?legacy:profileOf(prefs[PROFILE_STORAGE[backend]],legacy)),cloudBackend:backend};
  }
  function setProfile(next) {
    if (disposed || !PROFILES.includes(next) || next === activeProfile) return false;
    if (stored === null) { activeProfile = next; store.setState({ profile: next }); return true; } // before the first read: load() shows it
    drafts[activeProfile] = pick(store.getState(), PROFILE_FIELDS);
    activeProfile = next;
    edit({ ...drafts[next], profile: next });
    return true;
  }

  /** Fills the drafts of all three profiles with UNIVERSAL_SETUP. Nothing is written, no folder is created or touched, and an already matching draft stays clean. */
  function applyUniversalSetup() {
    const s = store.getState();
    if (importing || disposed || !s.loaded || s.saving || s.picking) return false;
    for (const profile of PROFILES) if (profile !== activeProfile) drafts[profile] = { ...drafts[profile], ...UNIVERSAL_SETUP };
    edit({ ...UNIVERSAL_SETUP });
    return true;
  }
  /** Whether every profile's draft holds the Universal setup (the button and its status describe all destinations, not the one on screen). */
  const universalApplied = (s = store.getState()) => s.loaded && PROFILES.every(profile => { const d = profile === activeProfile ? s : drafts[profile]; return Object.entries(UNIVERSAL_SETUP).every(([key, value]) => same(d?.[key], value)); });

  async function writePreset(name,remove=false){
    const s=store.getState(),cleanName=typeof name==='string'?name.trim().normalize('NFC'):'';
    if(disposed || !s.loaded || s.saving || s.picking || s.presetBusy || importing)return false;
    if(!cleanName || cleanName.length>48 || /[\x00-\x1f\x7f]/.test(cleanName)){store.setState({presetError:'saving.presetsInvalid'});return false;}
    const subfolder=FolderPath.normalizeRoot(s.subfolder);
    if(!remove && subfolder.error){store.setState({presetError:describeRootError(subfolder.error)});return false;}
    store.setState({presetBusy:true,presetError:''});
    try{
      let result;
      await mutate(async()=>{
        const latest=await chromeApi.storage.local.get({[PRESETS_KEY]:[]});
        const list=presetList(latest[PRESETS_KEY]),key=cleanName.toLocaleLowerCase();
        result=list.filter(p=>p.name.toLocaleLowerCase()!==key);
        if(!remove)result.push({name:cleanName,policy:portableProfile({...pick(s,PROFILE_FIELDS),subfolder:subfolder.root})});
        result=presetList(result);
        await chromeApi.storage.local.set({[PRESETS_KEY]:result});
      });
      if(!disposed)store.setState({presets:result});return true;
    }catch(e){if(!disposed)store.setState({presetError:e.message==='PRESET_COUNT_LIMIT'?{key:'saving.presetsFull',vars:{limit:SAVING_PRESET_LIMIT}}:e.message==='PRESET_SIZE_LIMIT'?'saving.presetsTooLarge':'saving.presetsFailed'});return false;}
    finally{if(!disposed)store.setState({presetBusy:false});}
  }
  function applyPreset(name,all=false){
    const s=store.getState(),preset=s.presets.find(p=>p.name===name);
    if(!preset || disposed || !s.loaded || s.saving || s.picking || importing)return false;
    if(all)for(const profile of PROFILES)if(profile!==activeProfile)drafts[profile]={...drafts[profile],...structuredClone(preset.policy)};
    edit(structuredClone(preset.policy));return true;
  }

  function applyStarter(name){
    const s=store.getState();
    if(disposed||!s.loaded||s.saving||s.picking||importing||activeProfile==='telegram')return false;
    if(name==='art')edit({folderOrganizationMode:'by_site_and_type',booruAuthorFolders:true,...Object.fromEntries(AUTHOR_SERVICES.map(([key])=>[key,true]))});
    else if(name==='month'||name==='flat')edit({folderOrganizationMode:'custom',customFolderTemplate:name==='month'?'{month}/{site}':''});
    else return false;
    return true;
  }

  /** Validates one profile draft with the shared folder rules. A refusal is shown (naming the profile when it is not the one on screen), nothing is saved; null. */
  function checkProfile(profile, draft, s) {
    const named = profile === activeProfile ? null : { key: 'saving.profileInvalid.' + profile };
    const { root, changed, error } = FolderPath.normalizeRoot(draft.subfolder);
    if (error) {
      // Excessive input is rejected explicitly: nothing is saved and nothing is silently shortened.
      showMessage(named || describeRootError(error), 'error');
      uiLog('settings', 'save', 'refused', error === 'too_deep' ? 'FOLDER_TOO_DEEP' : error === 'segment_too_long' ? 'FOLDER_SEGMENT_TOO_LONG' : 'FOLDER_TOO_LONG');
      return null;
    }
    if(!FolderPath.normalizeTypeOverrides(draft.typeSubfolderOverrides)){showMessage(named || 'saving.typeNameInvalid','error');uiLog('settings','save','refused','TYPE_FOLDER_INVALID');return null;}
    if(FolderPath.parseFolderTemplate(draft.customFolderTemplate)===null || !FolderPath.normalizeSiteOverrides(draft.siteSubfolderOverrides) || preview('en',{...s,...draft,profile}).error){showMessage(named || 'saving.templateInvalid','error');return null;}
    return { root, changed };
  }

  async function save() {
    const s = store.getState();
    if (!s.loaded || s.saving || s.picking || s.requestingDirectory) return false;
    // The profile on screen is always checked, another one only while it has an unsaved draft (a stored profile that was never edited cannot block an unrelated save).
    const shown = activeProfile, working = Object.fromEntries(PROFILES.map(profile => [profile, draftOf(profile, s)])), checks = {};
    for (const profile of [shown, ...PROFILES.filter(profile => profile !== shown && profileDirty(profile, s))]) {
      checks[profile] = checkProfile(profile, working[profile], s);
      if (!checks[profile]) return false;
    }
    const cleaned = Object.fromEntries(Object.entries(checks).map(([profile, check]) => [profile, cleanFields(working[profile], check.root)]));
    const clouds = CLOUD_PROFILES.filter(profile => checks[profile] && profileDirty(profile, s));
    const pc = cleaned.local ?? storedOf('local'), values = clean({ ...s, ...pc }, pc.subfolder);
    const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => !same(v,written?.[k]))); // another tab's unrelated values stay
    const { root: cleanFolder, changed: folderChanged } = checks[shown];
    if (statusTimer) clearT(statusTimer);
    statusTimer = null;
    for (const profile of Object.keys(cleaned)) if (profile !== shown) drafts[profile] = cleaned[profile];
    edit({ ...pick(values, FLAT_ONLY), ...cleaned[shown], saving: true, status: { message: '', type: '' } }); // the fields show the sanitized values
    try {
      const handle = pendingHandle;
      if(handle && values.saveDirectoryId)await directory.set(values.saveDirectoryId,handle);
      await mutate(async()=>{
      const payload = { ...changed };
      if (clouds.length || PROFILE_FIELDS.some(k => Object.hasOwn(changed, k))) {
        // Merged into what storage holds now, not into what this page loaded: another tab's edits to other fields survive. A cloud without an object is seeded
        // with the PC policy as it is before this write, so a PC edit cannot change a cloud that was never saved.
        const latest = await chromeApi.storage.local.get({ ...DEFAULTS, ...PROFILE_DEFAULTS });
        const legacy = clean(latest, typeof latest.subfolder === 'string' ? latest.subfolder : DEFAULTS.subfolder);
        for (const profile of CLOUD_PROFILES) {
          const key = PROFILE_STORAGE[profile], raw = latest[key], base = profileOf(raw, legacy);
          const edits = clouds.includes(profile) ? Object.fromEntries(PROFILE_FIELDS.filter(k => !same(cleaned[profile][k], storedProfiles[profile][k])).map(k => [k, cleaned[profile][k]])) : {};
          const next = { ...base, ...edits };
          if (!isObject(raw) || !same(next, base)) payload[key] = next;
        }
      }
      if (Object.keys(payload).length) await chromeApi.storage.local.set(payload);
      });
      stored = values; written = { ...written, ...changed };
      for (const profile of CLOUD_PROFILES) if (cleaned[profile]) storedProfiles[profile] = cleaned[profile];
      storedDirectory = {directoryName:s.directoryName,directoryError:s.directoryError,directoryPermission:s.directoryPermission};
      if (pendingHandle === handle) pendingHandle = null;
      edit({}); // edits made while the write was awaited stay unsaved
      uiLog('settings', 'save', 'ok', undefined, { mode: cleaned[shown].folderOrganizationMode, fallback: Boolean(folderChanged) });
      showMessage(folderChanged
        ? (cleanFolder ? { key: 'settings.savedCorrected', vars: { folder: cleanFolder } } : 'settings.savedCorrectedRoot')
        : 'settings.saved', 'success');
      return true;
    } catch (saveError) {
      console.error('[MediaLatch Popup] Settings could not be saved:', saveError);
      showMessage('settings.saveFailed', 'error');
      uiLog('settings', 'save', 'failed', 'STORAGE_WRITE');
      return false;
    } finally {
      store.setState({ saving: false });
    }
  }

  /** Immediate preference: shown at once, saved, reverted with a message when the write fails. */
  async function setNotifySuccess(wanted) {
    const revision = ++notifyRevision; // this choice is the newest until the next one
    store.setState({ notify: { checked: wanted, error: '' } });
    notifyWriting++;
    notifyWrite = notifyWrite.then(async () => {
      try {
        await chromeApi.storage.local.set({ notifySuccess: wanted });
        notifyStored = wanted;
        if (notifyRevision === revision) store.setState({ notify: { checked: wanted, error: '' } });
        uiLog('settings', 'notify', 'ok', undefined, { enabled: wanted === true });
      } catch (_) {
        if (notifyRevision === revision) store.setState({ notify: { checked: notifyStored, error: 'notify.error.save' } }); // last completed write, never an unfinished older choice
        uiLog('settings', 'notify', 'failed', 'STORAGE_WRITE');
      } finally { notifyWriting--; }
    });
    return notifyWrite;
  }

  function discard() {
    const s=store.getState();if(disposed || !s.loaded || s.saving || s.picking || !stored)return false;
    const inspect=!!pendingHandle || s.saveDirectoryId!==stored.saveDirectoryId || s.requestingDirectory,id=stored.saveDirectoryId;
    if(inspect)directoryRevision++;
    pendingHandle=null;if(statusTimer)clearT(statusTimer);statusTimer=null;
    for(const profile of PROFILES)drafts[profile]=storedOf(profile); // every profile, not only the one on screen
    edit({...stored,...storedOf(activeProfile),...storedDirectory,requestingDirectory:false,status:{message:'',type:''}});
    if(inspect)void inspectDirectory(id).then(info=>{if(info && stored?.saveDirectoryId===id && store.getState().saveDirectoryId===id && !pendingHandle)storedDirectory=info;});
    return true;
  }

  function dispose() { disposed = true; directoryRevision++;cachedDirectory=null;unwatch(); if (statusTimer) clearT(statusTimer); }

  // A transfer never includes directory grants, trusted origins, history, jobs or private media.
  // The PC policy is exported under its top-level keys (compatible with earlier backups); each cloud profile as its own object of PROFILE_FIELDS only.
  const portableDefaults = { ...DEFAULTS, ...PROFILE_DEFAULTS, [PRESETS_KEY]:[], notifySuccess:true, noticeCorner:NOTICE_CORNERS[0], noticeDurationMs:4000, uiTheme:DEFAULT_THEME, uiLanguage:null, previewCacheLimitMiB:512 };
  delete portableDefaults.saveDirectoryId;
  const validField = (key,value) => key === 'subfolder' ? typeof value === 'string' && !FolderPath.normalizeRoot(value).error && FolderPath.normalizeRoot(value).root === value
        : key === 'filenameTemplate' ? FolderPath.normalizeNameTemplate(value) !== null
        : key === 'filenameServices' ? FolderPath.normalizeNameServices(value) !== null
        : key === 'filenameDateSource' ? FolderPath.normalizeNameDateSource(value) !== null
        : key === 'folderOrganizationMode' ? Object.hasOwn(FolderPath.FOLDER_PRESETS,value) || value==='custom'
        : key === 'customFolderTemplate' ? FolderPath.parseFolderTemplate(value)!==null
        : key === 'siteSubfolderOverrides' ? FolderPath.normalizeSiteOverrides(value)!==null
        : key === 'typeSubfolderOverrides' ? FolderPath.normalizeTypeOverrides(value)!==null
        : key.endsWith('ShareHost') ? ALLOWED_HOSTS[key].includes(value)
        : key === 'noticeCorner' ? NOTICE_CORNERS.includes(value)
        : key === 'noticeDurationMs' ? NOTICE_DURATIONS.includes(value)
        : key === 'imageConversion' ? IMAGE_CONVERSION_FORMATS.includes(value)
        : key === 'previewCacheLimitMiB' ? globalThis.MediaLatchThumbnails.CACHE_LIMITS.includes(value)
        : key === 'uiTheme' ? knownTheme(value)
        : key === 'uiLanguage' ? I18n.normalize(value) !== null
        : typeof value === 'boolean';
  const normalField = (key,value) => key === 'filenameTemplate' ? FolderPath.normalizeNameTemplate(value) : key === 'filenameServices' ? FolderPath.normalizeNameServices(value) : key==='siteSubfolderOverrides'?FolderPath.normalizeSiteOverrides(value):key==='typeSubfolderOverrides'?FolderPath.normalizeTypeOverrides(value):key==='uiTheme'?normalizeTheme(value):key==='uiLanguage'?I18n.normalize(value):value;
  /** A profile object of a backup: only PROFILE_FIELDS, each by the rule of its top-level twin; any other key (a handle, an account, a token) refuses the whole file. */
  function portableProfile(value) {
    if (!isObject(value)) throw Error('INVALID_SETTINGS');
    const out = {};
    for (const [field,v] of Object.entries(value)) {
      if (!PROFILE_FIELDS.includes(field) || !validField(field,v)) throw Error('INVALID_SETTINGS');
      out[field] = normalField(field,v);
    }
    if (!Object.keys(out).length) throw Error('INVALID_SETTINGS');
    return out;
  }
  function presetList(value){
    if(!Array.isArray(value))throw Error('INVALID_SETTINGS');
    if(value.length>SAVING_PRESET_LIMIT)throw Error('PRESET_COUNT_LIMIT');
    if(JSON.stringify(value).length>PRESET_SIZE_LIMIT)throw Error('PRESET_SIZE_LIMIT');
    const names=new Set();
    return value.map(p=>{
      if(!isObject(p) || Object.keys(p).sort().join()!=='name,policy' || typeof p.name!=='string' || !p.name.trim() || p.name!==p.name.trim().normalize('NFC') || p.name.length>48 || /[\x00-\x1f\x7f]/.test(p.name) || names.has(p.name.toLocaleLowerCase()))throw Error('INVALID_SETTINGS');
      names.add(p.name.toLocaleLowerCase());return {name:p.name,policy:portableProfile(p.policy)};
    });
  }
  function portableDocument(text) {
    if (typeof text !== 'string' || text.length > 32768) throw Error('INVALID_SETTINGS');
    const doc = JSON.parse(text);
    if (doc?.kind !== 'MediaLatch settings' || doc.version !== 1 || !doc.settings || Array.isArray(doc.settings) || typeof doc.settings !== 'object') throw Error('INVALID_SETTINGS');
    const patch = {};
    for (const [key,value] of Object.entries(doc.settings)) {
      if (!Object.hasOwn(portableDefaults,key)) throw Error('INVALID_SETTINGS');
      if(key===PRESETS_KEY){patch[key]=presetList(value);continue;}
      if (PROFILE_KEYS.includes(key)) { patch[key] = portableProfile(value); continue; }
      if (!validField(key,value)) throw Error('INVALID_SETTINGS');
      patch[key] = normalField(key,value);
    }
    if (!Object.keys(patch).length) throw Error('INVALID_SETTINGS');
    return patch;
  }
  const transferError = (key='settings.transferFailed') => store.setState(s=>({transfer:{...s.transfer,error:key}}));
  async function exportPortable() {
    try {
      const prefs = { ...await chromeApi.storage.local.get(portableDefaults) };
      prefs.uiTheme = normalizeTheme(prefs.uiTheme);
      for (const key of PROFILE_KEYS) if (isObject(prefs[key])) prefs[key] = cleanFields(prefs[key], typeof prefs[key].subfolder === 'string' ? prefs[key].subfolder : DEFAULTS.subfolder); // never more than the allowed fields
      const doc = {kind:'MediaLatch settings',version:1,settings:Object.fromEntries(Object.keys(portableDefaults).filter(key=>(prefs[key]!==null || key==='previewCacheLimitMiB') && prefs[key]!==undefined && (!PROFILE_KEYS.includes(key) || isObject(prefs[key]))).map(key=>[key,prefs[key]]))};
      const text = JSON.stringify(doc,null,2);portableDocument(text);return text;
    } catch (_) { transferError();return null; }
  }
  async function prepareImport(text) {
    const s=store.getState();
    if (!s.loaded || s.dirty || s.saving || s.picking) {transferError('settings.importDirty');return false;}
    try {
      const patch=portableDocument(text),rawSnapshot=await chromeApi.storage.local.get(Object.keys(portableDefaults));
      const snapshot={...DEFAULTS,...PROFILE_DEFAULTS,...rawSnapshot};
      // A cloud profile of the file completes the stored one (or the inherited PC policy). A cloud that has no object yet and would see the PC policy change
      // is seeded with the PC policy as it is now, so importing PC settings never changes it. Such a seed is written but is not a change shown to the user.
      const legacy=clean(snapshot,typeof snapshot.subfolder==='string'?snapshot.subfolder:DEFAULTS.subfolder),pcImported=Object.keys(patch).some(key=>PROFILE_FIELDS.includes(key));
      const rows=[];
      for (const profile of CLOUD_PROFILES) {
        const key=PROFILE_STORAGE[profile],raw=snapshot[key],base=profileOf(raw,legacy);
        if (Object.hasOwn(patch,key)) {
          const next={...base,...patch[key]},diff=PROFILE_FIELDS.filter(field=>!same(next[field],base[field]));
          if (!diff.length && !(pcImported && !isObject(raw))) {delete patch[key];continue;}
          patch[key]=next;
          for (const field of diff) rows.push({key:key+'.'+field,profile,field,before:base[field],after:next[field]});
        } else if (pcImported && !isObject(raw)) patch[key]=base;
      }
      const keys=Object.keys(patch),before=Object.fromEntries(keys.map(key=>[key,rawSnapshot[key]]));
      const merged={...DEFAULTS,...snapshot,...patch};
      if(preview('en',merged).error)throw Error('INVALID_SETTINGS');
      for (const key of PROFILE_KEYS) if (isObject(patch[key]) && preview('en',{...merged,...patch[key]}).error) throw Error('INVALID_SETTINGS');
      const changes=[...keys.filter(key=>!PROFILE_KEYS.includes(key) && !same(before[key],patch[key])).map(key=>({key,before:before[key],after:patch[key]})),...rows];
      store.setState({transfer:{preview:{patch,before,changes},error:'',busy:false}});return true;
    } catch (_) {store.setState({transfer:{preview:null,error:'settings.importInvalid',busy:false}});return false;}
  }
  async function applyImport() {
    const s=store.getState(),preview=s.transfer.preview;
    if (!preview || s.dirty || s.saving || s.picking || notifyWriting || cornerWriting || durationWriting || disposed) return false;
    importing=true;store.setState({saving:true,transfer:{...s.transfer,error:'',busy:true}});
    try{return await mutate(async()=>{
    let attempted=false;
    try {
      const keys=Object.keys(preview.patch),current=await chromeApi.storage.local.get(keys);
      if (keys.some(key=>!same(current[key],preview.before[key]))) {transferError('settings.importChanged');return false;}
      attempted=true;await chromeApi.storage.local.set(preview.patch);
      await load();store.setState({transfer:{preview:null,error:'',busy:false}});
      if (store.getState().loaded) showMessage('settings.imported');
      return true;
    } catch (_) {
      let restored=true;
      if (attempted) try {
        const keys=Object.keys(preview.patch),current=await chromeApi.storage.local.get(keys),restore={},remove=[];
        for (const key of keys) if (same(current[key],preview.patch[key])) {
          if (preview.before[key]===undefined) remove.push(key);else restore[key]=preview.before[key];
        }
        if (Object.keys(restore).length) await chromeApi.storage.local.set(restore);
        if (remove.length) await chromeApi.storage.local.remove(remove);
      } catch (_) {restored=false;}
      transferError(restored?'settings.importFailed':'settings.importRollbackFailed');return false;
    }
    });}catch(_){transferError('settings.importFailed');return false;}finally {
      importing=false;store.setState(s=>({saving:false,transfer:{...s.transfer,busy:false}}));
    }
  }

  async function pickDirectory(){
    const s=store.getState();if(disposed || !s.loaded || s.saving || s.picking || s.requestingDirectory)return false;
    store.setState({picking:true});
    try{
      if(!directory)throw Error('UNSUPPORTED');
      const handle=await chooseDirectory();
      if(await handle.queryPermission({mode:'readwrite'})!=='granted')throw Error('PERMISSION');
      let old=null;try{old=s.saveDirectoryId?await directory.get(s.saveDirectoryId):null;}catch(_){/* an unreadable old handle is just a different folder */}
      const id=old && await handle.isSameEntry(old)?s.saveDirectoryId:'directory-'+(deps.id?deps.id():crypto.randomUUID());
      if(disposed)return false;
      directoryRevision++;pendingHandle=handle;edit({saveDirectoryId:id,directoryName:handle.name,directoryError:'',directoryPermission:'granted',requestingDirectory:false});return true; // a valid selection ends the old warning
    }catch(e){if(e.name!=='AbortError')store.setState({directoryError:'saving.directoryPickFailed'});return false;}
    finally{store.setState({picking:false});}
  }
  function resetDirectory(){directoryRevision++;pendingHandle=null;edit({saveDirectoryId:'',directoryName:'',directoryError:'',directoryPermission:'',requestingDirectory:false});}

  return { store, load, setField, setProfile, savedProfile, applyUniversalSetup, universalApplied, writePreset, applyPreset, applyStarter, save, discard, preview, setNotifySuccess, setNoticeCorner, setNoticeDuration, describeRootError, pickDirectory, resetDirectory, restoreDirectoryAccess, exportPortable, prepareImport, applyImport, transferError, dispose };
}
