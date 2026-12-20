import {useEffect,useRef,useState} from 'react'
import {Dialog} from 'radix-ui'
import {Check,KeyRound,Link2,RefreshCw,Unplug,X} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {SiteMark} from '@/components/app/site-mark'
import {StorageSetupGuide} from '@/components/app/storage-setup-guide'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select'
import {useI18n} from '@/hooks/use-i18n'
import {getEnv} from '@/lib/env'
import {cleanVK,VK_OAUTH_APPS} from '@/core/vk.js'
import {ChannelPicker} from '@/components/app/telegram-channel'

export function useVKAccount(mode:'full'|'quick'|'off'='full'){
  const [value,setValue]=useState(()=>cleanVK(null)),[busy,setBusy]=useState(false)
  const version=useRef(0)
  useEffect(()=>{
    if(mode==='off')return
    let closed=false
    const chrome=getEnv().chrome,load=async()=>{
      const ticket=++version.current
      try{const r=await chrome.runtime.sendMessage({action:mode==='quick'?'VK_POPUP_PINNED':'VK_STATUS'});if(!closed&&ticket===version.current&&r?.success)setValue(cleanVK(r.vk))}catch{}
    }
    const changed=(m:any,sender:any)=>{if(m?.action==='POSTS_CHANGED'&&sender?.id===chrome.runtime.id&&!sender.tab&&sender.url===chrome.runtime.getURL('background.js'))void load()}
    void load();chrome.runtime.onMessage?.addListener(changed);return()=>{closed=true;chrome.runtime.onMessage?.removeListener(changed)}
  },[mode])
  const act=async(action:string,input:any={})=>{
    if(busy)return false
    const ticket=++version.current
    setBusy(true)
    setValue(v=>v.error?{...v,error:''}:v)
    try{
      const r=await getEnv().chrome.runtime.sendMessage({action,...input})
      if(!r?.success)throw Error(r?.error)
      if(r.vk&&ticket===version.current)setValue(cleanVK(r.vk))
      if(action==='POSTS_VK_PIN'&&Array.isArray(r.pins))setValue(current=>cleanVK({...current,pins:r.pins}))
      return true
    }catch(e){
      const code=(e as Error).message
      setValue(v=>({...v,error:/^(VK|STORAGE|POST)_[A-Z_]+$/.test(code)?code:mode==='quick'?'POST_FAILED':'VK_AUTH'}))
      return false
    }finally{setBusy(false)}
  }
  return {value,busy,act}
}
export function VKAccount({account,masked=true}:{account:ReturnType<typeof useVKAccount>;masked?:boolean}){
  const {t}=useI18n(),{value,busy,act}=account,[open,setOpen]=useState(false),[application,setApplication]=useState(VK_OAUTH_APPS[0].id),[flow,setFlow]=useState('pkce'),[clientId,setClientId]=useState(''),[accessToken,setAccessToken]=useState('')
  const [channel,setChannel]=useState('')
  const selectedApp=VK_OAUTH_APPS.find(app=>app.id===application),authFlow=selectedApp?'implicit':flow,authClientId=selectedApp?selectedApp.clientId:clientId
  const connected=value.state==='connected',pending=value.state==='connecting',error=value.error&&t('posting.error.'+value.error)
  return <section id="storageDetail-vk" data-slot="vk-account" className="space-y-4 p-4 sm:p-5" aria-labelledby="vk-account-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><span className="ml-storage-detail-mark"><SiteMark site="vk"/></span><div><h3 id="vk-account-title" className="text-lg font-semibold">{t('posting.vk.name')}</h3><p role="status" className="text-xs text-muted-foreground">{t('cloud.state.'+(pending?'connecting':connected?'connected':'disconnected'))}</p></div></div><Button size="sm" variant="outline" disabled={busy||pending} onClick={()=>setOpen(true)}><Link2/>{t(connected?'posting.vk.switch':'posting.vk.connect')}</Button></div>
    <p className="text-sm leading-relaxed text-muted-foreground">{t('posting.vk.help')}</p>
    {connected?<div data-slot="vk-account-status" className="ml-sub space-y-3 rounded-xl p-3"><p className="text-sm"><Check className="mr-1 inline size-4 text-success"/>{masked?t('posting.vk.accountConnected'):value.label} · {t('posting.vk.destinations',{n:value.channels.length})}</p><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('VK_REFRESH')}><RefreshCw/>{t('posting.vk.refresh')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>void act('VK_DISCONNECT')}><Unplug/>{t('cloud.disconnect')}</Button></div></div>:null}
    {connected&&value.channels.length?<ChannelPicker id="storageVkChannels" value={channel} channels={value.channels} onSelect={setChannel} vkPins={value.pins} onVKPin={async(id,pinned)=>{if(!await act('POSTS_VK_PIN',{channel:id,pinned}))throw Error('POST_FAILED')}} placeholder={t('cloud.telegram.manageChannels')} aria-label={t('posting.vk.name')} className="w-full"/>:null}
    {pending?<Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('VK_CANCEL')}>{t('posting.vk.cancel')}</Button>:null}
    {!open&&error?<p role="alert" className="text-sm text-warning">{error===('posting.error.'+value.error)?t('posting.error.VK_AUTH'):error}</p>:null}
    <Dialog.Root open={open} onOpenChange={v=>{if(!busy){setOpen(v);if(!v)setAccessToken('')}}}><Dialog.Portal><Dialog.Overlay className="ml-post-link-overlay"/><Dialog.Content className="ml-post-link-dialog ml-floating-surface border space-y-3">
      <div className="flex items-center justify-between gap-2"><Dialog.Title className="font-semibold">{t('posting.vk.connect')}</Dialog.Title><Dialog.Close asChild><Button size="icon-sm" variant="ghost" disabled={busy} aria-label={t('posting.close')}><X/></Button></Dialog.Close></div>
      <Dialog.Description className="text-xs leading-relaxed text-muted-foreground">{selectedApp?t('posting.vk.presetHelp',{name:t('posting.vk.preset.'+selectedApp.id)}):t('posting.vk.appHelp')}</Dialog.Description>
      <StorageSetupGuide service="vk"/>
      <Label htmlFor="vk-application">{t('posting.vk.application')}</Label>
      <Select value={application} onValueChange={setApplication} disabled={busy}>
        <SelectTrigger id="vk-application" className="w-full"><SelectValue/></SelectTrigger>
        <SelectContent position="popper" className="z-[112] w-(--radix-select-trigger-width)">
          {VK_OAUTH_APPS.map(app=>{
            const name=t('posting.vk.preset.'+app.id)
            return <SelectItem key={app.id} value={app.id} textValue={name}>{name} · {t('posting.vk.expiry.'+app.expiry)}</SelectItem>
          })}
          <SelectItem value="custom">{t('posting.vk.customApp')}</SelectItem>
        </SelectContent>
      </Select>
      {!selectedApp?<><Label htmlFor="vk-flow">{t('posting.vk.flow')}</Label><Select value={flow} onValueChange={setFlow} disabled={busy}><SelectTrigger id="vk-flow" className="w-full"><SelectValue/></SelectTrigger><SelectContent className="z-[112]"><SelectItem value="pkce">VK ID · PKCE</SelectItem><SelectItem value="implicit">Standalone · Implicit</SelectItem></SelectContent></Select>
      <Label htmlFor="vk-client-id">VK App ID (client_id)</Label><Input id="vk-client-id" inputMode="numeric" maxLength={15} value={clientId} onChange={e=>setClientId(e.target.value)} disabled={busy}/>
      <p className="text-xs text-muted-foreground">{t('posting.vk.callback')} <code className="block break-all select-all">{flow==='implicit'?'https://oauth.vk.ru/blank.html':value.redirectUri}</code></p></>:null}
      <Button data-slot="vk-sign-in" disabled={busy||pending||!/^[1-9][0-9]{0,14}$/.test(authClientId)} onClick={async()=>{if(await act('VK_CONNECT',{flow:authFlow,clientId:authClientId}))setOpen(false)}}><Link2/>{t('posting.vk.signIn')}</Button>
      <details className="space-y-2"><summary className="cursor-pointer text-sm">{t('posting.vk.advanced')}</summary><p className="text-xs text-muted-foreground">{t('posting.vk.tokenHelp')}</p><Label htmlFor="vk-token">Access token</Label><Input id="vk-token" type="password" autoComplete="off" spellCheck={false} maxLength={4096} value={accessToken} onChange={e=>setAccessToken(e.target.value)} disabled={busy}/><Button size="sm" variant="outline" disabled={busy||pending||!accessToken} onClick={async()=>{const token=accessToken;setAccessToken('');if(await act('VK_CONNECT',{accessToken:token}))setOpen(false)}}><KeyRound/>{t('posting.vk.useToken')}</Button></details>
      {error?<p role="alert" className="text-xs text-warning">{error===('posting.error.'+value.error)?t('posting.error.VK_AUTH'):error}</p>:null}
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>
}
