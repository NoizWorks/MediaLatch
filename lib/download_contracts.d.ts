/** Existing worker/UI protocol. Types do not replace worker sender or media validation. */
export type DownloadState =
  | 'resolving' | 'converting' | 'queued' | 'receiving' | 'ready' | 'exporting'
  | 'complete' | 'failed' | 'cancelled';

export type CloudProviderId = 'google_drive' | 'yandex_disk' | 'mega' | 'telegram';
/** Everything a page may know of one cloud destination. Credentials, account identifiers and signed or session addresses never appear here. */
export interface CloudProviderStatus {
  id: CloudProviderId;
  /** The one-click OAuth sign-in can run in this build (public application identifier present). The access-token path never depends on it. */
  oauth: boolean;
  state: 'not_configured' | 'disconnected' | 'connecting' | 'connected' | 'reconnect';
  method: '' | 'oauth' | 'token' | 'session';
  channels?: { id: string; label: string; username?: string; avatar?: string }[];
  channel?: string;
  delivery?: 'document' | 'media';
  /** Display name of the connected account (e-mail / login), for the owner's own page only. */
  label: string;
}
export interface CloudStatus { backend: 'local' | CloudProviderId; providers: CloudProviderStatus[] }

/** Proven account of the owning post; display metadata, never permission to fetch or a claim of artistic authorship. */
export interface DownloadAuthor { site: 'x' | 'reddit' | 'pixiv' | 'vk' | 'redgifs' | 'instagram' | 'tiktok'; id: string; name: string; userId?: string }

export interface DownloadJob {
  id: string;
  op?: string | null;
  author?: DownloadAuthor;
  managed?: boolean;
  /** Restored metadata only; never authorizes downloading or a filesystem action. */
  archived?: boolean;
  filename: string;
  state: DownloadState;
  received: number;
  total: number | null;
  speed: number;
  /** Producer time (ms) of the receiving sample behind `speed`; present only while receiving. Older snapshots have none. */
  speedAt?: number;
  error: string;
  createdAt: number;
  /** Earlier confirmed save of this exact source, selected page and destination. Advisory only. */
  previousSavedAt?: number;
  downloadId?: number | null;
  /** Actual export backend of this retained job; never an absolute path or a directory grant. Absent on imported metadata. */
  location?: 'browser' | 'directory' | 'cloud';
  /** With `location: 'cloud'`: the provider holding (or receiving) the file. Never an account identity, a credential or a remote path. */
  cloud?: CloudProviderId;
  manualPublication?: boolean;
  telegramChannel?: string;
  /** Bytes the cloud provider has confirmed while a cloud upload is exporting; the file is saved only when `state` is `complete`. */
  uploaded?: number;
  ready?: boolean;
  /** Signature-verified staging MIME only; absent for unverified pending, inferred and imported records. */
  verifiedMime?: string;
  /** Post batch this job belongs to (a "Save all" list of an X or Reddit post, a multi-file Pixiv artwork or Pawchive post), when it has one. */
  batch?: string;
  /** Original zero-based post position; independent of enqueue/completion time. */
  batchIndex?: number;
  /** Existing service label for independent saves, without a source URL. */
  site?: string;
  /** Existing validated canonical owning-post URL, never a media source. */
  postUrl?: string;
}

