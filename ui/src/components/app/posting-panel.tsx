import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Dialog, DropdownMenu as MenuPrimitive } from "radix-ui"
import { Send, Plus, Trash2, File, Link2, Save, X, ExternalLink, ImagePlus, Images, Replace, ArrowLeft, ArrowRight, GripVertical, MoreHorizontal, Check, Clock, Hash, ShieldCheck, ClipboardPaste, Pencil, Unlink, Eye, EyeOff, ChevronDown, VolumeX, SlidersHorizontal } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Switch } from "@/components/ui/switch"
import { Segmented } from "@/components/ui/segmented"
import { DisclosureSummary } from "@/components/ui/disclosure-summary"
import { HelpTip } from "@/components/ui/help-tip"
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SectionHeader } from "@/components/app/section"
import { FileName } from "@/components/app/file-name"
import {ChannelAvatar,ChannelIdentity,ChannelPicker} from "@/components/app/telegram-channel"
import {useThumbnail} from "@/components/app/media-thumbnail"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"
import { getEnv } from "@/lib/env"
import {PostPresets} from "@/components/app/post-presets"
import { ReviewInvitation } from "@/components/app/review-invitation"
import { usePostMediaOrder } from "@/components/app/post-media-order"
import { PublicationGallery } from "@/components/app/publication-gallery"
import { SiteMark, TelegramMark } from "@/components/app/site-mark"
import { createPosts, captionOf } from "@/core/posts.js"
import { cn } from "@/lib/utils"

type Item={id:string;name:string;state:string;mime:string;size:number}
type SavedFile={id:string;op:string;name:string;unverified?:boolean}

const metadataSections = [
  ['credits', Link2, 'posting.credits'],
  ['signature', Pencil, 'posting.signatureText'],
  ['button', ExternalLink, 'posting.urlButton'],
] as const
type MetadataSection = typeof metadataSections[number][0]

function PostDisclosure({ open, section, children }: { open: boolean; section?: MetadataSection; children: ReactNode }) {
  const id = section ? `post-meta-${section}` : undefined
  return <Collapsible open={open}>
    <CollapsibleContent forceMount hidden={!open} {...(id ? { id, role: 'region', 'aria-labelledby': `${id}-trigger` } : {})}>
      {children}
    </CollapsibleContent>
  </Collapsible>
}

