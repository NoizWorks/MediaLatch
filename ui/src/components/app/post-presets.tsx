import {useEffect,useRef,useState} from "react"
import {Dialog} from "radix-ui"
import {LayoutTemplate,UserRound,Megaphone,Shield,Plus,Star,Trash2,RefreshCw,X,Check} from "lucide-react"
import {Button} from "@/components/ui/button"
import {Checkbox} from "@/components/ui/checkbox"
import {Input} from "@/components/ui/input"
import {Label} from "@/components/ui/label"
import {useI18n} from "@/hooks/use-i18n"
import {cn} from "@/lib/utils"

type Preset={id:string;name:string;channel:string;format:Record<string,any>}
type Props={controller:any;state:any;form:any;channels:any[];embedded:boolean;locked:boolean;onApply:(format:Record<string,any>)=>void;dialogOpen:boolean;onDialogChange:(open:boolean)=>void;quick?:boolean;channelDefault?:boolean;theme?:string}
const ICONS={standard:LayoutTemplate,author:UserRound,channel:Megaphone,spoiler:Shield}

/** Presets hold formatting only; applying one edits the current form and never saves or sends its draft. */
export function PostPresets({controller,state:s,form,channels,embedded,locked,onApply,dialogOpen,onDialogChange,quick=false,channelDefault=false,theme}:Props){
 const {t}=useI18n(),P=(globalThis as any).MediaLatchPosts,library=s.presets,items:Preset[]=library?.items||[]
 const empty=!!library&&!items.length&&s.status==='ready'&&s.presetsStatus==='ready'
 const [dialog,setDialog]=useState<{id?:string;name:string;channel:string;format:any;draft:string;revision:number;makeDefault:boolean}|null>(null),[remove,setRemove]=useState('')
 const origin=useRef<HTMLElement|null>(null),saveButton=useRef<HTMLButtonElement>(null)
 useEffect(()=>{setDialog(null);setRemove('')},[form?.id])
 useEffect(()=>{if(!dialog)return;onDialogChange(true);return ()=>onDialogChange(false)},[!!dialog,onDialogChange])
 const selectedChannel=channels.some(c=>c.id===form?.channel),canSave=!!form&&selectedChannel&&!locked&&s.presetsStatus==='ready'
 const open=(element:HTMLElement,preset?:Preset)=>{if(!canSave)return;origin.current=element;setDialog({id:preset?.id,name:preset?.name||'',channel:form.channel,format:Object.fromEntries(P.PRESET_FIELDS.map((key:string)=>[key,form[key]])),draft:form.id,revision:form.revision,makeDefault:channelDefault})}
 const apply=(preset:Preset)=>{if(locked||!form||!channels.some(c=>c.id===preset.channel))return;onApply({...preset.format,channel:preset.channel,platform:preset.channel.startsWith('vk:')?'vk':'telegram'})}
 const matching=(preset:Preset)=>!!form&&form.channel===preset.channel&&Object.entries(preset.format).every(([key,value])=>form[key]===value)
 const builtin=(id:string)=>{if(!form||locked)return;onApply(P.builtinPreset(id,form))}
 const quickStyles=<div role="group" aria-label={t('posting.preset.quick')} className="flex flex-wrap gap-1.5" data-slot="post-preset-quick">{P.BUILTIN_PRESETS.filter((id:string)=>!form?.channel?.startsWith('vk:')||id==='standard').map((id:keyof typeof ICONS)=>{const Icon=ICONS[id],unavailable=id==='author'&&!P.linkUrl(form?.authorProfile)||id==='channel'&&(!form||!P.signatureLinks(form).length);return <Button key={id} type="button" size="xs" variant="outline" disabled={!form||locked||unavailable} title={t(unavailable?'posting.preset.linkMissing':'posting.preset.builtin.'+id)} onClick={()=>builtin(id)}><Icon aria-hidden="true"/>{t('posting.preset.builtin.'+id)}</Button>})}</div>
 if(quick)return quickStyles
 const nameId=channelDefault?'postChannelPresetName':'postPresetName'
 const saveDialog=<Dialog.Root open={!!dialog} onOpenChange={open=>{if(!open&&!s.busy)setDialog(null)}}><Dialog.Portal><Dialog.Overlay className="ml-post-link-overlay" data-theme={theme}/><Dialog.Content className="ml-post-link-dialog ml-floating-surface border" data-theme={theme} onEscapeKeyDown={e=>{e.stopPropagation();if(s.busy)e.preventDefault()}} onCloseAutoFocus={e=>{e.preventDefault();(origin.current?.isConnected?origin.current:saveButton.current)?.focus()}}>
   <div className="flex items-center justify-between gap-2"><Dialog.Title className="font-semibold">{t(dialog?.id?'posting.preset.replace':'posting.preset.save')}</Dialog.Title><Dialog.Close asChild><Button type="button" variant="ghost" size="icon-xs" aria-label={t('posting.close')} disabled={s.busy}><X/></Button></Dialog.Close></div>
   <Dialog.Description className="text-xs leading-5 text-muted-foreground">{t('posting.preset.saveHint')}</Dialog.Description>
   <form className="space-y-3" onSubmit={async e=>{e.preventDefault();if(!dialog||s.busy||!dialog.name.trim())return;const result=await controller.presetAction(dialog.id?'POSTS_PRESET_SAVE':'POSTS_PRESET_CREATE',{id:dialog.draft,revision:dialog.revision,...dialog.id?{presetId:dialog.id}:{},...dialog.makeDefault?{makeDefault:true}:{},name:dialog.name.trim(),channel:dialog.channel,value:dialog.format});if(result)setDialog(null)}}>
    <div className="space-y-1.5"><Label htmlFor={nameId}>{t('posting.preset.name')}</Label><Input id={nameId} maxLength={64} autoFocus value={dialog?.name||''} disabled={s.busy} onChange={e=>setDialog(d=>d?{...d,name:e.target.value}:d)}/></div>
    <div className="space-y-1.5"><Label htmlFor={nameId+'-tags'}>{t('posting.tags')}</Label><Input id={nameId+'-tags'} maxLength={1000} value={String(dialog?.format.tags??'')} disabled={s.busy} onChange={e=>setDialog(d=>d?{...d,format:{...d.format,tags:e.target.value}}:d)}/></div>
    {!embedded&&!dialog?.id?<label className="flex min-h-8 items-center gap-2 text-sm"><Checkbox checked={dialog?.makeDefault===true} disabled={s.busy} onCheckedChange={checked=>setDialog(d=>d?{...d,makeDefault:checked===true}:d)}/>{t('posting.preset.default')}</label>:null}
    {s.presetError?<p role="alert" className="text-xs text-danger">{t(['POST_PRESET_INVALID','POST_PRESET_MISSING','POST_INVALID','POST_LINK_INVALID'].includes(s.presetError)?'posting.error.'+s.presetError:'posting.preset.failed')}</p>:null}
    <Button type="submit" size="sm" disabled={s.busy||!dialog?.name.trim()}>{t(s.busy?'posting.preset.saving':'posting.preset.save')}</Button>
   </form>
  </Dialog.Content></Dialog.Portal></Dialog.Root>
 if(channelDefault)return <><Button ref={saveButton} type="button" size="sm" variant="outline" data-slot="post-save-channel-style" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left" disabled={!canSave} title={t(selectedChannel?'posting.preset.default':'posting.choose')} onClick={e=>open(e.currentTarget)}><Plus aria-hidden="true"/>{t('posting.preset.saveForChannel')}</Button>{saveDialog}</>
 return <section className={cn('ml-post-presets',embedded?'space-y-2':'space-y-3')} data-slot="post-presets">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-semibold">{t('posting.preset.title')} <span className="font-normal tabular-nums text-muted-foreground">{items.length||empty?items.length:''}</span></h3><Button ref={saveButton} type="button" size="xs" variant="outline" data-slot="post-preset-new" disabled={!canSave} title={t(selectedChannel?'posting.preset.saveHint':'posting.choose')} onClick={e=>open(e.currentTarget)}><Plus aria-hidden="true"/>{t('posting.preset.save')}</Button></div>
  {embedded?quickStyles:null}
  {s.presetsStatus==='loading'?<p role="status" className="text-xs text-muted-foreground">{t('cloud.loading')}</p>:null}
  {!dialogOpen&&(s.presetError||s.presetsStatus==='error')?<div role="status" className="space-y-1 text-xs text-warning"><p>{t(['POST_PRESET_INVALID','POST_PRESET_MISSING'].includes(s.presetError)?'posting.error.'+s.presetError:'posting.preset.failed')}</p><Button type="button" size="xs" variant="outline" disabled={s.busy} onClick={()=>void controller.loadPresets()}><RefreshCw/>{t('cloud.retry')}</Button></div>:null}
  {empty?<p className="text-xs leading-5 text-muted-foreground">{t('posting.preset.empty')}</p>:null}
  {items.length?<ul className={embedded?'flex flex-wrap gap-1.5':'grid gap-1.5'}>{items.map(p=>{const channel=channels.find(c=>c.id===p.channel),chosen=library.defaults[p.channel]===p.id;return <li key={p.id} className="ml-sub flex min-w-0 items-center gap-0.5 rounded-lg p-1" data-slot="post-preset" data-preset={p.id}>
   <Button type="button" size="xs" variant="ghost" className="h-auto min-h-8 min-w-0 flex-1 justify-start whitespace-normal text-left" disabled={!form||locked||!channel} aria-pressed={matching(p)} title={channel?.label||t('posting.channelUnavailable')} data-slot="post-preset-apply" onClick={()=>apply(p)}>{chosen?<Star aria-label={t('posting.preset.default')} className="size-3 fill-current text-ring"/>:<LayoutTemplate aria-hidden="true" className="size-3"/>}<span className="min-w-0"><span className="block truncate" title={p.name}>{p.name}</span>{!embedded?<span className="block truncate text-[10px] font-normal text-muted-foreground" title={channel?.label}>{channel?.label||t('posting.channelUnavailable')}</span>:null}</span></Button>
   {!embedded?<><Button type="button" size="icon-xs" variant="ghost" data-slot="post-preset-default" disabled={s.busy||!channel} aria-label={t('posting.preset.setDefault',{name:p.name})} aria-pressed={chosen} onClick={()=>void controller.presetAction('POSTS_PRESET_DEFAULT',{channel:p.channel,presetId:chosen?'':p.id})}><Star className={cn('size-3',chosen&&'fill-current text-ring')}/></Button><Button type="button" size="icon-xs" variant="ghost" disabled={!canSave} aria-label={t('posting.preset.update',{name:p.name})} onClick={e=>open(e.currentTarget,p)}><RefreshCw className="size-3"/></Button><Button type="button" size="icon-xs" variant="ghost" className="text-danger" data-slot="post-preset-remove" disabled={s.busy} aria-label={t(remove===p.id?'posting.preset.confirmDelete':'posting.preset.delete',{name:p.name})} title={t(remove===p.id?'posting.preset.confirmDelete':'posting.preset.delete',{name:p.name})} onClick={async()=>{if(remove!==p.id){setRemove(p.id);return}if(await controller.presetAction('POSTS_PRESET_REMOVE',{presetId:p.id}))setRemove('')}}>{remove===p.id?<Check className="size-3"/>:<Trash2 className="size-3"/>}</Button></>:null}
  </li>})}</ul>:null}
  {saveDialog}
 </section>
}