export type DownloadBatchSite = 'x' | 'reddit' | 'pixiv' | 'pawchive' | 'vk'
  | 'bsky.app' | 'tumblr.com' | 'e-hentai.org' | 'exhentai.org'
  | 'hitomi.la' | 'nhentai.net' | 'imhentai.xxx' | 'pururin.to'
  | 'tsumino.com' | 'simply-hentai.com' | 'luscious.net' | 'hentai-foundry.com'
  | 'donmai.us' | 'aibooru.online' | 'e621.net' | 'e926.net'
  | 'gelbooru.com' | 'safebooru.org' | 'rule34.xxx' | 'realbooru.com'
  | 'tbib.org' | 'xbooru.com' | 'hypnohub.net' | 'yande.re'
  | 'konachan.com' | 'konachan.net' | 'lolibooru.moe' | 'sankakucomplex.com' | 'sankaku.app'
  | 'rule34.paheal.net' | 'zerochan.net' | 'anime-pictures.net' | 'derpibooru.org'
  | 'furaffinity.net' | 'inkbunny.net' | 'fanbox.cc' | 'pawchive.pw'
  | 'pawchive.st' | 'kemono.su' | 'kemono.cr' | 'coomer.su'
  | 'coomer.st' | 'civitai.com' | 'artstation.com' | 'deviantart.com'
  | 'newgrounds.com' | 'rule34video.com' | 'iwara.tv' | 'erome.com'
  | 'fapello.com' | 'imgur.com' | 'bunkr.si' | 'bunkr.cr'
  | 'bunkr.ph' | 'cyberdrop.me' | 'catbox.moe' | '4chan.org'
  | '4channel.org' | '2ch.hk' | 'jpg5.su' | 'pixl.li'
  | 'imgbox.com' | 'ibb.co';

/** Progress of one post batch: every proven item is in exactly one count. Only `saved` is confirmed by the browser or the chosen folder. */
export interface DownloadBatch {
  id: string;
  /** Existing service id or an explicitly admitted engine-domain identity. Runtime admission remains allow-listed. */
  site: DownloadBatchSite;
  author?: DownloadAuthor;
  count: number;
  saved: number;
  failed: number;
  cancelled: number;
  skipped: number;
  /** Not finished yet: proven but not started, resolving, receiving, checking or exporting. */
  remaining: number;
  /** "Cancel remaining" was accepted for this batch: its unstarted items are cancelled and its running ones stop cooperatively (counts stay the committed outcomes). */
  cancelRequested?: boolean;
  /** Work covered by an accepted cancellation is still unfinished (a file the user retried afterwards is not). Only this says "Cancelling"; the action stays available to repeat it. */
  cancelling?: boolean;
  /** Pawchive only: the post declares originals the site has not imported. `count` is still only the downloadable items; the number missing is not known here. */
  partial?: boolean;
  createdAt: number;
}

export interface DownloadSnapshot { jobs: DownloadJob[]; paused: boolean; batches?: DownloadBatch[] }
export type DownloadCommand = 'pause' | 'cancel' | 'retry' | 'remove' | 'cancelBatch' | 'checkExport' | 'markPublished';
export type DownloadRequest =
  | { action: 'DOWNLOADS_LIST' }
  | { action: 'DOWNLOADS_COMMAND'; command: DownloadCommand; id?: string; op?: string };
type DownloadFailure = { success: false; error?: string };
export type DownloadResponse = ({ success: true } & DownloadSnapshot) | DownloadFailure;
export type DownloadCommandResponse = { success: true; jobs?: never; paused?: never; batches?: never } | DownloadFailure;
export interface DownloadNotice { action?: string; change?: {job: DownloadJob; batches: DownloadBatch[]; paused:boolean; transferOnly?:boolean} }
export interface DownloadsChrome {
  runtime: {
    id?:string;
    getURL?(path:string):string;
    sendMessage(message: DownloadRequest): Promise<DownloadResponse | DownloadCommandResponse | undefined>;
    onMessage?: {
      addListener(listener: (message: DownloadNotice, sender?:{id?:string;tab?:unknown;url?:string}) => void): void;
      removeListener(listener: (message: DownloadNotice, sender?:{id?:string;tab?:unknown;url?:string}) => void): void;
    };
  };
}

export interface DownloadsViewState extends DownloadSnapshot {
  batches: DownloadBatch[];
  status: 'loading' | 'ready' | 'error';
  error: '' | 'downloads.unavailable' | 'downloads.commandFailed' | 'downloads.batchCancelFailed' | 'downloads.batchRetryFailed';
  busy: boolean;
  /** The batch whose "Cancel remaining" is waiting for the worker. */
  pendingBatch: string;
  pendingAction: string;
  /** The last "Retry all failed": how many retries the worker accepted and how many it refused. */
  retryOutcome: {retried:number;refused:number} | null;
  filters: {status:string;q:string;media?:string};
  removingIds: string[];
  dismissedIds: string[];
}