function savedFileExt(name:string){
  const m=/\.([a-z0-9]{2,5})$/i.exec(name||'')
  return m?m[1].toUpperCase():''
}
function SavedThumbnail({file}:{file:SavedFile}){
  const src=useThumbnail(file.id,file.op,'complete')
  const [broken,setBroken]=useState("")
  return <span data-slot="post-saved-thumbnail" className="ml-post-thumbnail" aria-hidden="true">
    {src&&src!==broken?<img src={src} alt="" width={32} height={32} loading="lazy" decoding="async" onError={()=>setBroken(src)}/>:<File className="size-3.5"/>}
  </span>
}
type Draft={copySourceText?:boolean;originalText?:string;sourceTextManaged?:boolean;captureTags?:string;tagsEdited?:boolean;secondaryChannel:string;secondaryResult?:{channel:string;state:'pending'|'sending'|'failed'|'uncertain'|'published';error:string;manualPublication?:boolean;postUrl?:string};platform:'telegram'|'vk';vkNativeSource:boolean;vkSigned:boolean;vkCloseComments:boolean;telegramCaptionAbove:boolean;id:string;state:string;manualPublication:boolean;scheduledAt:number|null;optimizePhotos:boolean;optimizedPhotos:any[];text:string;textFormat:string;source:string;shareSource:string;authorProfile:string;author:string;sourceTemplate:string;authorLinkText:string;authorLinkTarget:string;signatureText:string;signatureUrl:string;buttonText:string;buttonUrl:string;embedTarget:string;embedUrl:string;embedSmall:boolean;embedAbove:boolean;publishMode:string;fandom:string;translator:string;tags:string;creditMode:string;hideLinkPreview:boolean;spoiler:boolean;silent:boolean;language:string;includeSource:boolean;channel:string;delivery:string;collecting:boolean;revision:number;error:string;upload:any;items:Item[];excludedItems?:string[];vkPostUrl:string;vkEditText:string|null}
const publishedCompletely=(draft:Draft)=>draft.state==='published'&&(!draft.secondaryResult||draft.secondaryResult.state==='published')
const completedDraft=(draft:Draft)=>draft.state==='remote_scheduled'||publishedCompletely(draft)
const fields=(d:Draft)=>({copySourceText:d.copySourceText,sourceTextManaged:d.sourceTextManaged,tagsEdited:d.tagsEdited,secondaryChannel:d.secondaryChannel||'',platform:d.platform,vkNativeSource:d.vkNativeSource,vkSigned:d.vkSigned,vkCloseComments:d.vkCloseComments,telegramCaptionAbove:d.telegramCaptionAbove,excludedItems:d.excludedItems || [],text:d.text,textFormat:d.textFormat,author:d.author,sourceTemplate:d.sourceTemplate,authorLinkText:d.authorLinkText,authorLinkTarget:d.authorLinkTarget,signatureText:d.signatureText,signatureUrl:d.signatureUrl,buttonText:d.buttonText,buttonUrl:d.buttonUrl,optimizePhotos:d.optimizePhotos,embedTarget:d.embedTarget,embedUrl:d.embedUrl||'',embedSmall:d.embedSmall,embedAbove:d.embedAbove,publishMode:d.publishMode,fandom:d.fandom,translator:d.translator,tags:d.tags,creditMode:d.creditMode,hideLinkPreview:d.hideLinkPreview,spoiler:d.spoiler,silent:d.silent,language:d.language,includeSource:d.includeSource,channel:d.channel,delivery:d.delivery})
function CaptionPreview({caption}:{caption:any}){return <div className="ml-post-caption">{caption.paragraphs.map((parts:any[],i:number)=><p key={i}>{parts.map((part:any,j:number)=>part.url?<a key={j} href={part.url} title={part.url} target="_blank" rel="noopener noreferrer" className="text-ring underline">{part.text}</a>:part.text)}</p>)}</div>}
function EmbedPreview({options,title,channel}:{options:any;title:string;channel?:any}){const {t}=useI18n();if(options.is_disabled)return null;const host=new URL(options.url).hostname;return <div data-slot="post-embed-preview" className={'ml-post-embed '+(options.prefer_small_media?'':'ml-post-embed-wide')}><span aria-hidden="true" data-slot="post-embed-accent" className="ml-post-embed-accent"/><div className="min-w-0 flex-1"><span className="text-[10px] text-muted-foreground">{host}</span><strong className="block text-xs text-ring">{title||host}</strong><a href={options.url} title={options.url} target="_blank" rel="noopener noreferrer" className="mt-1 block wrap-anywhere text-xs underline">{options.url}</a><p className="mt-2 text-xs text-muted-foreground">{t('posting.embedApproximate')}</p></div><span aria-hidden="true" className={options.prefer_small_media?'ml-post-embed-thumb':'ml-post-embed-thumb ml-post-embed-large'}>{channel?<ChannelAvatar channel={channel} className="size-12"/>:<Link2/>}</span></div>}
function PreviewMedia({item,small=false,spoiler=false}:{item:Item;small?:boolean;spoiler?:boolean}){
  const {t}=useI18n(),[url,setUrl]=useState(''),[revealed,setRevealed]=useState(false)
  useEffect(()=>setRevealed(false),[item.id,spoiler])
  useEffect(()=>{let closed=false,value='';void(async()=>{try{const dir=await getEnv().navigator.storage.getDirectory(),file=await (await(await dir.getDirectoryHandle('medialatch-downloads')).getFileHandle(item.id)).getFile();value=URL.createObjectURL(new Blob([file],{type:item.mime}));if(closed)URL.revokeObjectURL(value);else setUrl(value)}catch{}})();return()=>{closed=true;if(value)URL.revokeObjectURL(value)}},[item.id,item.mime])
  return <div className={small?'ml-post-thumbnail':'ml-post-media'} data-spoiler={spoiler&&!revealed || undefined}>{url&&item.mime.startsWith('image/')?<img src={url} alt={item.name} loading="lazy" decoding="async"/>:url&&item.mime.startsWith('video/')&&!small?<video src={url} controls preload="metadata"/>:<File aria-label={item.name} className="size-5"/>}{spoiler&&!small?<button type="button" className="ml-post-spoiler" data-slot="post-spoiler-reveal" aria-pressed={revealed} aria-label={t(revealed?'posting.hideSpoiler':'posting.revealSpoiler')} onClick={()=>setRevealed(v=>!v)}>{revealed?<EyeOff aria-hidden="true"/>:<><Eye aria-hidden="true"/><span>{t('posting.revealSpoiler')}</span></>}</button>:null}</div>
}
function Delivery({value,onChange,disabled}:{value:string;onChange:(v:string)=>void;disabled:boolean}){
  const {t}=useI18n()
  return <Segmented role="group" aria-label={t('cloud.telegram.delivery')} className="ml-sub ml-post-delivery flex rounded-full p-1">{['media','document','text'].map(v=><Button key={v} type="button" size="sm" variant="ghost" aria-pressed={value===v} title={t('posting.delivery.'+v)} disabled={disabled} onClick={()=>onChange(v)}>{t('posting.delivery.'+v)}</Button>)}</Segmented>
}
function PublishedVKActions({row,canEdit,busy,error,onSave}:{row:Draft;canEdit:boolean;busy:boolean;error:string;onSave:(revision:number,text:string)=>Promise<boolean>}){
  const {t}=useI18n()
  const [edit,setEdit]=useState<{revision:number;text:string}|null>(null)
  const pending=row.vkEditText!==null
  const retry=pending&&row.vkEditText===edit?.text
  const revision=retry?row.revision:edit?.revision
  return <div className="flex flex-wrap gap-2" data-slot="vk-published-actions">
    {error&&(!edit||!canEdit)?<p role="alert" className="basis-full text-sm text-danger">{error}</p>:null}
    <Button asChild size="sm" variant="outline"><a href={row.vkPostUrl} target="_blank" rel="noopener noreferrer"><ExternalLink/>{t('posting.vk.openPost')}</a></Button>
    {canEdit?<Dialog.Root open={edit!==null} onOpenChange={open=>{if(!busy)setEdit(open?{revision:row.revision,text:row.vkEditText??row.text}:null)}}>
      <Dialog.Trigger asChild><Button size="sm" variant="outline" disabled={busy}><Pencil/>{t('posting.vk.editText')}</Button></Dialog.Trigger>
      <Dialog.Portal><Dialog.Overlay className="ml-post-link-overlay"/><Dialog.Content className="ml-post-link-dialog ml-floating-surface border" data-slot="vk-edit-dialog">
        <Dialog.Title className="text-base font-semibold">{t('posting.vk.editText')}</Dialog.Title>
        <Dialog.Description className="text-xs text-muted-foreground">{t(pending?'posting.vk.retryEditHelp':'posting.vk.editHelp')}</Dialog.Description>
        <Label htmlFor="vkEditText">{t('posting.text')}</Label>
        <Textarea id="vkEditText" rows={5} maxLength={15895} value={edit?.text??''} disabled={busy} readOnly={pending} onChange={e=>setEdit(current=>current?{...current,text:e.target.value}:null)}/>
        {error||edit&&revision!==row.revision?<p role="alert" className="text-sm text-danger">{error||t('posting.error.POST_CHANGED')}</p>:null}
        <div className="flex flex-wrap justify-end gap-2">
          {pending||error?<Button asChild size="sm" variant="ghost"><a href={row.vkPostUrl} target="_blank" rel="noopener noreferrer"><ExternalLink/>{t('posting.vk.openPost')}</a></Button>:null}
          <Dialog.Close asChild><Button size="sm" variant="ghost" disabled={busy}>{t('data.cancel')}</Button></Dialog.Close>
          <Button size="sm" data-slot="vk-edit-submit" disabled={busy||!edit||!edit.text.trim()||edit.text===row.text&&!retry||revision!==row.revision||pending&&!retry} onClick={async()=>{if(edit&&revision!==undefined&&await onSave(revision,edit.text))setEdit(null)}}>{t('posting.vk.saveEdit')}</Button>
        </div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>:null}
  </div>
}
function ChannelDefaults({controller,channels,vkPins}:{controller:any;channels:any[];vkPins:string[]}){
  const {t}=useI18n(),[channel,setChannel]=useState(channels[0]?.id || ''),[value,setValue]=useState<any>(null),[saved,setSaved]=useState(false),[busy,setBusy]=useState(false),[changed,setChanged]=useState(false),activeChannel=changed||channels.some(ch=>ch.id===channel)?channel:channels[0]?.id || '',channelMissing=!!channel&&!channels.some(ch=>ch.id===channel),[loading,setLoading]=useState(!!activeChannel),[reload,setReload]=useState(0),ticket=useRef(0),isLoading=loading||activeChannel!==channel
  useEffect(()=>{if(activeChannel!==channel)setChannel(activeChannel);let closed=false;const current=++ticket.current;setValue(null);setSaved(false);setChanged(false);setLoading(!!activeChannel);if(activeChannel)void controller.defaults(activeChannel).then((v:any)=>{if(!closed&&current===ticket.current){setValue(v);setLoading(false);setChanged(false)}});return()=>{closed=true}},[activeChannel,controller,reload])
  if(!channels.length&&!changed)return null
  return <details className="ml-sub rounded-xl" data-slot="post-empty-defaults"><DisclosureSummary icon={<Link2/>}>{t('posting.channelDefaults')}</DisclosureSummary><div data-slot="details-grid-body"><div className="space-y-3 p-3"><Label htmlFor="postDefaultChannel">{t('cloud.telegram.channel')}</Label><ChannelPicker id="postDefaultChannel" className="w-full" channels={channels} vkPins={vkPins} onVKPin={controller.pinVK} value={activeChannel} disabled={busy||changed} onSelect={setChannel}/>{channelMissing&&changed?<p id="post-defaults-channel-missing" role="status" className="text-xs text-warning">{t('posting.defaultsChannelMissing')}</p>:null}{value?<><div><Label htmlFor="postDefaultTags">{t('posting.tags')}</Label><Input id="postDefaultTags" maxLength={1000} disabled={busy} value={value.tags} onChange={e=>{setValue({...value,tags:e.target.value});setSaved(false);setChanged(true)}}/></div><div className="ml-post-fields"><label className="ml-post-option"><span>{t('posting.source')}</span><Switch checked={value.includeSource} disabled={busy} onCheckedChange={includeSource=>{setValue({...value,includeSource});setSaved(false);setChanged(true)}}/></label><label className="ml-post-option"><span>{t('posting.copySourceText')}</span><Switch checked={value.copySourceText??true} disabled={busy} onCheckedChange={copySourceText=>{setValue({...value,copySourceText});setSaved(false);setChanged(true)}}/></label></div><div><Label htmlFor="postDefaultSignature">{t('posting.signatureText')}</Label><Textarea id="postDefaultSignature" aria-describedby={channelMissing&&changed?'post-defaults-channel-missing':undefined} maxLength={4096} rows={2} disabled={busy} value={value.signatureText} onChange={e=>{setValue({...value,signatureText:e.target.value});setSaved(false);setChanged(true)}}/><p className="mt-1 text-xs text-muted-foreground">{t('posting.signatureSyntax')}</p></div>{!activeChannel.startsWith('vk:')?<div><Label htmlFor="postDefaultSourceTemplate">{t('posting.sourceTemplate')}</Label><Textarea id="postDefaultSourceTemplate" maxLength={1000} rows={2} disabled={busy} value={value.sourceTemplate} aria-describedby="postDefaultSourceTemplateHint" onChange={e=>{setValue({...value,sourceTemplate:e.target.value});setSaved(false);setChanged(true)}}/><p id="postDefaultSourceTemplateHint" className="mt-1 text-xs text-muted-foreground">{t('posting.sourceTemplateHint')}</p></div>:null}<div className="ml-post-fields"><div><Label htmlFor="postDefaultAuthor">{t('posting.authorLinkText')}</Label><Input id="postDefaultAuthor" maxLength={160} disabled={busy} value={value.authorLinkText} onChange={e=>{setValue({...value,authorLinkText:e.target.value});setSaved(false);setChanged(true)}}/></div><div><Label htmlFor="postDefaultTarget">{t('posting.authorLinkTarget')}</Label><Select value={value.authorLinkTarget} disabled={busy} onValueChange={v=>{setValue({...value,authorLinkTarget:v});setSaved(false);setChanged(true)}}><SelectTrigger id="postDefaultTarget" className="w-full"><SelectValue/></SelectTrigger><SelectContent>{['post','profile','share'].map(v=><SelectItem key={v} value={v}>{t('posting.linkTarget.'+v)}</SelectItem>)}</SelectContent></Select></div></div><Button size="sm" variant="outline" disabled={busy||channelMissing} onClick={async()=>{setBusy(true);try{const ok=!!await controller.act('POSTS_DEFAULTS_SAVE',{channel:activeChannel,value});setSaved(ok);if(ok)setChanged(false)}finally{setBusy(false)}}}><Save/>{t('posting.saveDefaults')}</Button>{changed?<Button size="sm" variant="ghost" disabled={busy} onClick={()=>{setChanged(false);setReload(v=>v+1)}}>{t('posting.discard')}</Button>:null}{saved?<p role="status" className="text-xs text-success">{t('posting.defaultsSaved')}</p>:null}</>:<div role="status" className="text-xs text-muted-foreground">{t(isLoading?'cloud.loading':'posting.error.POST_DEFAULTS_FAILED')}{!isLoading?<Button size="sm" variant="ghost" onClick={()=>setReload(v=>v+1)}>{t('posting.retryDefaults')}</Button>:null}</div>}</div></div></details>
}
function Publisher({active,onManage,token='',onClose,theme}:{active:boolean;onManage:()=>void;token?:string;onClose?:()=>Promise<void>;theme?:string}){
  const {t,plural,lang,locale}=useI18n(),[controller]=useState(()=>createPosts(getEnv().chrome,token)),s:any=useStore(controller.store)
  const mediaId=useId()
  const activeTheme=token?(theme??getEnv().window.document.documentElement.dataset.theme??'obsidian'):undefined
  const [view,setView]=useState<'drafts'|'publications'>('drafts')
  const [receipt,setReceipt]=useState<Draft|null>(null)
  const [receiptPreference,setReceiptPreference]=useState<'idle'|'saving'|'error'>('idle')
  const returnToSource=useRef<HTMLButtonElement>(null)
  const recoveryKey=token?'ml-post-editor:overlay':'ml-post-editor:manager'
  const [initialRecovery]=useState<{id:string;baseline:string;value:ReturnType<typeof fields>}|null>(()=>{
    try{
      const entry=JSON.parse(getEnv().window.sessionStorage.getItem(recoveryKey))
      return typeof entry?.id==='string'&&typeof entry.baseline==='string'&&typeof entry.value?.text==='string'?entry:null
    }catch{return null}
  })
  const recovery=useRef(initialRecovery)
  const [selected,setSelected]=useState(()=>!token&&initialRecovery?.id||new URLSearchParams(getEnv().location.search).get('draft')||'')
  const [optionsOpen,setOptionsOpen]=useState(false)
  const restoreSecondaryFocus=useRef(false)
  const [channelPickerOpen,setChannelPickerOpen]=useState(false),[secondaryExpanded,setSecondaryExpanded]=useState(false),[secondaryPickerOpen,setSecondaryPickerOpen]=useState(false)
  const [form,setForm]=useState<Draft|null>(null),baseline=useRef(''),dirty=useRef(false),[edited,setEdited]=useState(false),[confirm,setConfirm]=useState(''),[publishConfirm,setPublishConfirm]=useState(''),[deleteConflict,setDeleteConflict]=useState<{id:string;from:number}|null>(null),[clearConfirm,setClearConfirm]=useState(false),[fileTarget,setFileTarget]=useState(''),input=useRef<HTMLInputElement>(null),pastingRef=useRef(false),[pasting,setPasting]=useState(false)
  const textInput=useRef<HTMLTextAreaElement>(null),signatureInput=useRef<HTMLTextAreaElement>(null),newFile=useRef(false),linkOrigin=useRef<HTMLElement|null>(null),[link,setLink]=useState<{field:'text'|'signatureText';existing:boolean;start:number;end:number;before:string;text:string;url:string}|null>(null),[linkError,setLinkError]=useState(''),[loadingStyle,setLoadingStyle]=useState(false),[styleError,setStyleError]=useState(false),styleRead=useRef(0),[pasteError,setPasteError]=useState(''),[metadata,setMetadata]=useState<MetadataSection | ''>(''),[dragging,setDragging]=useState(false)
  const tg=s.telegram,vk=s.vk,channels=[...(tg?.channels || []).map((c:any)=>({...c,platform:'telegram'})),...(vk?.channels || [])],row:Draft|undefined=s.drafts.find((p:Draft)=>p.id===selected),embedded=!!token
  const [schedule,setSchedule]=useState<{id:string;channel:string;mode:string;at:string}|null>(null)
  const [reconnecting,setReconnecting]=useState(false),[reconnectError,setReconnectError]=useState('')
  const reconnectRun=useRef<AbortController|null>(null)
  useEffect(()=>()=>reconnectRun.current?.abort(),[active,selected,view])
  const currentSchedule=schedule?.id===row?.id&&schedule?.channel===form?.channel&&row?.state==='draft'&&!form?.secondaryChannel?schedule:null
  const recoveredDate=row?.state==='draft'&&row.channel.startsWith('vk:')&&row.scheduledAt&&!form?.secondaryChannel?new Date(row.scheduledAt):null
  const recoveredAt=recoveredDate&&Number.isFinite(recoveredDate.getTime())?recoveredDate.getTime():null
  const rememberedTiming=s.timing?.channels?.[form?.channel || ''] ?? s.timing?.value
  const timing=form?.secondaryChannel?'now':currentSchedule?.mode||(recoveredAt?'at':rememberedTiming==='queue'?'queue':'now')
  const when=currentSchedule?.at??(recoveredAt&&recoveredDate?new Date(recoveredAt-recoveredDate.getTimezoneOffset()*60000).toISOString().slice(0,16):'')
  useEffect(()=>setSchedule(null),[selected,form?.secondaryChannel])
  useEffect(()=>{if(recoveredAt||row?.state&&row.state!=='draft'&&row.state!=='sending')setSchedule(null)},[recoveredAt,row?.state])
  const isVK=form?.channel.startsWith('vk:')===true,connectionReady=isVK?vk?.state==='connected':tg?.state==='connected'
  const telegramScheduleUncertain=!!row&&row.state==='uncertain'&&row.scheduledAt!==null&&!row.channel.startsWith('vk:')
  const readyChannels=channels.filter((ch:any)=>ch.id.startsWith('vk:')?vk?.state==='connected':tg?.state==='connected')
  const selectedChannel=channels.find((ch:any)=>ch.id===form?.channel),channelLabel=selectedChannel?.label
  const draftGroups=new Map<string,Draft[]>(),finishedGroups=new Map<string,Draft[]>()
  const workingCount=(s.drafts as Draft[]).filter(draft=>!completedDraft(draft)).length
  for(const draft of s.drafts as Draft[]){
    const groups=completedDraft(draft)?finishedGroups:draftGroups
    const group=groups.get(draft.channel)
    if(group)group.push(draft)
    else groups.set(draft.channel,[draft])
  }
  const [savedPage,setSavedPage]=useState<{files:SavedFile[];next:number|null}|null>(null),[savedLoading,setSavedLoading]=useState(false),savedRequest=useRef(0),savedFiles=savedPage?.files,[savedSelection,setSavedSelection]=useState<string[]>([]),[savedOpen,setSavedOpen]=useState(false)
  const [prior,setPrior]=useState<{key:string;at:number|null}|null>(null)
  const priorKey=active&&row?.state==='draft'&&form?.source&&selectedChannel?JSON.stringify([row.id,form.source,form.channel]):''
  const loadSavedPage=async(offset=0)=>{
    const request=++savedRequest.current
    setSavedLoading(true)
    const page=await controller.savedEligible(offset)
    if(request!==savedRequest.current)return
    setSavedPage(current=>offset&&current?{files:[...current.files,...page.files.filter((f:SavedFile)=>!current.files.some(item=>item.id===f.id))],next:page.next}:page)
    setSavedLoading(false)
  }
  useEffect(()=>{
    setSavedSelection([]);setSavedPage(null);setSavedLoading(false)
    if(!active||embedded||!row?.id||!savedOpen)return
    void loadSavedPage()
    return()=>{savedRequest.current++}
  },[active,embedded,row?.id,savedOpen,controller])
  useEffect(()=>{
    if(!priorKey||!row||!form)return
    let current=true
    void controller.priorPublication(row.id,form.channel).then(at=>{if(current)setPrior({key:priorKey,at})})
    return()=>{current=false}
  },[priorKey,controller])
  useEffect(()=>{
    if(!active)return
    const doc=getEnv().window.document,refresh=()=>{if(!doc.hidden)void controller.load()}
    controller.activate()
    const timer=setInterval(refresh,30000)
    doc.addEventListener('visibilitychange',refresh)
    return()=>{clearInterval(timer);doc.removeEventListener('visibilitychange',refresh)}
  },[active,controller])
  const watching=useRef(active);watching.current=active
  useEffect(()=>controller.watch(()=>watching.current&&!getEnv().window.document.hidden),[controller])
  useEffect(()=>()=>controller.dispose(),[controller])
  const clearRecovery=()=>{recovery.current=null;try{getEnv().window.sessionStorage.removeItem(recoveryKey)}catch{}}
  useEffect(()=>{
    if(!row){if(s.status==='ready'&&s.drafts.length&&!dirty.current){setForm(null);setSelected(((s.drafts as Draft[]).find(draft=>!completedDraft(draft))||s.drafts[0]).id)}return}
    const saved=JSON.stringify(fields(row))
    if(!dirty.current||form?.id!==row.id){
      const entry=recovery.current?.id===row.id?recovery.current:null
      const restored=entry&&saved!==JSON.stringify(entry.value)
      if(entry){if(restored)recovery.current=null;else clearRecovery()}
      setStyleError(false)
      setForm(restored?{...row,...entry.value}:row)
      baseline.current=restored?entry.baseline:saved
      dirty.current=!!restored;setEdited(!!restored)
    }else setForm(p=>p?{...row,...fields(p),revision:saved===baseline.current?row.revision:p.revision}:p)
  },[row?.id,row?.revision,s.status,s.drafts.length,selected])
  useEffect(()=>{
    if(!edited||!form)return
    try{getEnv().window.sessionStorage.setItem(recoveryKey,JSON.stringify({id:form.id,baseline:baseline.current,value:fields(form)}))}
    catch{ /* The unload guard still protects edits when storage is unavailable. */ }
  },[edited,form,recoveryKey])
  useEffect(()=>{
    if(!edited)return
    const win=getEnv().window
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    win.addEventListener('beforeunload',warn)
    return ()=>win.removeEventListener('beforeunload',warn)
  },[edited])
  const applyEdit=(p:Draft|null,value:Partial<Draft>)=>{
    if(!p)return p
    const next={...p,...value}
    if(value.text!==undefined&&value.copySourceText===undefined)next.sourceTextManaged=false
    if(value.tags!==undefined&&value.tagsEdited===undefined)next.tagsEdited=true
    if((value.signatureText!==undefined||value.signatureUrl!==undefined)&&value.embedTarget===undefined&&p.embedTarget?.startsWith('signature')){
      const P=(globalThis as any).MediaLatchPosts,old=P.signatureLinks(p),selected=p.embedTarget==='signature'?old[0]:old.find((link:any)=>link.key===p.embedTarget)
      const matches=selected?P.signatureLinks(next).filter((link:any)=>link.url===selected.url):[],occurrences=selected?P.inline(next.signatureText).parts.filter((part:any)=>part.url===selected.url).length:0
      next.embedTarget=matches.length===1&&occurrences<=1?matches[0].key:'none'
      if(next.embedTarget==='none')next.hideLinkPreview=true
    }
    return next
  }
  const edit=(value:Partial<Draft>)=>{setForm(p=>applyEdit(p,value));dirty.current=true;setEdited(true);setConfirm('')}
  const adopt=(p:Draft)=>{clearRecovery();setForm(p);baseline.current=JSON.stringify(fields(p));dirty.current=false;setEdited(false)}
  useEffect(()=>{setSecondaryExpanded(false);setSecondaryPickerOpen(false);setChannelPickerOpen(false)},[form?.id])
  const showSecondary=Boolean(form?.secondaryChannel)||secondaryExpanded
  const hasChannel=!!form&&channels.some((ch:any)=>ch.id===form.channel)
  const openChannelSelector=()=>{
    const trigger=getEnv().window.document.getElementById('postChannel')
    trigger?.scrollIntoView?.({block:'nearest',inline:'nearest'})
    trigger?.focus?.({preventScroll:true})
    setChannelPickerOpen(true)
  }
  const conflict=!!row&&!!form&&edited&&form.id===row.id&&JSON.stringify(fields(row))!==baseline.current
  const locked=!row || row.state!=='draft' || s.busy || reconnecting || row.collecting || loadingStyle || pasting,mediaLocked=locked||row?.collecting||!!row?.upload||edited
  const P=(globalThis as any).MediaLatchPosts
  const selectedItems:Item[]=form?P.selectedItems(form):[]
  const canSpoilMedia=!!form?.channel&&!isVK&&form.publishMode!=='text'&&form.delivery==='media'&&selectedItems.some(item=>item.state==='ready')
  const creditsFilled=form?(['author','tags','fandom','translator'] as const).filter(key=>form[key].trim()).length:0
  const linkedCredit=!!form&&(!!form.authorLinkText||form.creditMode==='linked_author'&&!!form.author)
  const rendered=form?captionOf(form):null
  const publications=form?[form.channel,form.secondaryChannel].filter((channel,i)=>i===0||channel).map(channel=>{
    const provider=P.platform(channel)
    const result=P.publication(form,{provider,issuer:provider==='telegram'&&tg.state==='connected'&&!tg.supportsUrlButton?'mtproto:':''},rendered)
    return {...result,channel,provider} as {channel:string;provider:string;text:string;limit:number;error:string}
  }):[]
  const primary=publications[0],secondary=publications[1],publicationErrors=publications.filter(result=>result.error)
  const rawTextLimit=P.draftTextLimit(form?.channel),rawTextTooLong=!!form&&form.text.length>rawTextLimit
  const invalidPublication=rawTextTooLong||publicationErrors.length>0
  const needsDraftContent=!!form&&!form.text.trim()&&!form.items.length&&!rawTextTooLong&&
    publicationErrors.every(({error})=>error==='POST_NO_MEDIA'||error==='POST_TEXT_REQUIRED')
  const canPublish=!!form&&form.id===row?.id&&!locked&&!conflict&&!row?.upload&&connectionReady&&hasChannel&&!invalidPublication&&
    (!form.secondaryChannel||readyChannels.some((ch:any)=>ch.id===form.secondaryChannel&&ch.id!==form.channel))
  const save=async()=>{if(!form||loadingStyle||conflict)return null;const p=await controller.act('POSTS_SAVE',{id:form.id,revision:form.revision,value:fields(form)});if(p&&typeof p==='object'){adopt(p as Draft);if(embedded&&row?.channel!==form.channel&&currentSchedule&&currentSchedule.mode!=='at')await controller.act('POSTS_TIMING',{id:p.id,channel:p.channel,mode:currentSchedule.mode});return p as Draft}return null}
  const canClose=!loadingStyle&&!pasting&&!reconnecting&&(!s.busy||row?.state==='sending'||!!row?.upload)
  const close=async()=>{if(!receipt){if(!canClose)return;if(edited && !await save())return;}await onClose?.()}
  const hideReceipt=async()=>{
    setReceiptPreference('saving')
    try{await getEnv().chrome.storage.local.set({hidePostReceipt:true})}
    catch{setReceiptPreference('error');return}
    await close()
  }
  useEffect(()=>{if(!embedded)return;const escape=()=>void close();getEnv().window.addEventListener('medialatch-post-close',escape);return()=>getEnv().window.removeEventListener('medialatch-post-close',escape)},[embedded,receipt,edited,s.busy,reconnecting,loadingStyle,pasting,form,row?.state,row?.upload])
  useEffect(()=>{if(receipt)returnToSource.current?.focus()},[receipt])
  const upload=async(file:File,replace='')=>{const base=edited?await save():row;if(!base)return;const p=await controller.upload(base.id,base.revision,file,getEnv().navigator.storage,replace);if(p)adopt(p as Draft)}
  const appendSaved=async()=>{
    const base=edited?await save():row
    if(!base)return
    const files=(savedFiles || []).filter(file=>!file.unverified&&savedSelection.includes(file.id)).map(({id,op})=>({id,op}))
    const result=await controller.act('POSTS_ATTACH_SAVES',{id:base.id,revision:base.revision,files})
    if(result&&typeof result==='object'){adopt(result as Draft);setSavedSelection([])}
    else{setSavedSelection([]);await loadSavedPage()}
  }
  const chooseFile=(id='')=>{setFileTarget(id);input.current?.click()}
  const changeChannel=async(channel:string)=>{if(!row)return;const ticket=++styleRead.current,id=row.id;edit({channel,secondaryChannel:form?.secondaryChannel===channel?'':form?.secondaryChannel||'',platform:channel.startsWith('vk:')?'vk':'telegram'});setStyleError(false);setLoadingStyle(true);try{const style=await controller.defaults(channel,id);if(!style&&styleRead.current===ticket)setStyleError(true);if(style&&styleRead.current===ticket)setForm(p=>p?.id===id&&p.channel===channel?applyEdit(p,{...style,...P.sourceTextEdit(p,style.copySourceText??s.copySourceText),tags:(p.tagsEdited??!!p.tags)?p.tags:P.mergeTags(style.tags,p.captureTags),tagsEdited:p.tagsEdited??!!p.tags,creditMode:style.authorLinkText?'linked_author':p.creditMode}):p);}finally{if(styleRead.current===ticket)setLoadingStyle(false)}}
  const openLink=(trigger:HTMLButtonElement,key:'text'|'signatureText'='text',part?:any)=>{if(!form||locked)return;const field=key==='text'?textInput.current:signatureInput.current,before=form[key],start=field?.selectionStart ?? before.length,end=field?.selectionEnd ?? start,existing=part||(globalThis as any).MediaLatchPosts.inline(before,isVK).parts.find((p:any)=>p.url&&start>=p.start&&end<=p.end);linkOrigin.current=trigger;setLinkError('');setLink({field:key,existing:!!existing,start:existing?.start ?? start,end:existing?.end ?? end,before,text:existing?.text ?? before.slice(start,end),url:existing?.url || ''})}
  const insertLink=()=>{if(!link||!form||locked)return;try{if(form[link.field]!==link.before)throw Error('POST_CHANGED');const text=link.existing?link.before.slice(0,link.start)+link.before.slice(link.end):link.before,result=(globalThis as any).MediaLatchPosts.wrapLink(text,link.start,link.existing?link.start:link.end,link.url,link.text,isVK);if(result.value.length>(link.field==='text'?rawTextLimit:4096))throw Error('POST_TEXT_LIMIT');edit({[link.field]:result.value,...link.field==='text'?{textFormat:'links'}:{signatureUrl:''}});linkOrigin.current=link.field==='text'?textInput.current:signatureInput.current;setLink(null);requestAnimationFrame(()=>{const field=link.field==='text'?textInput.current:signatureInput.current;field?.focus();field?.setSelectionRange(result.caret,result.caret)})}catch(e){setLinkError((e as Error).message)}}
  const pasteLocked=locked||!!row?.upload
  const pasteImage=async(replace='')=>{if(pasteLocked||pastingRef.current)return;pastingRef.current=true;setPasting(true);setPasteError('');try{const entries=await getEnv().navigator.clipboard.read(),item=entries.find((p:any)=>p.types.some((type:string)=>type.startsWith('image/')));if(!item)throw Error();const type=item.types.find((v:string)=>v.startsWith('image/')),blob=await item.getType(type);await upload(new globalThis.File([blob],'clipboard.'+(type.split('/')[1]==='jpeg'?'jpg':type.split('/')[1]),{type}),replace);}catch{setPasteError('POST_CLIPBOARD_FAILED')}finally{pastingRef.current=false;setPasting(false)}}
  const dropFiles=async(files:FileList|File[])=>{
    setDragging(false);if(pasteLocked||pastingRef.current||!files.length)return
    if(files.length!==1){setPasteError('POST_ONE_FILE');return}
    pastingRef.current=true;setPasting(true);setPasteError('')
    try{await upload(files[0])}finally{pastingRef.current=false;setPasting(false)}
  }
  const error=(code:string)=>t('posting.error.'+code)===('posting.error.'+code)?t('posting.error.POST_FAILED'):t('posting.error.'+code)
  const choosingScheduleTime=row?.state==='draft'&&timing==='at'&&!form?.secondaryChannel
  const [scheduleNow,setScheduleNow]=useState(Date.now)
  useEffect(()=>{
    if(!active||!choosingScheduleTime||!when)return
    const refresh=()=>setScheduleNow(Date.now())
    refresh()
    const timer=setInterval(refresh,1000)
    return ()=>clearInterval(timer)
  },[active,choosingScheduleTime,when])
  const scheduleAt=!currentSchedule&&recoveredAt!==null?recoveredAt:new Date(when).getTime()
  const invalidSchedule=choosingScheduleTime&&!(globalThis as any).MediaLatchPosts.scheduleTimeValid(scheduleAt,scheduleNow)
  const validPublishTime=()=>timing!=='at'||P.scheduleTimeValid(scheduleAt,Date.now())
  const sendDraft=async(draft:Draft,vkConnectionId?:string)=>{
    const ok=await controller.act(timing==='now'?'POSTS_PUBLISH':'POSTS_SCHEDULE',{id:draft.id,revision:draft.revision,...vkConnectionId?{vkConnectionId}:{},...timing!=='now'?{mode:timing,at:timing==='at'?scheduleAt:undefined}:{}});
    const done=typeof ok==='object'?ok as Draft:(controller.store.getState().drafts as Draft[]).find(row=>row.id===draft.id);
    if(ok&&done?.state!=='draft')setSchedule(null)
    if(ok&&embedded){
      if(done&&(completedDraft(done)||done.state==='scheduled')){
        const prefs=await getEnv().chrome.storage.local.get({hidePostReceipt:false}).catch(()=>null)
        if(prefs?.hidePostReceipt===true)await onClose?.()
        else setReceipt(done)
      }
    }
  }
  const publish=async()=>{
    if(!canPublish||!validPublishTime())return
    const draft=await save();if(draft)await sendDraft(draft)
  }
  const isPageError=!s.errorContext?.id||s.errorContext.action==='POSTS_REMOVE'
  const actionError=!isPageError&&row?.id===s.errorContext?.id?s.error:''
  const editError=s.errorContext?.action==='POSTS_VK_EDIT'?actionError:''
  const preflightAuthFailed=actionError==='VK_AUTH'&&['POSTS_PUBLISH','POSTS_SCHEDULE'].includes(s.errorContext?.action)
  const retryLeg=row?.state==='published'&&row.secondaryResult?.state==='failed'&&row.secondaryResult.channel.startsWith('vk:')&&(row.secondaryResult.error==='VK_AUTH'||preflightAuthFailed)
  const recoverChannel=retryLeg?row.secondaryResult!.channel:row?.state==='draft'&&(row.error==='VK_AUTH'||preflightAuthFailed)
    ?[row.channel,row.secondaryChannel].find(channel=>channel.startsWith('vk:')):''
  const reconnectVK=async()=>{
    if(!row||!recoverChannel||reconnectRun.current||s.busy||!vk.connectionId||(!retryLeg&&(!canPublish||invalidSchedule||form?.channel!==row.channel||form?.secondaryChannel!==row.secondaryChannel)))return
    const run=new AbortController(),signal=run.signal
    reconnectRun.current=run;setReconnecting(true);setReconnectError('')
    try{
      const result=await getEnv().chrome.runtime.sendMessage({action:'POSTS_VK_RECONNECT',id:row.id,revision:row.revision,channel:recoverChannel,...token?{token}:{}})
      if(!result?.success||typeof result.connectionId!=='string')throw Error(result?.error||'VK_AUTH')
      await controller.load()
      const resultStatus=await new Promise<typeof vk|null>(resolve=>{
        const finish=(value:typeof vk|null)=>{unsubscribe();signal.removeEventListener('abort',abort);resolve(value)}
        const abort=()=>finish(null)
        const check=()=>{
          const {status,vk}=controller.store.getState()
          if(status==='ready'&&vk.state!=='connecting')finish(vk)
        }
        const unsubscribe=controller.store.subscribe(check)
        signal.addEventListener('abort',abort,{once:true})
        if(signal.aborted)abort();else check()
      })
      if(signal.aborted||!resultStatus)return
      if(resultStatus.error||resultStatus.state!=='connected'||resultStatus.connectionId!==result.connectionId)throw Error(resultStatus.error||'VK_ACCOUNT_CHANGED')
      const current=(controller.store.getState().drafts as Draft[]).find(draft=>draft.id===row.id)
      if(current?.revision!==row.revision)throw Error('POST_CHANGED')
      if(retryLeg)await controller.act('POSTS_PUBLISH',{id:current.id,revision:current.revision,vkConnectionId:result.connectionId})
      else if(validPublishTime()){
        const draft=edited?await save():current
        if(draft&&!signal.aborted)await sendDraft(draft,result.connectionId)
      }
    }catch(e){
      if(!signal.aborted&&!(e instanceof Error&&e.message==='VK_CANCELLED'))setReconnectError(e instanceof Error?e.message:'VK_AUTH')
    }finally{
      reconnectRun.current=null;setReconnecting(false)
    }
  }
  const reconnectAction=recoverChannel?<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-slot="post-vk-reconnect">
    <p role="alert" className="min-w-0 text-sm text-danger">{error('VK_AUTH')}</p>
    <Button type="button" variant="ghost" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal text-start leading-snug"
      aria-busy={reconnecting||undefined} disabled={s.busy||reconnecting||!vk.connectionId||(retryLeg?!!row?.vkEditText:!canPublish||invalidSchedule||form?.channel!==row?.channel||form?.secondaryChannel!==row?.secondaryChannel)}
      onClick={()=>void reconnectVK()}>{t(reconnecting?'cloud.connecting':'posting.vk.reconnectRetry')}</Button>
    {reconnectError&&reconnectError!=='VK_AUTH'?<p role="alert" className="basis-full text-sm text-danger">{error(reconnectError)}</p>:null}
  </div>:null
  const orderLocked=locked||!!row?.upload||conflict
  const [mediaOrderNotice,setMediaOrderNotice]=useState('')
  const mediaOrder=usePostMediaOrder(`${form?.id}:${form?.items.map(item=>item.id).join(',')}`,orderLocked,async (id,index)=>{
    if(!row)return false
    const ids=row.items.map(item=>item.id),current=ids.indexOf(id)
    if(current<0||index<0||index>=ids.length||index===current)return false
    ids.splice(current,1)
    ids.splice(index,0,id)
    const result=await controller.act('POSTS_REORDER',{id:row.id,items:ids,revision:row.revision})
    if(!result||typeof result!=='object')return false
    const updated=result as Draft
    if(dirty.current)setForm(local=>local?.id===updated.id&&local.revision<=updated.revision?{...updated,...fields(local)}:local)
    else adopt(updated)
    setMediaOrderNotice(t('posting.mediaMoved',{name:row.items[current].name,n:index+1,total:ids.length}))
    return true
  })
  const create=async(input:{channel?:string;textOnly?:boolean}={})=>{
    const draft=await controller.act('POSTS_NEW',input)
    if(!draft||typeof draft!=='object')return null
    adopt(draft as Draft)
    setSelected(draft.id)
    return draft as Draft
  }
  const openDraft=async(channel?:string)=>{
    if(await create({channel}))requestAnimationFrame(()=>textInput.current?.focus())
  }
  const sourceLink=form?P.source(form.source):''
  const buttonAlbum=!isVK&&!!form&&form.publishMode!=='text'&&selectedItems.length>1
  const buttonAccount=!isVK&&tg?.state==='connected'&&!tg.supportsUrlButton
  const buttonBlocked=buttonAlbum||buttonAccount
  const signatureMarkup=form?P.inline(form.signatureText,isVK):null
  const signatureParts=signatureMarkup?.parts.filter((p:any)=>p.url) || []
  const credit = "Posted via MediaLatch"
  const signatureText = form?.signatureText || ""
  const creditLine = signatureText === credit ? credit : "\n" + credit
  const credited = signatureText.endsWith(creditLine)
  const withCredit = signatureText ? signatureText + "\n" + credit : credit
  const signature=form?<div className="space-y-2" data-slot="post-signature"><div className="flex flex-wrap items-center justify-between gap-1"><Label htmlFor="post-signatureText">{t("posting.signatureText")}</Label><Button size="sm" variant="ghost" disabled={locked} onMouseDown={e=>e.preventDefault()} onClick={e=>openLink(e.currentTarget,"signatureText")}><Link2/>{t("posting.insertLink")}</Button></div><Textarea id="post-signatureText" ref={signatureInput} rows={2} className="min-h-16" maxLength={4096} value={form.signatureText} disabled={locked} onChange={e=>edit({signatureText:e.target.value})}/>
    <div className="flex items-center gap-2">
      <Switch id="post-via-medialatch" checked={credited} disabled={locked||(!credited&&(!!form.signatureUrl||signatureText.includes(credit)||withCredit.length>4096))}
        onCheckedChange={on=>edit({signatureText:on?withCredit:signatureText.slice(0,-creditLine.length)})}/>
      <Label htmlFor="post-via-medialatch" className="min-w-0 leading-5">{t("posting.addCredit")}</Label>
    </div>
    {signatureParts.length?<div className="flex flex-wrap gap-1.5">{signatureParts.map((part:any)=><span key={part.start} className="inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-lg border border-sub-edge px-1 text-xs"><a href={part.url} title={part.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate px-1 text-ring underline">{part.text} · {new URL(part.url).host}</a><Button size="icon-sm" variant="ghost" aria-label={t("posting.editLink")} disabled={locked} onClick={e=>openLink(e.currentTarget,"signatureText",part)}><Pencil/></Button><Button size="icon-sm" variant="ghost" aria-label={t("posting.removeLink")} disabled={locked} onClick={()=>edit({signatureText:form.signatureText.slice(0,part.start)+part.text+form.signatureText.slice(part.end),signatureUrl:""})}><Unlink/></Button></span>)}</div>:<div className="space-y-1.5"><Label htmlFor="post-signatureUrl">{t("posting.signatureUrl")}</Label><Input id="post-signatureUrl" type="url" value={form.signatureUrl} maxLength={2048} disabled={locked} onChange={e=>edit({signatureUrl:e.target.value})}/></div>}<p className="text-xs text-muted-foreground">{t("posting.channelStyle")}</p></div>:null
  const textOnly=!!form&&(!form.items.length||form.publishMode==='text'),signatureLinks=form?P.signatureLinks(form):[]
  const hasVkDestination=isVK||form?.secondaryChannel.startsWith('vk:')===true
  const hasTelegramDestination=(!!form?.channel&&!isVK)||(!!form?.secondaryChannel&&!form.secondaryChannel.startsWith('vk:'))
  const canPlaceCaption=hasTelegramDestination&&form?.publishMode!=='text'&&form?.delivery==='media'&&!!rendered?.text&&selectedItems.length>0&&selectedItems.every(item=>
    item.state==='ready'&&(item.mime==='video/mp4'||item.mime==='image/gif'&&selectedItems.length===1||
      ['image/jpeg','image/png'].includes(item.mime)&&item.size<=10000000||
      form.optimizePhotos&&['image/jpeg','image/png','image/webp'].includes(item.mime)))
  const captionAbove=!isVK&&canPlaceCaption&&form?.telegramCaptionAbove===true
  const embedLocked=locked||!textOnly
  const embedTarget=form?.embedTarget||'none',embedKind=embedTarget.startsWith('signature')?'signature':embedTarget
  const embedMissing=!isVK&&!!form&&textOnly&&embedTarget!=='none'&&P.previewOptions(form).is_disabled
  const embedTitle=embedKind==='author'?form?.author:embedKind==='signature'?P.inline(form?.signatureText||'').text:''
  const embedChannel=embedKind==='signature'&&signatureLinks.some((p:any)=>p.url===rendered?.linkPreview.url)&&selectedChannel?.username&&new URL(rendered?.linkPreview.url||'https://invalid.test').hostname==='t.me'&&new URL(rendered.linkPreview.url).pathname.replace(/^\/|\/$/g,'').toLowerCase()===selectedChannel.username.toLowerCase()?selectedChannel:undefined
  const addTile=form&&form.items.length<10?<div data-slot="post-add-tile" className="ml-post-film-add" data-dragging={dragging || undefined}
    onDragOver={e=>{if(!pasteLocked&&Array.from(e.dataTransfer.types).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';setDragging(true)}}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false)}}
    onDrop={e=>{e.preventDefault();void dropFiles(e.dataTransfer.files)}}
    onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();e.stopPropagation();void dropFiles(e.clipboardData.files)}}}>
    <div className="ml-post-film-add-buttons">
      <Button type="button" size="sm" variant="outline" title={t('posting.dropHint')} disabled={mediaLocked} onClick={()=>chooseFile()}><ImagePlus className="size-3.5 text-ring"/>{t('posting.addMedia')}</Button>
      <Button type="button" size="sm" variant="outline" aria-label={t('posting.pasteImage')} disabled={pasteLocked} onClick={()=>void pasteImage()}><ClipboardPaste className="size-3.5 text-muted-foreground"/>{t('posting.pasteMedia')}</Button>
    </div>
    {!form.items.length?<p className="ml-post-drop-hint">{t('posting.dropHint')}</p>:null}
  </div>:null
  const draftNavigationLocked=s.busy||edited||pasting||reconnecting
  const unassignedDraft=draftGroups.get('')?.some(draft=>draft.state==='draft')
  const controls=embedded?<>
    <Button type="button" size="sm" variant="ghost" disabled={s.busy||loadingStyle||pasting} onClick={async()=>{if(edited&&!await save())return;await controller.act('POSTS_OPEN_MANAGER',{id:row?.id})}}><ExternalLink/>{t('posting.allDrafts')}</Button>
    <Button type="button" size="icon-sm" variant="ghost" disabled={!canClose} aria-label={t('posting.close')} onClick={()=>void close()}><X/></Button>
  </>:!s.drafts.length?null:readyChannels.length?<ChannelPicker data-slot="post-new-draft" size="sm"
    className={buttonVariants({size:'sm',className:'border-transparent'})} channels={readyChannels}
    vkPins={vk.pins} onVKPin={controller.pinVK} disabled={draftNavigationLocked} onSelect={channel=>void openDraft(channel)}
    choiceNote={channel=>t(draftGroups.get(channel.id)?.some(draft=>draft.state==='draft')?'posting.openDraft':'posting.new')}>
    <Plus aria-hidden="true"/>{t('posting.new')}
  </ChannelPicker>:<Button type="button" data-slot="post-new-draft" size="sm" disabled={draftNavigationLocked} onClick={()=>void openDraft()}>
    {unassignedDraft?<Pencil/>:<Plus/>}{t(unassignedDraft?'posting.openDraft':'posting.new')}
  </Button>
  const scopedDeletable=row?.state==='draft'||row?.state==='deleting'
  const deleteKey=row?row.id+':'+row.revision:''
  useEffect(()=>{
    if(!row||row.state!=='draft'||s.busy||!confirm.startsWith(row.id+':')||confirm===deleteKey)return
    setDeleteConflict({id:row.id,from:Number(confirm.split(':').at(-1))});setConfirm('')
  },[confirm,deleteKey,row?.state,s.busy])
  const attachHint=!embedded&&new URLSearchParams(getEnv().location.search).get('draft')===row?.id
    ?new URLSearchParams(getEnv().location.search).get('attach'):null
  const removeDraft=async(draft:Draft)=>{
    if(confirm!==deleteKey){setConfirm(deleteKey);return}
    setDeleteConflict(null)
    const ok=await controller.act('POSTS_REMOVE',{id:draft.id,revision:draft.revision})
    if(!ok){
      const state=controller.store.getState()
      if(state.error==='POST_CHANGED'){
        setConfirm('')
        const latest=(state.drafts as Draft[]).find(p=>p.id===draft.id)
        if(latest&&latest.revision!==draft.revision)setDeleteConflict({id:draft.id,from:draft.revision})
      }
      return
    }
    clearRecovery();dirty.current=false;setEdited(false);setSelected('');setForm(null);setConfirm('')
    if(embedded)await onClose?.()
  }
  const [presetDialogOpen,setPresetDialogOpen]=useState(false)
  const applyPreset=(style:Partial<Draft>)=>{if(form)edit({...style,...style.copySourceText===undefined?{}:P.sourceTextEdit(form,style.copySourceText),...style.tags===undefined?{}:{tags:P.mergeTags(style.tags,form.captureTags),tagsEdited:false}})}
  const presetProps={controller,state:s,form:form?{...form,copySourceText:form.copySourceText??s.copySourceText}:null,channels,embedded,locked,onApply:applyPreset,dialogOpen:presetDialogOpen,onDialogChange:setPresetDialogOpen,theme:activeTheme}
  const remaining=form?10-form.items.length:0
  const savedPicker=!embedded&&remaining>0?<details data-slot="post-from-saved" className="ml-post-saved" onToggle={event=>setSavedOpen(event.currentTarget.open)}>
    <summary data-slot="post-saved-summary" className="ml-post-saved-summary">
      <Images className="size-3.5 shrink-0 text-ring" aria-hidden="true"/>
      <span className="min-w-0 flex-1 truncate">{savedFiles?t('posting.fromSaved',{n:savedFiles.length}):t('posting.fromSavedAction')}</span>
      <ChevronDown data-slot="disclosure-chevron" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true"/>
    </summary>
    <div data-slot="details-grid-body"><div className="ml-post-saved-body">
      {!savedFiles?.length?<p role="status" className="px-1 py-1 text-xs text-muted-foreground">{t(savedFiles?'posting.noSavedOriginals':'cloud.loading')}</p>:<ul className="ml-post-saved-list" aria-label={t('posting.fromSaved',{n:savedFiles.length})}>
        {savedFiles.map(file=>{
          if(file.unverified)return <li key={file.id} className="ml-post-saved-unverified">
            <span className="min-w-0 wrap-anywhere text-warning">{file.name} · {t('posting.error.POST_ORIGINAL_UNVERIFIED')}</span>
            <Button type="button" size="xs" variant="outline" disabled={locked||!!row?.upload} onClick={()=>chooseFile()}>{t('viewer.choose')}</Button>
          </li>
          const checked=savedSelection.includes(file.id),ext=savedFileExt(file.name)
          return <li key={file.id}><label className="ml-post-saved-choice" data-selected={checked?'true':undefined}>
            <Checkbox checked={checked} disabled={locked||!!row?.upload||savedSelection.length>=remaining&&!checked} onCheckedChange={v=>setSavedSelection(values=>v?[...values,file.id]:values.filter(id=>id!==file.id))}/>
            <SavedThumbnail file={file}/>
            <span className="min-w-0 flex-1"><FileName name={file.name} compact hideTimestamp/></span>
            {ext?<span data-slot="post-saved-badge" className="ml-post-saved-badge">{ext}</span>:null}
          </label></li>
        })}
      </ul>}
      {savedPage?.next!=null||savedSelection.length>0?<div data-slot="post-saved-actions" className="ml-post-saved-actions">
        {savedPage?.next!=null?<Button type="button" size="xs" variant="ghost" disabled={savedLoading} onClick={()=>void loadSavedPage(savedPage.next!)}>{t('posting.moreSaved')}</Button>:null}
        {savedSelection.length>0?<div className="ms-auto flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" variant="ghost" disabled={locked||!!row?.upload} onClick={()=>setSavedSelection([])}>{t('downloads.selection.clear')}</Button>
          <Button type="button" size="xs" data-slot="post-attach-saved" disabled={locked||!!row?.upload||savedSelection.length>remaining} onClick={()=>void appendSaved()}><Plus aria-hidden="true" className="size-3.5"/>{t('posting.attachSelected',{n:savedSelection.length})}</Button>
        </div>:null}
      </div>:null}
    </div></div>
  </details>:null
  const media=form&&row?<section data-slot="post-attached-media" aria-labelledby={mediaId} className={cn("ml-post-media-panel space-y-2.5",embedded?"border-t border-sub-edge pt-3":"ml-sub rounded-xl p-3")}>
    <header className="ml-post-media-head">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 id={mediaId} className="text-sm font-semibold">{t('posting.media')}</h3>
        <span data-slot="post-attachment-limit" className="ml-post-media-count tabular-nums" aria-live="polite">{form.items.length.toLocaleString(locale)} / 10</span>
        {form.items.length>0&&selectedItems.length<form.items.length?<span className="text-[11px] text-muted-foreground tabular-nums" aria-live="polite">{t('posting.selectedCount',{n:selectedItems.length,total:form.items.length})}</span>:null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {form.items.length>1&&!!form.excludedItems?.length?<Button type="button" size="xs" variant="ghost" disabled={locked} onClick={()=>edit({excludedItems:[]})}>{t('posting.selectAll')}</Button>:null}
        <HelpTip label={t(isVK?'posting.vk.mediaHint':'posting.albumHint')} triggerSlot="post-media-help" side="bottom" align="end" theme={activeTheme}>{t(isVK?'posting.vk.mediaHint':'posting.albumHint')}</HelpTip>
      </div>
    </header>
    {savedPicker}
    {form.items.length||row.collecting||row.upload?<ul ref={mediaOrder.list} data-slot="post-filmstrip" className="ml-post-filmstrip" aria-labelledby={mediaId} tabIndex={form.items.length>1?0:undefined}>
      {form.items.map((item,index)=>{
        const number=index+1, checkboxId=`${mediaId}-${item.id}`
        const included=!form.excludedItems?.includes(item.id)
        const onlySelected=selectedItems.length===1&&selectedItems[0]?.id===item.id
        const selectionLabel=t(onlySelected?'posting.selectAll':'posting.onlyItem',{n:number})
        const actions=[
          [t('posting.moveUp'),ArrowLeft,orderLocked||index===0,()=>void mediaOrder.commit(item.id,index-1)],
          [t('posting.moveDown'),ArrowRight,orderLocked||index===form.items.length-1,()=>void mediaOrder.commit(item.id,index+1)],
          [t('posting.replaceFile'),Replace,mediaLocked,()=>chooseFile(item.id)],
          [t('posting.pasteReplace'),ClipboardPaste,pasteLocked,()=>void pasteImage(item.id)],
          [t('posting.removeMedia'),Trash2,mediaLocked,async()=>{const p=await controller.act('POSTS_DROP_ITEM',{id:row.id,item:item.id,revision:row.revision});if(p&&typeof p==='object')adopt(p as Draft)}],
        ] as const
        return <li key={item.id} data-attachment-id={item.id} data-included={included} className="ml-post-attachment"
          data-drop={mediaOrder.marker?.id===item.id?mediaOrder.marker.edge:undefined}>
          <div className="ml-post-attachment-header">
            {form.items.length>1?<Button type="button" size="icon-xs" variant="ghost" data-slot="post-media-grip" className="ml-post-media-grip"
              title={t('posting.mediaGrip')} aria-label={t('posting.mediaGrip')} aria-describedby={`${checkboxId}-name`}
              aria-keyshortcuts="ArrowLeft ArrowRight" aria-disabled={orderLocked}
              onFocus={event=>{if(event.currentTarget.matches(':focus-visible'))event.currentTarget.closest('[data-attachment-id]')?.scrollIntoView?.({block:'nearest',inline:'nearest'})}}
              onPointerDown={event=>mediaOrder.start(event,index)} onPointerMove={mediaOrder.track} onPointerUp={mediaOrder.release}
              onPointerCancel={mediaOrder.interrupt} onLostPointerCapture={mediaOrder.interrupt}
              onKeyDown={event=>{
                if(!['ArrowLeft','ArrowRight'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
                event.preventDefault()
                const next=index+(event.key==='ArrowLeft'?-1:1)
                if(next>=0&&next<form.items.length)void mediaOrder.commit(item.id,next,true)
              }}><GripVertical aria-hidden="true"/></Button>:null}
            <span className="text-xs text-muted-foreground tabular-nums">#{number.toLocaleString(locale)}</span>
            <Checkbox id={checkboxId} checked={included} disabled={locked} aria-label={t('posting.includeItem',{n:number})} aria-describedby={`${checkboxId}-name`}
              onCheckedChange={v=>edit({excludedItems:v===true?(form.excludedItems||[]).filter(id=>id!==item.id):[...(form.excludedItems||[]),item.id]})}/>
          </div>
          <div aria-hidden="true" className="min-w-0"><PreviewMedia item={item} small/></div>
          <label id={`${checkboxId}-name`} htmlFor={checkboxId} className={cn('block min-w-0 text-xs font-medium',!locked&&'cursor-pointer')}>
            <FileName name={item.name} compact/>
          </label>
          <div className="ml-post-attachment-meta">
            <div className="min-w-0">
              {item.state!=='ready'?<span role="status" className={item.state==='failed'?'text-danger':undefined}>{t('posting.item.'+item.state)}</span>:form.items.length>1?<Button type="button" size="xs" variant="ghost" data-slot="post-only-item" disabled={locked} title={selectionLabel}
                onClick={()=>edit({excludedItems:onlySelected?[]:form.items.filter(i=>i.id!==item.id).map(i=>i.id)})}>{selectionLabel}</Button>:null}
            </div>
            <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" size="icon-xs" variant="ghost" aria-label={t('posting.itemActions',{n:number})}><MoreHorizontal/></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" data-theme={activeTheme}>{actions.map(([label,Icon,disabled,action])=><MenuPrimitive.Item key={label} disabled={disabled}
              className="flex min-h-9 cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs outline-hidden focus:bg-accent data-disabled:opacity-50 [&_svg]:size-4" onSelect={()=>void action()}><Icon aria-hidden="true"/>{label}</MenuPrimitive.Item>)}</DropdownMenuContent>
            </DropdownMenu>
          </div>
        </li>
      })}
      {row.collecting||row.upload?<li role="status" data-slot="post-pending-tile" className="ml-post-pending"><span aria-hidden="true" className="ml-post-pending-glyph"/><span>{t('posting.preparing')}</span></li>:null}
    </ul>:null}
    {addTile}
    <p role="status" className="sr-only">{mediaOrderNotice}</p>
    {pasteError?<p role="alert" className="text-xs text-danger">{error(pasteError)}</p>:null}
  </section>:null
  const publicationReason=(result:typeof primary)=>result.error==='POST_TEXT_LIMIT'
    ? `${error(result.error)} ${result.text.length}/${result.limit}`
    : error(result.error)
  const scheduleHint=isVK?'posting.vk.scheduleHint':tg.supportsNativeSchedule?'posting.telegram.scheduleHint':'posting.scheduleHint'
  const scheduling=timing!=='now'&&row?.state==='draft'&&!form?.secondaryChannel
  const confirmingDelete=confirm===deleteKey
  const deleteLabel=t(confirmingDelete?'posting.confirmDelete':'posting.delete')
  const deleteDisabled=!row||s.busy||reconnecting||loadingStyle||pasting||row.collecting||row.state==='sending'||embedded&&(!!row.upload||!scopedDeletable)
  const chooseChannelAction=!!row&&!!form&&row.state==='draft'&&timing==='now'&&!hasChannel
  const hasPublicationError=(code:string)=>row?.state==='draft'&&hasChannel&&publicationErrors.some(result=>result.error===code)
  const draftFailure=(!editError&&actionError)||row?.error||''
  const secondaryFailure=row?.secondaryResult?.error
  const showDraftFailure=draftFailure&&!(row?.state==='uncertain'&&draftFailure==='EXPORT_UNCERTAIN')&&
    !(recoverChannel&&draftFailure==='VK_AUTH')&&!(conflict&&draftFailure==='POST_CHANGED')&&
    !(secondaryFailure&&error(secondaryFailure)===error(draftFailure))&&!hasPublicationError(draftFailure)&&
    !(draftFailure==='POST_SCHEDULE_INVALID'&&when&&invalidSchedule)
  const postActions=row&&form?<div className="ml-post-actions">
    {conflict?<p role="alert" data-slot="post-edit-conflict" className="text-sm text-danger">{error('POST_CHANGED')}</p>:null}
    {row.state==='uncertain'?<p role="alert" className="text-sm text-warning">{t(row.channel.startsWith('vk:')?'posting.error.VK_UNAVAILABLE':'posting.uncertain')}</p>:null}
    {showDraftFailure?<p role="alert" className="text-sm text-danger">{error(draftFailure)}</p>:null}
    {recoverChannel&&!retryLeg?reconnectAction:null}
    {styleError&&draftFailure!=='POST_DEFAULTS_FAILED'?<p role="alert" className="text-xs text-warning">{error('POST_DEFAULTS_FAILED')}</p>:null}
    {row.state==='draft'&&hasChannel&&invalidPublication?<div id="postPublicationErrors" role="status" className={cn('space-y-1 text-xs wrap-anywhere',needsDraftContent?'text-muted-foreground':'text-danger')}>
      {rawTextTooLong?<p>{t('posting.validation.rawTextLimit')} {form.text.length}/{rawTextLimit}</p>:null}
      {publicationErrors.map(result=><p key={result.channel}>{result.provider==='vk'?'VK':'Telegram'} · {channels.find(ch=>ch.id===result.channel)?.label||t('posting.channelUnavailable')} — {publicationReason(result)}</p>)}
    </div>:null}
    {when&&invalidSchedule?<p id="postScheduleError" className="text-xs text-danger">{error('POST_SCHEDULE_INVALID')}</p>:null}
    <div className="ml-post-action-row" data-with-date={timing==='at'||row.state==='scheduled'||undefined}>
      <div className="ml-post-draft-actions" data-confirming-delete={confirmingDelete||undefined}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" size={confirmingDelete?'sm':'icon-sm'} variant={confirmingDelete?'outline':'ghost'} data-slot="post-remove-draft" data-theme={activeTheme} data-confirm={confirmingDelete?'true':undefined} aria-label={deleteLabel} title={deleteLabel} className={cn('ml-post-remove-btn',confirmingDelete?'border-danger/45 bg-danger/15 text-danger hover:border-danger/60 hover:bg-danger/20 hover:text-danger':'text-muted-foreground hover:bg-danger/10 hover:text-danger focus-visible:text-danger')} disabled={deleteDisabled} onClick={()=>void removeDraft(row)}><Trash2 aria-hidden="true"/>{confirmingDelete?deleteLabel:null}</Button>
          </TooltipTrigger>
          {!confirmingDelete?<TooltipContent side="top" data-theme={activeTheme}>{deleteLabel}</TooltipContent>:null}
        </Tooltip>
        <span aria-hidden="true" className="ml-post-action-divider"/>
        <div className="ml-post-save-actions">
          <Button type="button" size="sm" variant="outline" disabled={locked||!edited||conflict} onClick={()=>void save()}><Save/>{t('posting.save')}</Button>
          {embedded?<Button type="button" size="sm" variant="outline" disabled={!canClose} onClick={()=>void close()}>{t('posting.saveClose')}</Button>:null}
        </div>
      </div>
      <div className="ml-post-send-actions">
        {row.state==='scheduled'?<div className="ml-post-scheduled" role="status">
          <span className="flex min-w-0 items-start gap-1.5 text-xs"><Clock aria-hidden="true" className="size-4 shrink-0"/>{t('posting.scheduledFor',{time:new Date(row.scheduledAt!).toLocaleString(locale)})}</span>
          <Button type="button" size="sm" variant="outline" disabled={s.busy} onClick={async()=>{const p=await controller.act('POSTS_UNSCHEDULE',{id:row.id,revision:row.revision});if(p&&typeof p==='object')adopt(p as Draft)}}>{t('posting.unschedule')}</Button>
        </div>:<>
          <Label htmlFor="postTiming" className="sr-only">{t('posting.timing')}</Label>
          <Select value={timing} disabled={locked||!!form.secondaryChannel} onValueChange={mode=>{setSchedule({id:row.id,channel:form.channel,mode,at:mode==='at'?when:''});if(mode!=='at'&&(!embedded||row.channel===form.channel))void controller.act('POSTS_TIMING',{id:row.id,channel:form.channel,mode})}}>
            <SelectTrigger id="postTiming" size="sm" aria-describedby={scheduling?'postScheduleHint':undefined}><SelectValue/></SelectTrigger>
            <SelectContent data-theme={activeTheme} position="popper" side="top" align="end" sideOffset={6} className="ml-post-timing-menu">{['now','queue','at'].map(v=><SelectItem key={v} value={v}>{t('posting.timing.'+v)}</SelectItem>)}</SelectContent>
          </Select>
          {timing==='at'?<Input id="postScheduleTime" data-theme={activeTheme} type="datetime-local" value={when} aria-label={t('posting.timing.at')} aria-invalid={!!when&&invalidSchedule||undefined} aria-describedby={when&&invalidSchedule?'postScheduleError':undefined} disabled={locked} onChange={e=>setSchedule({id:row.id,channel:form.channel,mode:'at',at:e.target.value})}/>:null}
        </>}
        <Button type="button" size="sm" className="ml-post-publish" data-action={chooseChannelAction?'choose-channel':'publish'} aria-describedby={row.state==='draft'&&hasChannel&&invalidPublication?'postPublicationErrors':undefined} disabled={chooseChannelAction?locked:!canPublish||invalidSchedule} onClick={()=>{if(chooseChannelAction){openChannelSelector();return}void publish()}}>{isVK?<SiteMark site="vk" className="size-4 shrink-0"/>:<TelegramMark className="size-4 shrink-0"/>}{row.state==='sending'?t('posting.state.sending'):timing==='now'?(channelLabel?t(isVK?'posting.vk.publishTo':'posting.publishTo',{name:channelLabel}):t('posting.choose')):t('posting.schedule')}</Button>
      </div>
    </div>
    {scheduling?<p id="postScheduleHint" data-slot="post-schedule-hint" className="ml-post-schedule-note text-xs leading-snug text-muted-foreground">
      {channelLabel?<strong className="block text-foreground">{isVK?'VK':'Telegram'} · {channelLabel}</strong>:null}
      {t(scheduleHint)}{timing==='queue'?<> {t('posting.queueAfterLast')}</>:null}
    </p>:null}
  </div>:null
  if(receipt){
    const scheduled=receipt.state==='scheduled'||receipt.state==='remote_scheduled'
    const destinations=[receipt.channel,receipt.secondaryResult?.channel].filter(Boolean)
    const time=receipt.scheduledAt?new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(receipt.scheduledAt):null
    const detail=receipt.state==='remote_scheduled'&&time
      ?t(receipt.channel.startsWith('vk:')?'posting.vk.remoteScheduled':'posting.telegram.remoteScheduled',{time})
      :receipt.state==='scheduled'&&time?t('posting.scheduledFor',{time}):null
    return <section className="ml-post-modal ml-post-receipt" data-theme={activeTheme} data-slot="post-receipt">
      <div className="ml-post-receipt-body">
        <span className="ml-post-receipt-icon" aria-hidden="true">{scheduled?<Clock/>:<Check/>}</span>
        <Dialog.Title className="text-lg font-semibold" aria-live="polite">{t(scheduled?'posting.state.scheduled':'posting.state.published')}</Dialog.Title>
        <ul className="flex flex-wrap justify-center gap-2" aria-label={t('cloud.telegram.channel')}>
          {destinations.map(id=>{
            const channel=channels.find(ch=>ch.id===id)
            return <li key={id} className="flex min-w-0 items-center gap-2 rounded-lg bg-accent/30 px-2.5 py-1.5 text-sm wrap-anywhere">
              {id?.startsWith('vk:')?<SiteMark site="vk" className="size-4 shrink-0"/>:<TelegramMark className="size-4 shrink-0"/>}
              {channel?.label||(id?.startsWith('vk:')?'VK':'Telegram')}
            </li>
          })}
        </ul>
        {detail?<p data-slot="post-receipt-detail" className="text-sm leading-relaxed text-muted-foreground">{detail}</p>:null}
        {receipt.state==='scheduled'?<p className="text-xs leading-relaxed text-muted-foreground">{t('posting.scheduleHint')}</p>:null}
        {receipt.vkPostUrl?<Button asChild variant="outline" size="sm"><a href={receipt.vkPostUrl} target="_blank" rel="noopener noreferrer">{t('posting.publications.open')}<ExternalLink aria-hidden="true"/></a></Button>:null}
        {receiptPreference==='error'?<p role="alert" className="text-xs text-danger">{t('settings.saveFailed')}</p>:null}
      </div>
      <div className="ml-post-receipt-footer">
        <Button type="button" size="sm" variant="ghost" data-slot="post-hide-receipt" disabled={receiptPreference==='saving'} onClick={()=>void hideReceipt()}>{t('posting.hideReceipt')}</Button>
        <Button type="button" ref={returnToSource} size="sm" onClick={()=>void close()}>{t('posting.returnToSource')}</Button>
      </div>
    </section>
  }
  return <section className={embedded?'ml-post-modal':'ml-publisher'} data-theme={activeTheme} data-slot="posting-panel">
    <div className="ml-post-heading">{embedded?<div className="flex min-w-0 items-center gap-3"><span className="ml-post-brand"><Send/></span><div className="min-w-0"><Dialog.Title className="text-base font-semibold">{t('posting.prepare')}</Dialog.Title><Dialog.Description className="text-xs text-muted-foreground">{t('posting.private')}</Dialog.Description>{form?.source?<a data-slot="posting-source" href={form.source} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-64 truncate text-xs text-ring">{new URL(form.source).hostname}{form.author?' · '+form.author:''}</a>:null}</div></div>:<SectionHeader icon={<Send/>} title={t('posting.title')} description={t('posting.intro')}/> }{view==='drafts'?<div className="flex flex-wrap items-center gap-1">{controls}</div>:null}</div>
    {!embedded?<Segmented role="group" aria-label={t('posting.title')} data-slot="posting-views" className="ml-sub flex w-fit max-w-full flex-wrap rounded-full p-1">
      <Button type="button" size="sm" variant="ghost" aria-pressed={view==='drafts'} onClick={()=>setView('drafts')}>{t('posting.publications.drafts')}</Button>
      <Button type="button" size="sm" variant="ghost" aria-pressed={view==='publications'} onClick={()=>setView('publications')}>{t('posting.publications')}</Button>
    </Segmented>:null}
    {view==='publications'?active?<PublicationGallery channels={readyChannels} preferred={form?.channel} telegramSession={tg.supportsNativeSchedule===true} connectionKey={`${tg.connectedAt}:${vk.connectionId}`} vkPins={vk.pins} controller={controller} onManage={onManage}/>:null:<>
    {s.status==='loading'?<p role="status" className="px-4 text-sm text-muted-foreground">{t('cloud.loading')}</p>:null}
    {s.status==='ready'&&tg?.state!=='connected'&&vk?.state!=='connected'&&!reconnecting?<div role="status" className="ml-sub flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-sm"><span>{t('posting.vk.connectEither')}</span><Button type="button" variant="outline" size="sm" onClick={onManage}>{t('cloud.manage')}</Button></div>:null}
    {deleteConflict&&row&&deleteConflict.id===row.id?<p role="status" data-slot="post-delete-conflict" className="ml-sub px-4 py-2 text-sm">{t('posting.deleteConflict',{from:deleteConflict.from,to:row.revision})}</p>:null}
    {s.status==='error'&&!s.error?<div data-slot="post-load-error" className="ml-sub flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2 text-sm"><p role="status" className="text-warning">{t('posting.loadFailed')}</p><Button type="button" size="sm" variant="outline" disabled={s.busy} onClick={()=>void controller.load()}>{t('cloud.retry')}</Button></div>:null}
    {s.error&&isPageError&&!(s.error==='POST_CHANGED'&&(conflict||deleteConflict?.id===row?.id))?<p role="alert" className="px-4 text-sm text-danger">{error(s.error)}</p>:null}
    <Dialog.Root open={!!link} onOpenChange={open=>{if(!open)setLink(null)}}><Dialog.Portal><Dialog.Overlay className="ml-post-link-overlay" data-theme={activeTheme}/><Dialog.Content className="ml-post-link-dialog ml-floating-surface border" data-theme={activeTheme} onCloseAutoFocus={e=>{e.preventDefault();linkOrigin.current?.focus()}} onEscapeKeyDown={e=>e.stopPropagation()}><Dialog.Title className="text-base font-semibold">{t('posting.insertLink')}</Dialog.Title><Dialog.Description className="text-xs text-muted-foreground">{t('posting.linkHelp')}</Dialog.Description><Label htmlFor="postLinkText">{t('posting.linkText')}</Label><Input id="postLinkText" value={link?.text || ''} maxLength={rawTextLimit} onChange={e=>setLink(p=>p?{...p,text:e.target.value}:p)}/><Label htmlFor="postLinkUrl">{t('posting.linkUrl')}</Label><Input id="postLinkUrl" type="url" value={link?.url || ''} maxLength={2048} placeholder="https://" onChange={e=>setLink(p=>p?{...p,url:e.target.value}:p)}/>{linkError?<p role="alert" className="text-xs text-danger">{error(linkError)}</p>:null}<div className="flex justify-end gap-2"><Dialog.Close asChild><Button type="button" size="sm" variant="ghost">{t('posting.cancelLink')}</Button></Dialog.Close><Button type="button" size="sm" disabled={locked||!link?.text||!P.linkUrl(link?.url)} onClick={insertLink}>{t('posting.insertLink')}</Button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
    <input ref={input} hidden type="file" accept={isVK?undefined:'image/png,image/jpeg,image/gif,image/webp,video/mp4'} onChange={e=>{const f=e.target.files?.[0],replace=fileTarget,fresh=newFile.current;e.target.value="";setFileTarget("");newFile.current=false;if(f)void(async()=>{if(fresh){const p=await create();if(p){const result=await controller.upload(p.id,p.revision,f,getEnv().navigator.storage);if(result)adopt(result as Draft)}}else await upload(f,replace)})()}}/>
    <div className={embedded?'ml-post-body':'ml-publisher-workspace'}>
    {embedded?<div className="mb-3"><PostPresets {...presetProps}/></div>:null}
    {!embedded&&s.drafts.length?<aside className="ml-post-rail"><div className="ml-surface p-3"><PostPresets {...presetProps}/></div><div className="ml-surface ml-post-drafts" aria-label={t('posting.drafts')}><div className="flex justify-between gap-2 p-3 text-xs font-semibold text-muted-foreground"><span>{t('posting.drafts')}</span><span data-slot="post-working-count" className="tabular-nums">{workingCount}/{P.LIMIT}</span></div>
      {s.drafts.some(publishedCompletely)?<div className="px-3 pb-3"><Button type="button" size="sm" variant="outline" data-slot="post-clear-published" className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal py-1.5 text-left leading-snug" disabled={s.busy||edited||pasting} onClick={async()=>{if(!clearConfirm){setClearConfirm(true);return;}for(const p of s.drafts.filter(publishedCompletely))if(!await controller.act('POSTS_REMOVE',{id:p.id,revision:p.revision,publishedOnly:true}))break;setClearConfirm(false)}}><Trash2 aria-hidden="true" className="size-3.5"/>{t(clearConfirm?'posting.clearConfirm':'posting.clearPublished')}</Button></div>:null}
      {([
        [false,draftGroups],
        [true,finishedGroups],
      ] as const).map(([finished,groups])=>{
        const rows=[...groups].map(([channel,drafts])=>{
        const target=channels.find((ch:any)=>ch.id===channel)
        const label=target?.label||(channel?t('posting.channelUnavailable')+' · '+channel:t('posting.choose'))
        const createLabel=t('posting.new')+' · '+label
        const canCreate=!finished&&!drafts.some(draft=>draft.state==='draft')&&readyChannels.some((ch:any)=>ch.id===channel)
        return <div key={channel} role="group" aria-label={label} data-slot="post-draft-group">
          <div className="flex min-w-0 items-center justify-between gap-2 border-t border-(--sub-edge) px-3 py-2 text-xs font-medium">
            {target?<ChannelIdentity channel={target}/>:<span className="min-w-0 truncate" title={label}>{label}</span>}
            {canCreate?<Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0" aria-label={createLabel} title={createLabel} data-slot="post-new-for-channel" disabled={s.busy||edited||pasting} onClick={()=>void create({channel})}><Plus/></Button>:null}
          </div>
          {drafts.map(p=>{
            const item=p.items.find(i=>i.state==='ready')
            const secondaryLabel=p.secondaryChannel&&(channels.find(ch=>ch.id===p.secondaryChannel)?.label||p.secondaryChannel)
            return <button key={p.id} type="button" className={'ml-post-draft '+(selected===p.id?'ml-selected':'')} aria-pressed={selected===p.id} disabled={pasting||s.busy||reconnecting||edited&&p.id!==selected} onClick={()=>{if(p.id===selected)return;setSelected(p.id);setForm(null);setConfirm('')}}>
              {active&&item?<PreviewMedia item={item} small/>:<span className="ml-post-thumbnail"><File className="size-5"/></span>}
              <span className="min-w-0">
                <strong className="block truncate">{p.text.slice(0,45)||t('posting.untitled')}</strong>
                {p.author?<span className="block truncate text-ring">{p.author}</span>:null}
                <span className="text-muted-foreground">{t(p.state==='remote_scheduled'&&!p.channel.startsWith('vk:')?'posting.telegram.remoteScheduledStatus':'posting.state.'+p.state)}{p.scheduledAt?' · '+new Date(p.scheduledAt).toLocaleString(locale):''} · {plural('count.file',p.items.length)}</span>
                <span data-slot="draft-channel" className="sr-only">{t('cloud.telegram.channel')} {label}{target?.username?' @'+target.username:''}</span>
                {secondaryLabel?<span className="block truncate text-xs text-muted-foreground" title={secondaryLabel}>+ {secondaryLabel}</span>:null}
              </span>
            </button>
          })}
        </div>
        })
        if(!finished)return <Fragment key="working">{rows}</Fragment>
        return rows.length?<details key="finished" data-slot="post-finished" className="border-t border-(--sub-edge)"><DisclosureSummary icon={<Check/>}>{t('posting.finishedLocal')}</DisclosureSummary><div data-slot="details-grid-body"><div>{rows}</div></div></details>:null
      })}
    </div></aside>:null}
    {!embedded&&s.status==='ready'&&!s.drafts.length?<div className="ml-surface ml-post-start col-span-full" data-slot="post-start"><div className="ml-post-start-heading"><span className="ml-post-brand" aria-hidden="true"><Send/></span><div className="min-w-0"><h3 className="text-lg font-semibold">{t('posting.startTitle')}</h3><p className="mt-1 text-sm leading-5 text-muted-foreground">{t('posting.empty')}</p></div></div><div className="flex flex-wrap gap-2" data-slot="post-start-actions"><Button type="button" className="h-auto min-h-9 max-w-full whitespace-normal" disabled={s.busy} onClick={()=>void create({textOnly:true})}><Plus/>{t('posting.startText')}</Button><Button type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal" disabled={s.busy} onClick={()=>{newFile.current=true;input.current?.click()}}><ImagePlus/>{t('posting.startFile')}</Button></div><ol className="grid gap-2 text-xs leading-relaxed text-muted-foreground">{['capture','edit','publish'].map((step,index)=><li key={step} className="flex items-start gap-2"><span aria-hidden="true" className="ml-post-step-number">{index+1}</span><span>{t('posting.step.'+step)}</span></li>)}</ol><PostPresets {...presetProps}/><ChannelDefaults controller={controller} channels={channels} vkPins={vk.pins}/></div>:null}
    {form&&row?<div className="ml-post-composition" onPaste={e=>{const file=Array.from(e.clipboardData.files).find(f=>['image/png','image/jpeg','image/gif','image/webp'].includes(f.type));if(file){e.preventDefault();void dropFiles([file])}}}><div className={cn("ml-post-editor before:hidden", embedded ? "ml-recess" : "ml-surface")}>
      {attachHint&&!form.items.length?<div data-slot="post-attach-hint" className="ml-sub flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs text-warning"><p role="status">{t(attachHint==='unverified'?'posting.error.POST_ORIGINAL_UNVERIFIED':'posting.attachOriginal')}</p><Button type="button" size="sm" variant="outline" disabled={locked||!!row.upload} onClick={()=>chooseFile()}>{t('viewer.choose')}</Button></div>:null}<div className="ml-post-target"><div><div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2 gap-y-1"><Label htmlFor="postChannel">{t('cloud.telegram.channel')}</Label>{!showSecondary?<Button type="button" size="xs" variant="ghost" data-slot="post-secondary-add" ref={button=>{if(button&&restoreSecondaryFocus.current){restoreSecondaryFocus.current=false;button.focus()}}} className="h-auto min-h-6 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground" disabled={locked} onClick={()=>{setSecondaryExpanded(true);setSecondaryPickerOpen(true)}}><Plus aria-hidden="true" className="size-3"/>{t('posting.secondaryChannel')}</Button>:null}</div><ChannelPicker id="postChannel" theme={activeTheme} className="mt-1.5 w-full" open={channelPickerOpen} onOpenChange={setChannelPickerOpen} channels={channels} vkPins={vk.pins} onVKPin={controller.pinVK} value={form.channel} onSelect={v=>void changeChannel(v)} disabled={locked} token={token} onManage={onManage} manageLabel={t('posting.vk.connect')+' / Telegram'}/></div><div><div className="flex min-h-6 items-center"><Label>{t('cloud.telegram.delivery')}</Label></div><div className="mt-1.5"><Delivery value={form.publishMode==='text'?'text':form.delivery} disabled={locked} onChange={v=>edit(v==='text'?{publishMode:'text'}:{publishMode:'media',delivery:v})}/></div></div></div>
      {showSecondary?<div className="space-y-1.5" data-slot="post-secondary">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="postSecondary">{t('posting.secondaryChannel')}</Label>
          {!form.secondaryChannel?<Button type="button" size="icon-xs" variant="ghost" data-slot="post-secondary-dismiss" aria-label={t('posting.secondaryNone')} title={t('posting.secondaryNone')} disabled={locked} onClick={()=>{restoreSecondaryFocus.current=true;setSecondaryPickerOpen(false);setSecondaryExpanded(false)}}><X aria-hidden="true"/></Button>:null}
        </div>
        <ChannelPicker id="postSecondary" theme={activeTheme} className="w-full" open={secondaryPickerOpen} onOpenChange={setSecondaryPickerOpen} value={form.secondaryChannel} disabled={locked} channels={readyChannels.filter(ch=>ch.id!==form.channel)} vkPins={vk.pins} onVKPin={controller.pinVK} token={token} clearLabel={t('posting.secondaryNone')} placeholder={form.secondaryChannel?`${t('posting.channelUnavailable')} · ${form.secondaryChannel}`:t('posting.secondaryNone')} onSelect={v=>{edit({secondaryChannel:v});if(v)setSchedule(null);else setSecondaryExpanded(true)}}/>
        {form.secondaryChannel?<p className="text-xs text-muted-foreground">{t('posting.secondaryNow')}</p>:null}
      </div>:null}
      {prior?.key===priorKey&&prior.at?<p data-slot="post-prior-publication" role="status" className="ml-post-prior flex items-start gap-2 text-xs text-muted-foreground"><Clock aria-hidden="true" className="size-3.5 shrink-0 text-warning"/><span className="min-w-0 wrap-anywhere">{t('posting.priorPublication',{channel:selectedChannel?.username?'@'+selectedChannel.username:channelLabel,date:new Date(prior.at).toLocaleDateString(locale)})}</span></p>:null}
      {!embedded?<PostPresets {...presetProps} quick/>:null}
      <div className="grid min-w-0 gap-1">
      <div className="ml-post-text-field"><div data-slot="post-text-toolbar" className="ml-post-text-toolbar"><Label htmlFor="postText" className="text-xs">{t('posting.text')}</Label><Button type="button" size="xs" variant="ghost" className="h-auto min-h-6 px-0.5 whitespace-normal text-start" disabled={locked} onMouseDown={e=>e.preventDefault()} onClick={e=>openLink(e.currentTarget)}><Link2/>{t('posting.insertLink')}</Button><Button type="button" size="xs" variant="ghost" className="h-auto min-h-6 px-0.5 whitespace-normal text-start" disabled={locked||!/#([\p{L}\p{N}_]+)/u.test(form.text)} onClick={()=>{const moved=(globalThis as any).MediaLatchPosts.extractTags(form.text,form.textFormat==='links');edit({tags:[...new Set([...(form.tags.match(/#[\p{L}\p{N}_]+/gu)||[]),...moved.tags])].join(' | '),text:moved.text})}}><Hash/>{t('posting.extractTags')}</Button><div className="ms-auto flex items-center gap-1"><Button type="button" size="xs" variant="ghost" hidden={!form.text} className="h-auto min-h-6 px-0.5 text-xs whitespace-normal text-muted-foreground hover:text-foreground" data-slot="post-clear-text" disabled={locked||!form.text} onClick={()=>{edit({text:'',textFormat:'plain'});textInput.current?.focus()}}>{t('posting.clearText')}</Button><span data-slot="post-caption-budget" className={cn("text-xs tabular-nums",(primary.text.length>primary.limit||primary.error==="POST_FORMAT_LIMIT")?"text-danger":"text-muted-foreground")}>{primary.text.length}/{primary.limit}</span></div></div><Textarea className="rounded-none border-0" ref={textInput} id="postText" value={form.text} maxLength={rawTextLimit} rows={4} disabled={locked} onChange={e=>edit({text:e.target.value})}/></div>
      </div>
      <div className="space-y-2.5" data-slot="post-text-settings">
      <Collapsible open={optionsOpen} onOpenChange={setOptionsOpen} data-slot="post-options">
        <CollapsibleTrigger asChild>
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal text-start" data-slot="post-options-trigger">
            <SlidersHorizontal aria-hidden="true"/>
            {t('posting.options')}
            <ChevronDown aria-hidden="true" data-slot="post-disclosure-chevron" className="size-3.5 text-muted-foreground"/>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent forceMount hidden={!optionsOpen}>
          <div className="ml-sub mt-2 rounded-xl px-3 py-1" data-slot="post-options-list">
            <label className="ml-post-option">
              <span>{t('posting.copySourceText')}</span>
              <Switch id="postCopySourceText" data-slot="post-copy-source-text" checked={form.copySourceText??s.copySourceText} disabled={locked||s.status!=='ready'} onCheckedChange={async enabled=>{if(await controller.act('POSTS_SOURCE_TEXT',{id:row.id,enabled}))edit(P.sourceTextEdit(form,enabled))}}/>
            </label>
            {hasVkDestination?<div data-slot="vk-options">
              {isVK?<>
              <label className="ml-post-option">
                <span>{t('posting.vk.nativeSource')}</span>
                <Switch checked={form.vkNativeSource} disabled={locked||!sourceLink||!form.includeSource} onCheckedChange={enabled=>edit({vkNativeSource:enabled})}/>
              </label>
              <label className="ml-post-option">
                <span>{t('posting.vk.signed')}</span>
                <Switch checked={form.vkSigned} disabled={locked||!form.channel.startsWith('vk:-')} onCheckedChange={enabled=>edit({vkSigned:enabled})}/>
              </label>
              </>:null}
              <label className="ml-post-option">
                <span>{t('posting.vk.closeComments')}</span>
                <Switch checked={form.vkCloseComments} disabled={locked} onCheckedChange={enabled=>edit({vkCloseComments:enabled})}/>
              </label>
            </div>:null}
            {canPlaceCaption?<label className="ml-post-option">
              <span>{t('posting.telegram.captionAbove')}</span>
              <Switch checked={form.telegramCaptionAbove} disabled={locked} onCheckedChange={enabled=>edit({telegramCaptionAbove:enabled})}/>
            </label>:null}
            {(['silent','optimizePhotos'] as const).filter(key=>(!isVK&&!textOnly)||key==='silent').map(key=><label key={key} className="ml-post-option">
              <span>{t('posting.'+key)}</span>
              <Switch checked={form[key]} disabled={locked} onCheckedChange={enabled=>edit({[key]:enabled})}/>
            </label>)}
          </div>
        </CollapsibleContent>
      </Collapsible>
      <div data-slot="post-metadata">
      <div className="ml-post-meta-actions">
        {metadataSections.map(([key,Mark,label])=>{
          const hint=key==='credits'?creditsFilled+'/4':key==='button'?form.buttonText:signatureMarkup?.text
          const id=`post-meta-${key}`
          return <Button key={key} id={`${id}-trigger`} type="button" size="sm" variant="outline" className="ml-post-meta-trigger" data-slot={`${id}-trigger`} aria-expanded={metadata===key} aria-controls={id} onClick={()=>setMetadata(v=>v===key?'':key)}>
            <Mark aria-hidden="true"/>
            <span className="min-w-0 flex-1">
              <span className="ml-post-meta-title block">{t(isVK&&key==='button'?'posting.vk.externalLink':label)}</span>
              {hint?<span title={hint} data-slot={key==='credits'?'post-credits-count':undefined} className="block truncate text-[11px] font-normal tabular-nums text-ring">{hint}</span>:null}
            </span>
            <ChevronDown aria-hidden="true" data-slot="post-disclosure-chevron" className="size-3.5 shrink-0 text-muted-foreground"/>
          </Button>
        })}
      </div>
      <PostDisclosure section="credits" open={metadata==='credits'}>
      <div className="ml-sub mt-2 space-y-3 rounded-xl p-3" data-slot="post-credits">
        <div className="ml-post-options">{form.source?<a href={form.source} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-xs text-ring underline">{new URL(form.source).hostname}</a>:null}<label className="ml-post-checkbox"><Checkbox checked={form.includeSource} disabled={locked} onCheckedChange={v=>edit({includeSource:v===true})}/>{t('posting.source')}</label></div>
        <div className="ml-post-fields">{(['author','tags'] as const).map(key=><div key={key}><Label htmlFor={'post-'+key}>{t('posting.'+key)}</Label><Input id={'post-'+key} value={form[key]} placeholder={t('posting.placeholder.'+key)} maxLength={key==='tags'?1000:128} disabled={locked} onChange={e=>edit({[key]:e.target.value})}/></div>)}</div>
        {!isVK?<div><Label htmlFor="postSourceTemplate">{t('posting.sourceTemplate')}</Label><Textarea id="postSourceTemplate" maxLength={1000} rows={2} disabled={locked} value={form.sourceTemplate} aria-describedby="postSourceTemplateHint" onChange={e=>edit({sourceTemplate:e.target.value})}/><p id="postSourceTemplateHint" className="mt-1 text-xs text-muted-foreground">{t('posting.sourceTemplateHint')}</p></div>:null}
        <div className="ml-post-fields"><div><Label htmlFor="authorLinkTarget">{t('posting.authorLinkTarget')}</Label><Select value={form.authorLinkTarget} disabled={locked||!form.includeSource||!form.source} onValueChange={v=>edit({authorLinkTarget:v})}><SelectTrigger id="authorLinkTarget" className="w-full"><SelectValue/></SelectTrigger><SelectContent data-theme={activeTheme}>{['post','profile','share'].map(v=><SelectItem key={v} value={v}>{t('posting.linkTarget.'+v)}</SelectItem>)}</SelectContent></Select></div><div><Label htmlFor="authorLinkText">{t('posting.authorLinkText')}</Label><Input id="authorLinkText" value={form.authorLinkText} maxLength={160} disabled={locked} placeholder={t('posting.linkPreset.author')} onChange={e=>edit({authorLinkText:e.target.value,creditMode:e.target.value||form.author?'linked_author':'raw_url'})}/></div></div>
        <div className="flex flex-wrap gap-1">{['author','stars','source'].map(v=><Button key={v} type="button" size="xs" variant="outline" aria-pressed={v==='source'?!linkedCredit:linkedCredit&&form.authorLinkText===t('posting.linkPreset.'+v)} className="aria-pressed:border-(--select-edge) aria-pressed:bg-selected aria-pressed:text-foreground" disabled={locked||v!=='author'&&(!form.includeSource||!form.source)} onClick={()=>edit({authorLinkText:v==='source'?'':t('posting.linkPreset.'+v),creditMode:v==='source'?'raw_url':'linked_author'})}>{t('posting.linkPreset.'+v)}</Button>)}</div>
        <div className="ml-post-fields" data-slot="post-extra-credits">{(['fandom','translator'] as const).map(key=><div key={key}><Label htmlFor={'post-'+key}>{t('posting.'+key)}</Label><Input id={'post-'+key} value={form[key]} placeholder={t('posting.placeholder.'+key)} maxLength={160} disabled={locked} onChange={e=>edit({[key]:e.target.value})}/></div>)}</div>
      </div>
      </PostDisclosure>
      <PostDisclosure section="signature" open={metadata==='signature'}>
        <div className="ml-sub mt-2 space-y-2 rounded-xl p-3">{signature}{isVK?<p className="text-xs text-muted-foreground">{t('posting.vk.signatureHint')}</p>:null}</div>
      </PostDisclosure>
      <PostDisclosure section="button" open={metadata==='button'}>
      <div className="ml-sub mt-2 grid min-w-0 gap-2.5 rounded-xl p-3" data-slot="post-button">
        {isVK?<p className="text-xs text-muted-foreground">{t('posting.vk.linkHint')}</p>:null}
        {buttonAccount?<div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-accent p-2 text-xs">
          <p id="post-button-account-hint" role="status" className="min-w-0 flex-1 basis-52 leading-relaxed">{t('posting.buttonNeedsBot')}</p>
          <Button type="button" size="xs" variant="ghost" className="ms-auto h-auto min-h-6 max-w-full whitespace-normal" onClick={onManage}>{t('posting.connectBot')}</Button>
        </div>:null}
        <div className="ml-post-url-fields">
          <div className="ml-post-url-field">
            <Label htmlFor="postButtonText">{t('posting.buttonText')}</Label>
            <Input id="postButtonText" maxLength={64} value={form.buttonText} disabled={locked||buttonAccount} aria-describedby={buttonAccount?'post-button-account-hint':undefined} onChange={e=>edit({buttonText:e.target.value})}/>
          </div>
          <div className="ml-post-url-field">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-1 gap-y-0.5">
              <Label htmlFor="postButtonUrl">{t('posting.linkUrl')}</Label>
              <Button type="button" size="xs" variant="ghost" className="h-auto min-h-6 max-w-full whitespace-normal" data-slot="post-use-source" disabled={locked||buttonBlocked||!sourceLink} aria-describedby={buttonAccount?'post-button-account-hint':buttonAlbum?(hasPublicationError('POST_BUTTON_ALBUM')?'postPublicationErrors':'post-button-album-hint'):undefined} title={buttonAlbum?undefined:sourceLink||t('posting.noSourceLink')} onClick={()=>edit({buttonUrl:sourceLink})}><Link2/>{t('posting.useSourceLink')}</Button>
            </div>
            <Input id="postButtonUrl" type="url" maxLength={2048} value={form.buttonUrl} disabled={locked||buttonAccount} aria-describedby={buttonAccount?'post-button-account-hint':undefined} placeholder="https://" onChange={e=>edit({buttonUrl:e.target.value})}/>
          </div>
        </div>
        {buttonAlbum&&!hasPublicationError('POST_BUTTON_ALBUM')?<p id="post-button-album-hint" className="text-xs text-warning">{t('posting.error.POST_BUTTON_ALBUM')}</p>:null}
        {buttonBlocked&&(form.buttonText||form.buttonUrl)?<Button type="button" size="sm" variant="ghost" className="justify-self-start" data-slot="post-clear-button" disabled={locked} onClick={()=>edit({buttonText:'',buttonUrl:''})}><X/>{t('posting.clearButton')}</Button>:null}
      </div>
      </PostDisclosure>
      {!embedded&&!isVK?<PostDisclosure open={metadata==='credits'||metadata==='signature'}>
        <div className="mt-1 p-1"><PostPresets {...presetProps} channelDefault/></div>
      </PostDisclosure>:null}
      </div>
      {!isVK&&!textOnly&&form.delivery==='media'&&selectedItems.some(i=>i.size>10000000&&['image/png','image/jpeg','image/webp'].includes(i.mime))?<p className="text-xs text-muted-foreground" data-slot="post-optimize-hint">{t('posting.optimizeHint')}</p>:null}
      <section hidden={isVK} className={form.publishMode==='text'?"ml-sub space-y-3 rounded-xl p-3":"flex flex-wrap items-baseline gap-x-2 gap-y-0.5"} data-slot="post-embed-settings"><h3 className="text-xs font-semibold">{t('posting.embedTarget')}</h3><div hidden={form.publishMode!=='text'} className="space-y-3"><Segmented role="group" aria-label={t('posting.embedTarget')} className="flex flex-wrap gap-1 rounded-lg p-1">{['none','author','signature','source','custom'].map(v=><Button type="button" key={v} size="xs" variant="ghost" data-embed={v} aria-pressed={embedKind===v} disabled={embedLocked||v==='author'&&!P.linkUrl(form.authorProfile)||v==='signature'&&!signatureLinks.length||v==='source'&&!P.source(form.source)} onClick={()=>edit({embedTarget:v,hideLinkPreview:v==='none',...(v==='none'?{}:{publishMode:'text'})})}>{t('posting.embedTarget.'+v)}</Button>)}</Segmented>
      {embedKind==='custom'?<div className="space-y-1.5"><Label htmlFor="postEmbedUrl">{t('posting.embedUrl')}</Label><Input id="postEmbedUrl" type="url" value={form.embedUrl||''} maxLength={2048} disabled={embedLocked} placeholder="https://" aria-invalid={!!form.embedUrl&&!P.linkUrl(form.embedUrl)} onChange={e=>edit({embedUrl:e.target.value})}/></div>:null}
      {embedKind==='signature'&&signatureLinks.length>0&&(signatureLinks.length>1||!signatureLinks.some((p:any)=>p.key===embedTarget)&&embedTarget!=='signature')?<div className="space-y-1.5"><Label htmlFor="postEmbedTarget">{t('posting.embedTarget.signature')}</Label><Select value={embedTarget==='signature'?signatureLinks[0].key:embedTarget} disabled={embedLocked} onValueChange={v=>edit({embedTarget:v})}><SelectTrigger id="postEmbedTarget" className="w-full"><SelectValue/></SelectTrigger><SelectContent data-theme={activeTheme}>{signatureLinks.map((p:any)=><SelectItem key={p.key} value={p.key}>{p.text}</SelectItem>)}</SelectContent></Select></div>:null}
      {embedKind!=='none'?<><div className="flex flex-wrap gap-2"><Segmented role="group" aria-label={t('posting.embedSize')} className="flex flex-wrap gap-1 rounded-lg p-1">{[true,false].map(v=><Button type="button" key={String(v)} size="xs" variant="ghost" disabled={embedLocked} aria-pressed={form.embedSmall===v} onClick={()=>edit({embedSmall:v})}>{t(v?'posting.embedSmall':'posting.embedLarge')}</Button>)}</Segmented><Segmented role="group" aria-label={t('posting.embedPosition')} className="flex flex-wrap gap-1 rounded-lg p-1">{[false,true].map(v=><Button type="button" key={String(v)} size="xs" variant="ghost" disabled={embedLocked} aria-pressed={form.embedAbove===v} onClick={()=>edit({embedAbove:v})}>{t(v?'posting.embedAbove':'posting.embedBelow')}</Button>)}</Segmented></div>{embedMissing&&!hasPublicationError('POST_EMBED_INVALID')?<p role="status" className="text-xs text-warning">{t('posting.error.POST_EMBED_INVALID')}</p>:null}</>:null}</div>
      <p className="text-xs leading-5 text-muted-foreground">{t(form.publishMode==='text'&&form.items.length?'posting.embedStaged':'posting.embedTextOnly')}</p></section>
      </div>
      {embedded?media:null}
      {form.optimizedPhotos?.length?<p className="text-xs text-muted-foreground" role="status">{t('posting.optimized')}</p>:null}
      {telegramScheduleUncertain?<p role="status" className="text-xs text-warning">{t('posting.telegram.scheduleUncertain')}</p>:null}
      {row.state==='uncertain'&&!telegramScheduleUncertain?<div data-slot="post-mark-published" className="ml-sub flex flex-wrap items-center gap-2 rounded-lg p-2 text-xs">
        {publishConfirm===deleteKey?<p role="status" className="text-warning">{t('posting.confirmPublished',{channel:channelLabel||row.channel})}</p>:null}
        <Button type="button" size="sm" variant="outline" disabled={s.busy} onClick={async()=>{
          if(publishConfirm!==deleteKey){setPublishConfirm(deleteKey);return}
          setPublishConfirm('');await controller.act('POSTS_MARK_PUBLISHED',{id:row.id,revision:row.revision})
        }}>{t(publishConfirm===deleteKey?'posting.confirmPublishedAction':'posting.markPublished')}</Button>
        {publishConfirm===deleteKey?<Button type="button" size="sm" variant="ghost" disabled={s.busy} onClick={()=>setPublishConfirm('')}>{t('data.cancel')}</Button>:null}
      </div>:null}
      {row.state==='remote_scheduled'?<p role="status" data-slot="post-remote-scheduled" className="text-sm leading-relaxed text-success">{t(isVK?'posting.vk.remoteScheduled':'posting.telegram.remoteScheduled',{time:new Date(row.scheduledAt!).toLocaleString(locale)})}</p>:null}
      {row.state==='published'?<p role="status" className="flex items-center gap-2 text-sm text-success"><Check className="size-4"/>{row.secondaryResult?(channelLabel||row.channel)+' · ':''}{t(row.manualPublication?'posting.manuallyPublished':'posting.state.published')}</p>:null}
      {row.secondaryResult?<div data-slot="post-secondary-result" className="ml-sub space-y-2 rounded-lg p-2 text-xs">
        <p role="status">{channels.find((ch:any)=>ch.id===row.secondaryResult?.channel)?.label||row.secondaryResult.channel} · {t('posting.secondaryState.'+row.secondaryResult.state)}{row.secondaryResult.manualPublication?' · '+t('posting.manuallyPublished'):''}</p>
        {retryLeg?reconnectAction:secondaryFailure&&!(row.secondaryResult.state==='uncertain'&&secondaryFailure==='EXPORT_UNCERTAIN')?<p role="alert" className="text-danger">{error(secondaryFailure)}</p>:null}
        {row.secondaryResult.postUrl?<a className="text-ring underline" href={row.secondaryResult.postUrl} target="_blank" rel="noopener noreferrer">{t('posting.vk.openPost')}</a>:null}
        {row.state==='published'&&['pending','failed'].includes(row.secondaryResult.state)?<>
          {secondary?.error?<p className="text-danger" role="status">{publicationReason(secondary)}</p>:null}
          {!retryLeg?<Button type="button" size="sm" variant="outline" disabled={s.busy||row.vkEditText!=null||!!secondary?.error} onClick={()=>void controller.act('POSTS_PUBLISH',{id:row.id,revision:row.revision})}>{t('posting.retrySecondary')}</Button>:null}
        </>:null}
        {row.state==='published'&&row.secondaryResult.state==='uncertain'?<>
          <p className="text-warning">{t(row.secondaryResult.channel.startsWith('vk:')?'posting.error.VK_UNAVAILABLE':'posting.uncertain')}</p>
          {embedded?<Button type="button" size="sm" variant="outline" onClick={onManage}>{t('posting.title')}</Button>:<>
            {publishConfirm===deleteKey+':secondary'?<p role="status" className="text-warning">{t('posting.confirmPublished',{channel:channels.find((ch:any)=>ch.id===row.secondaryResult?.channel)?.label||row.secondaryResult.channel})}</p>:null}
            <Button type="button" size="sm" variant="outline" disabled={s.busy} onClick={async()=>{if(publishConfirm!==deleteKey+':secondary'){setPublishConfirm(deleteKey+':secondary');return}setPublishConfirm('');await controller.act('POSTS_MARK_PUBLISHED',{id:row.id,revision:row.revision,leg:'secondary'})}}>{t(publishConfirm===deleteKey+':secondary'?'posting.confirmPublishedAction':'posting.markPublished')}</Button>
            {publishConfirm===deleteKey+':secondary'?<Button type="button" size="sm" variant="ghost" onClick={()=>setPublishConfirm('')}>{t('data.cancel')}</Button>:null}
          </>}
        </>:null}
      </div>:null}
      {!embedded&&row.vkPostUrl?<PublishedVKActions key={row.id} row={row} canEdit={connectionReady&&!!selectedChannel&&publishedCompletely(row)} busy={s.busy} error={editError?error(editError):''} onSave={async(revision,text)=>!!await controller.act('POSTS_VK_EDIT',{id:row.id,revision,text})}/>:null}
      {!embedded?postActions:null}
      {edited?<div className="flex flex-wrap items-center gap-2"><p role="status" className="text-xs text-warning">{t('posting.unsaved')}</p><Button type="button" size="sm" variant="ghost" disabled={s.busy||loadingStyle||pasting} onClick={()=>{if(pastingRef.current)return;adopt(row);setConfirm('')}}>{t('posting.discard')}</Button></div>:null}
    </div><div className="ml-post-preview-column"><aside className="ml-post-preview"><h3 className="ml-post-eyebrow">{t(isVK?'posting.vk.preview':'posting.preview')}</h3><p className="text-xs text-muted-foreground">{t(isVK?'posting.vk.approximate':'posting.approximate')}</p><div className={cn('ml-post-bubble',isVK&&'ml-vk-preview')} data-platform={isVK?'vk':'telegram'}><div data-slot="post-preview-channel" className="mb-3 flex min-w-0 items-center gap-2 text-sm font-semibold text-ring"><ChannelAvatar channel={selectedChannel} className="size-8 text-xs"/><span className="min-w-0 wrap-anywhere">{channelLabel||t('posting.choose')}{selectedChannel?.username?<span className="block text-xs font-normal text-muted-foreground">@{selectedChannel.username}</span>:null}</span></div>{captionAbove?<CaptionPreview caption={rendered}/>:null}<div className="relative"><div className={selectedItems.length>1?'ml-post-album grid grid-cols-2 gap-1':'space-y-1'}>{active&&form.publishMode!=='text'&&selectedItems.filter(i=>i.state==='ready').map(i=><PreviewMedia key={i.id} item={i} spoiler={canSpoilMedia&&form.spoiler}/>)}</div>{canSpoilMedia?<Tooltip><TooltipTrigger asChild><Button type="button" variant="outline" size="icon-sm" data-slot="post-spoiler-toggle" className="ml-post-spoiler-toggle" aria-label={t('posting.spoiler')} aria-pressed={form.spoiler} disabled={locked} onClick={()=>edit({spoiler:!form.spoiler})}>{form.spoiler?<Check aria-hidden="true"/>:<EyeOff aria-hidden="true"/>}</Button></TooltipTrigger><TooltipContent side="top">{t('posting.spoiler')}</TooltipContent></Tooltip>:null}</div>{!isVK&&textOnly&&rendered?.linkPreview.show_above_text?<EmbedPreview options={rendered.linkPreview} title={embedTitle} channel={embedChannel}/>:null}{isVK?<><CaptionPreview caption={{paragraphs:P.vkCaptionParts(form)}}/>{form.includeSource&&form.vkNativeSource&&sourceLink?<a href={sourceLink} target="_blank" rel="noopener noreferrer" className="mt-3 block break-all text-xs text-ring">{t('posting.vk.source')}: {new URL(sourceLink).host}</a>:null}{form.vkSigned?<p className="mt-2 text-xs text-muted-foreground">{t('posting.vk.signed')}</p>:null}</>:captionAbove?null:<CaptionPreview caption={rendered}/>}{!isVK&&form.buttonText&&!buttonBlocked&&P.linkUrl(form.buttonUrl)?<a data-slot="post-url-button-preview" href={P.linkUrl(form.buttonUrl)} target="_blank" rel="noopener noreferrer" className="mt-2 flex justify-center gap-2 rounded-lg border border-ring/30 p-2 text-xs text-ring">{form.buttonText}<ExternalLink className="size-3.5"/></a>:null}{!isVK&&textOnly&&!rendered?.linkPreview.show_above_text?<EmbedPreview options={rendered.linkPreview} title={embedTitle} channel={embedChannel}/>:null}<div data-slot="post-preview-footer" className="ml-post-preview-footer"><span>{t('posting.delivery.'+(form.publishMode==='text'?'text':form.delivery))}</span>{form.silent?<span data-sep="" data-slot="post-preview-silent"><VolumeX className="size-3" aria-hidden="true"/>{t('posting.previewSilent')}</span>:null}<span data-sep="">{t('posting.previewOnly')}</span></div></div><p className="flex items-center gap-1 text-xs text-muted-foreground"><ShieldCheck className="size-3.5"/>{t('posting.private')}</p></aside>{!embedded?media:null}</div></div>:null}</div>
    {embedded?postActions:null}
    </>}
    {!embedded&&active&&!s.busy&&!edited&&s.status==='ready'&&s.drafts.filter((d:Draft)=>d.state==='published'&&!d.manualPublication).length>=3?<ReviewInvitation/>:null}
  </section>
}
export function PostingPanel({active,onManage}:{cloud?:any;active:boolean;onManage:()=>void}){return <Publisher active={active} onManage={onManage}/>}
export function InPagePostModal({token,theme}:{token:string;theme?:string}){
  const {t}=useI18n(),closing=useRef(false),startedInside=useRef(false)
  const close=async()=>{
    if(closing.current)return
    closing.current=true
    parent.postMessage({action:'MEDIALATCH_POST_CLOSE'},'*')
    await getEnv().chrome.runtime.sendMessage({action:'POSTS_OVERLAY_CLOSE',token}).catch(()=>{})
  }
  return <TooltipProvider><Dialog.Root open><Dialog.Portal><Dialog.Content className="ml-post-overlay" data-theme={theme??getEnv().window.document.documentElement.dataset.theme??"obsidian"} onOpenAutoFocus={e=>{e.preventDefault();(e.currentTarget as HTMLElement).focus({preventScroll:true})}} onPointerDown={e=>{const openLayer=e.currentTarget.ownerDocument.querySelector('[data-slot="popover-content"][data-state="open"],[data-slot="select-content"][data-state="open"],[data-slot="dropdown-menu-content"][data-state="open"],.ml-post-link-dialog[data-state="open"]');startedInside.current=e.target!==e.currentTarget||e.button!==0||Boolean(openLayer)}} onClick={e=>{const ignore=startedInside.current;startedInside.current=false;if(!ignore&&e.target===e.currentTarget)getEnv().window.dispatchEvent(new Event('medialatch-post-close'))}} onEscapeKeyDown={e=>{e.preventDefault();getEnv().window.dispatchEvent(new Event('medialatch-post-close'))}} onPointerDownOutside={e=>e.preventDefault()} onInteractOutside={e=>e.preventDefault()} aria-describedby={undefined}><Publisher token={token} theme={theme} active onClose={close} onManage={()=>void getEnv().chrome.runtime.sendMessage({action:'POSTS_OPEN_MANAGER',section:'storage',token})}/><span className="sr-only">{t('posting.private')}</span></Dialog.Content></Dialog.Portal></Dialog.Root></TooltipProvider>
}
