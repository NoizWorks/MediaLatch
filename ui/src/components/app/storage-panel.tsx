import {VKAccount,useVKAccount} from '@/components/app/vk-account'
import { useEffect, useState, useRef, type ComponentProps, type FormEvent, type ReactNode } from "react"
import { Dialog } from "radix-ui"
import { Cloud, ArrowRight, ChevronRight, Check, CircleCheck, ExternalLink, Eye, EyeOff, Folder, KeyRound, LockKeyhole, LoaderCircle, LogIn, Monitor, RefreshCw, ShieldCheck, TriangleAlert, Unplug, X } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { HelpTip } from "@/components/ui/help-tip"
import { Segmented } from "@/components/ui/segmented"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Panel, SectionHeader } from "@/components/app/section"
import { CLOUD_PROVIDERS, capacityFigures, capacityFresh, formatCapacity, usable, type createCloud } from "@/core/cloud.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"
import { cn } from "@/lib/utils"
import { PathCrumbs } from "@/components/app/path-crumbs"
import type { SettingsController } from "@/components/app/settings-panels"
import { StorageMark } from "@/components/app/storage-mark"
import { StorageSetupGuide } from "@/components/app/storage-setup-guide"
import { TelegramPhoneField, parseTelegramPhone, phoneDialCode, preferredPhoneCountry } from "@/components/app/telegram-phone-field"
import { ChannelChooser } from "@/components/app/destination-chooser"
import { StorageQuotas } from "@/components/app/cloud-capacity"
import type { DownloadsViewState } from "../../../../lib/download_contracts"

/* eslint-disable @typescript-eslint/no-explicit-any */
export type CloudController = ReturnType<typeof createCloud>
function AccountLabel({value,masked}:{value:string;masked:boolean; queue?:DownloadsViewState}) {
  const at=value.lastIndexOf('@'),name=at===0?value.slice(1):value
  const text=masked?(at===0?'@':'')+(Array.from(name)[0]||'')+'***'+(at>0?value.slice(at):''):value
  return <span data-slot="account-label">{text}</span>
}
/** Where the cloud setup is explained (shipped with the source; the page itself never loads remote code). */
export const CLOUD_GUIDE = "https://github.com/NoizWorks/MediaLatch/blob/main/docs/CLOUD.md"

/** Official pages for getting a token by hand: fixed destinations, never built from the field's value. Opening one sends nothing from the form. */
export const TOKEN_PAGE: Record<string, string> = {
  google_drive: "https://developers.google.com/oauthplayground/",
  yandex_disk: "https://yandex.ru/dev/id/doc/ru/tokens/debug-token",
}
const TOKEN_STEPS = [1, 2, 3]

const STATE_ICON: Record<string, ReactNode> = {
  connected: <CircleCheck aria-hidden="true" className="size-3.5 text-success" />,
  reconnect: <TriangleAlert aria-hidden="true" className="size-3.5 text-warning" />,
  not_configured: <TriangleAlert aria-hidden="true" className="size-3.5 text-muted-foreground" />,
  disconnected: <Unplug aria-hidden="true" className="size-3.5 text-muted-foreground" />,
  connecting: <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />,
}

/** Icon plus words: the state never depends on colour alone. */
function StateLabel({ state }: { state: string }) {
  const { t } = useI18n()
  return <span data-slot="cloud-state" data-state={state} className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{STATE_ICON[state]}{t("cloud.state." + state)}</span>
}

function ErrorLine({ cloud, s, id }: { cloud: CloudController; s: any; id?: string }) {
  const { msg, t } = useI18n()
  if (!s.error) return null
  return <Alert variant="destructive" data-slot="cloud-error">
    <AlertDescription className="-my-0.5 grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
      <span id={id} className="min-w-0 wrap-anywhere leading-5">{msg(s.error)}</span>
      <Button type="button" variant="ghost" size="icon-xs" className="-mt-0.5 -me-1" aria-label={t("cloud.dismiss")} title={t("cloud.dismiss")} onClick={event => {
        const dialog=event.currentTarget.closest('[data-slot="connection-dialog"]')
        const field=dialog?.querySelector<HTMLElement>('input[aria-invalid="true"]:not(:disabled)')||dialog?.querySelector<HTMLElement>('input:not(:disabled)')
        field?.focus()
        cloud.clearError()
      }}><X aria-hidden="true"/></Button>
    </AlertDescription>
  </Alert>
}

function ConnectionDialog({ cloud, s, id, dialogId=id, title, description, busy, cancelInForm=false, children }: { cloud: CloudController; s: any; id: string; dialogId?:string; title: string; description: string; busy: boolean; cancelInForm?:boolean; children: ReactNode }) {
  const { t } = useI18n()
  const content = useRef<HTMLDivElement>(null)
  return <Dialog.Portal>
    <Dialog.Overlay data-slot="connection-overlay" className="fixed inset-0 z-50 bg-black/55" />
    <Dialog.Content ref={content} tabIndex={-1} id={"cloudConnection-" + dialogId} data-slot="connection-dialog" data-provider={id} aria-modal="true" aria-busy={dialogId==='telegram-account'?undefined:busy}
      className="fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain ml-floating-surface border border-sub-edge bg-popover p-5 text-popover-foreground shadow-float outline-none"
      onOpenAutoFocus={event => { event.preventDefault(); (content.current?.querySelector<HTMLInputElement>("input") || content.current)?.focus() }}
      onEscapeKeyDown={event => { if (busy) event.preventDefault() }} onInteractOutside={event => { if (busy) event.preventDefault() }}>
      <header className="mb-3 flex items-center gap-3"><StorageMark provider={id} /><Dialog.Title className="min-w-0 flex-1 text-base font-semibold">{title}</Dialog.Title>
        {dialogId!=='telegram-account' || !busy?<Dialog.Close asChild><Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={t("cloud.token.cancel")}><X /></Button></Dialog.Close>:null}
      </header>
      <Dialog.Description className="mb-4 text-xs leading-5 text-muted-foreground">{description}</Dialog.Description>
      {children}
      {busy && !cancelInForm ? <Button type="button" size="sm" variant="outline" className="mt-3" disabled={s.busyAction === "CLOUD_CANCEL"} onClick={() => void cloud.cancel(id)}>{t("cloud.cancelConnect")}</Button> : null}
      {s.error ? <div className="mt-3"><ErrorLine cloud={cloud} s={s} id={"cloudConnectionError-" + dialogId} /></div> : null}
    </Dialog.Content>
  </Dialog.Portal>
}

function SecretInput({ nameLabel, className, disabled, ...props }: ComponentProps<typeof Input> & { nameLabel: string }) {
  const { t } = useI18n(), [visible, setVisible] = useState(false)
  return <div className={cn("relative", className)}><Input {...props} type={visible ? "text" : "password"} disabled={disabled} className="w-full pr-10" />
    <Button type="button" variant="ghost" size="icon-sm" data-slot="secret-visibility" className="absolute right-0.5 top-0.5" disabled={disabled} aria-controls={props.id} aria-pressed={visible} aria-label={t(visible ? 'cloud.secret.hide' : 'cloud.secret.show', { name: nameLabel })} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff /> : <Eye />}</Button>
  </div>
}

function TokenForm({ cloud, id, busy, other, setOpen }: { cloud: CloudController; id: string; busy: boolean; other: boolean; setOpen: (open: boolean) => void }) {
  const { t } = useI18n()
  // The credential lives only in this input's state: it is not in the controller store, a URL, a log or the settings draft, and it is cleared when the form closes or the connection succeeds.
  const [token, setToken] = useState("")
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!token.trim() || busy || other) return
    const value = token
    if (await cloud.connectToken(id, value)) { setToken(""); setOpen(false) }
  }
  const inputId = "cloudToken-" + id
  const name = t("cloud.name." + id)
  return <form id={"cloudTokenForm-" + id} data-slot="cloud-token" onSubmit={submit} className="space-y-3" autoComplete="off">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Label htmlFor={inputId} className="text-sm font-medium">{t("cloud.token.label." + id)}</Label>
        <Button asChild size="xs" variant="outline" className="pointer-coarse:h-9">
          <a data-slot="token-get" href={TOKEN_PAGE[id]} target="_blank" rel="noopener noreferrer" aria-label={t("cloud.token.get.aria", { name })}>{t("cloud.token.get")}<ExternalLink aria-hidden="true" /></a>
        </Button>
        <HelpTip interactive label={t("cloud.token.how.aria", { name })} triggerSlot="token-how" contentSlot="token-how-content" labelledBy={inputId + "-how"} contentClassName="space-y-2">
          <p id={inputId + "-how"} className="text-sm font-semibold">{t("cloud.token.label." + id)}</p>
          <ol className="list-decimal space-y-1 pl-4 marker:text-muted-foreground">{TOKEN_STEPS.map((n) => <li key={n} className="break-words">{t("cloud.token.steps." + id + "." + n)}</li>)}</ol>
          <p className="text-muted-foreground">{t("cloud.token.steps." + id + ".note")}</p>
        </HelpTip>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <SecretInput nameLabel={t("cloud.token.label." + id)} id={inputId} value={token} maxLength={4096} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-1p-ignore="true" data-lpignore="true"
          className="h-9 min-w-0 flex-1 basis-full" aria-describedby={inputId + "-help"} disabled={busy || other} onChange={(event) => setToken(event.target.value)} />
        <Button type="submit" size="sm" disabled={!token.trim() || busy || other}>{busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <KeyRound />}{t(busy ? "cloud.checking" : "cloud.token.connect")}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setToken(""); setOpen(false) }}>{t("cloud.token.cancel")}</Button>
      </div>
      <p id={inputId + "-help"} className="text-xs leading-[18px] text-muted-foreground">{t("cloud.token.help." + id)} {t("cloud.token.privacy")}</p>
    </form>
}

// Re-enable the phone entry after live Telegram code delivery is verified.
const SHOW_TELEGRAM_PHONE_SIGN_IN = false

function TelegramAccountDialog({cloud,s,busy,other,secondary,switching,open,setOpen}:{cloud:CloudController;s:any;busy:boolean;other:boolean;secondary:boolean;switching:boolean;open:boolean;setOpen:(open:boolean)=>void}){
  const {t,lang}=useI18n()
  const [phoneSelected,setPhoneMode]=useState(false)
  const phoneMode=SHOW_TELEGRAM_PHONE_SIGN_IN && phoneSelected
  const title=t(phoneMode?'cloud.telegram.phone.signIn':switching?'cloud.telegram.account.switch':'cloud.telegram.account.open')
  const [pending,setPending]=useState(false)
  const [apiId,setApiId]=useState(''),[apiHash,setApiHash]=useState(''),[password,setPassword]=useState('')
  const [phone,setPhone]=useState(''),[code,setCode]=useState('')
  const [country,setCountry]=useState(()=>preferredPhoneCountry(lang))
  const [dial,setDial]=useState<string|null>(null)
  const dialCode=dial ?? phoneDialCode(country)
  const app=useRef<{apiId:number;apiHash:string}|null>(null)
  const [login,setLogin]=useState<{stage:string;qr?:string;expiresAt?:number;delivery?:string;resendAt?:number}>({stage:'waiting'})
  const [passwordBusy,setPasswordBusy]=useState(false),[passwordError,setPasswordError]=useState(false)
  const [codeBusy,setCodeBusy]=useState(false),[codeError,setCodeError]=useState(false)
  const [resendBusy,setResendBusy]=useState(false),[resendError,setResendError]=useState(false)
  const passwordStage=login.stage==='password' || login.stage==='invalid_password'
  const resending=resendBusy || login.stage==='resending'
  const codeStage=phoneMode && ['code','invalid_code','resending'].includes(login.stage)
  const resendWait=login.resendAt===undefined?null:Math.max(0,Math.ceil((login.resendAt-Date.now())/1000))
  const qr=!phoneMode && login.stage==='qr' && Number(login.expiresAt)>Date.now()?login.qr:undefined
  const valid=/^[1-9][0-9]{0,9}$/.test(apiId) && Number(apiId)<=2147483647 && /^[a-f0-9]{32}$/i.test(apiHash)
  const number=phoneMode?parseTelegramPhone(phone,country,dialCode)?.number:undefined
  useEffect(()=>{
    if(!pending)return
    let active=true,timer:ReturnType<typeof setTimeout>
    const poll=async()=>{
      try{const state=await cloud.telegramLoginStatus();if(active)setLogin(state)}catch{if(active)setLogin({stage:'waiting'})}
      if(active)timer=setTimeout(poll,850)
    }
    void poll()
    return ()=>{active=false;clearTimeout(timer)}
  },[cloud,pending])
  useEffect(()=>{if(passwordStage)document.getElementById('telegramAccountPassword')?.focus()},[passwordStage])
  useEffect(()=>{if(codeStage && !resending)document.getElementById('telegramLoginCode')?.focus()},[codeStage,resending])
  useEffect(()=>{if(open && phoneMode && !pending)(document.getElementById('telegramApiId') || document.getElementById('telegramLoginPhone'))?.focus()},[open,phoneMode,pending])
  const changeOpen=(next:boolean)=>{
    if(busy || pending)return
    app.current=null;setPhoneMode(false);setPhone('');setDial(null);setCountry(preferredPhoneCountry(lang));setCode('');setCodeError(false);setResendError(false)
    setApiId('');setApiHash('');setPassword('');setLogin({stage:'waiting'});setPasswordError(false);cloud.clearError();setOpen(next)
  }
  const start=async(phoneNumber?:string)=>{
    if(valid)app.current={apiId:Number(apiId),apiHash:apiHash.toLowerCase()}
    const credentials=app.current
    if(!credentials)return
    setLogin({stage:'waiting'});setPending(true);setApiHash('');setResendError(false)
    const ok=await cloud.connectTelegramAccount(credentials.apiId,credentials.apiHash,phoneNumber)
    if(!SHOW_TELEGRAM_PHONE_SIGN_IN || ok || cloud.store.getState().error?.key==='cloud.error.CLOUD_TELEGRAM_API_INVALID')app.current=null
    setPending(false);setPassword('');setPasswordError(false);setCode('');setCodeError(false)
    if(ok){setApiId('');setPhone('');setOpen(false)}
  }
  const switchMethod=(toPhone:boolean)=>{
    setPhoneMode(toPhone);cloud.clearError()
    if(pending)void cloud.cancel('telegram')
  }
  const confirmCode=async(event:FormEvent)=>{
    event.preventDefault()
    if(!code.trim() || codeBusy || resending)return
    setCodeBusy(true);setCodeError(false)
    try{await cloud.telegramLoginCode(code.trim());setLogin({stage:'finishing'})}catch{setCodeError(true)}
    finally{setCode('');setCodeBusy(false)}
  }
  const resend=async()=>{
    if(resendWait!==0 || resending || codeBusy)return
    setResendBusy(true);setResendError(false)
    try{
      await cloud.telegramLoginResend()
      setCode('');setCodeError(false)
      setLogin(previous=>previous.resendAt===login.resendAt?{stage:'resending',delivery:login.delivery}:previous)
    }catch{setResendError(true)}
    finally{setResendBusy(false)}
  }
  const unlock=async(event:FormEvent)=>{
    event.preventDefault()
    if(!password || passwordBusy)return
    setPasswordBusy(true);setPasswordError(false)
    try{await cloud.telegramLoginPassword(password);setLogin({stage:'finishing'})}catch{setPasswordError(true)}
    finally{setPassword('');setPasswordBusy(false)}
  }
  const ready=(valid || app.current!==null) && (!phoneMode || Boolean(number))
  const cancel=<Button type="button" size="sm" variant="outline" data-slot="telegram-cancel" disabled={s.busyAction==='CLOUD_CANCEL'} onClick={()=>void cloud.cancel('telegram')}>{t('cloud.cancelConnect')}</Button>
  const alternative=SHOW_TELEGRAM_PHONE_SIGN_IN?<Button data-slot="telegram-login-method" type="button" size="sm" variant="ghost" className="h-auto min-h-8 min-w-0 max-w-full shrink py-1.5 text-center whitespace-normal" disabled={s.busyAction==='CLOUD_CANCEL'} onClick={()=>switchMethod(!phoneMode)}>{t(phoneMode?'cloud.telegram.account.open':'cloud.telegram.phone.signIn')}</Button>:null
  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild><Button type="button" size="sm" variant={secondary?'outline':'default'} disabled={busy || other} aria-controls="cloudConnection-telegram-account"><LogIn/>{t(switching?'cloud.telegram.account.switch':'cloud.telegram.account.open')}</Button></Dialog.Trigger>
    <ConnectionDialog cloud={cloud} s={s} id="telegram" dialogId="telegram-account" busy={busy || pending} cancelInForm={pending && (codeStage || passwordStage)} title={title} description={t(pending || app.current?'cloud.telegram.account.configuredHelp':'cloud.telegram.account.help')}>
      {open && !pending?<form method="post" className="space-y-3" autoComplete="off" onSubmit={event=>{event.preventDefault();if(ready && !busy && !other)void start(phoneMode?number:undefined)}}>
        {!app.current?<>
          <StorageSetupGuide service="telegram-account" title={t('cloud.telegram.account.guide')}>
            <Button asChild variant="outline" size="sm" className="h-auto min-h-8 max-w-full py-1.5 whitespace-normal">
              <a href="https://my.telegram.org/apps" target="_blank" rel="noopener noreferrer">{t('cloud.telegram.account.api')}<ExternalLink aria-hidden="true"/></a>
            </Button>
          </StorageSetupGuide>
          <div className="space-y-1.5"><Label htmlFor="telegramApiId">API ID</Label><Input id="telegramApiId" inputMode="numeric" maxLength={10} value={apiId} required onChange={e=>{app.current=null;setApiId(e.target.value.trim())}}/></div>
          <div className="space-y-1.5"><Label htmlFor="telegramApiHash">API Hash</Label><SecretInput id="telegramApiHash" nameLabel="API Hash" value={apiHash} maxLength={32} required autoComplete="off" spellCheck={false} onChange={e=>{app.current=null;setApiHash(e.target.value.trim())}}/></div>
        </>:null}
        {phoneMode?<TelegramPhoneField country={country} dialCode={dialCode} value={phone} onCountryChange={setCountry} onDialCodeChange={setDial} onChange={setPhone}/>:null}
        <div className="flex items-center justify-between gap-2">
          <Button size="sm" type="submit" disabled={!ready || busy || other}>{t(phoneMode?'cloud.telegram.phone.sendCode':'cloud.telegram.account.showQr')}</Button>
          {alternative}
        </div>
      </form>:null}
      {pending && !passwordStage && !codeStage?<div data-slot="telegram-qr-stage" className={cn('text-sm',qr && 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,13.75rem),1fr))] items-center gap-4')}>
        <div className="min-w-0 space-y-2">
          <p role="status" className={qr?'font-semibold':'text-muted-foreground'}>{t(qr?'cloud.telegram.account.scan':login.stage==='finishing'?'cloud.telegram.account.finishing':phoneMode?'cloud.telegram.phone.waiting':'cloud.telegram.account.waiting')}</p>
          {qr?<ol className="list-decimal space-y-2 pl-5 leading-5 text-muted-foreground marker:font-semibold marker:text-foreground">
            {[1,2,3].map(step=><li key={step}>{t('cloud.telegram.account.scan.'+step)}</li>)}
          </ol>:null}
        </div>
        {!phoneMode && login.stage!=='finishing' && (qr || alternative)?<div className="grid min-w-0 justify-items-center gap-2">
          {qr?<img width="220" height="220" className="aspect-square h-auto max-w-full rounded-xl bg-white p-2 [image-rendering:pixelated]" src={qr} alt={t('cloud.telegram.account.qrAlt')}/>:null}
          {alternative}
        </div>:null}
      </div>:null}
      {pending && codeStage?<form method="post" data-slot="telegram-code-form" className="space-y-3" onSubmit={confirmCode}>
        <div className="space-y-1.5"><Label htmlFor="telegramLoginCode">{t('cloud.telegram.phone.code')}</Label>
          <p id="telegramLoginCodeHint" className="text-xs text-muted-foreground">{t('cloud.telegram.phone.delivery.'+login.delivery)}</p>
          <Input id="telegramLoginCode" name="code" inputMode={login.delivery==='sms_text'?'text':'numeric'} autoComplete="one-time-code" autoCapitalize="off" autoCorrect="off" spellCheck={false} required maxLength={128} value={code} disabled={resending} aria-describedby="telegramLoginCodeHint" onChange={e=>setCode(e.target.value)}/></div>
        {login.stage==='invalid_code' || codeError?<p role="alert" className="text-xs text-warning">{t('cloud.telegram.phone.codeError')}</p>:null}
        {resendError?<p role="alert" className="text-xs text-warning">{t('cloud.error.CLOUD_UNAVAILABLE')}</p>:null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {resendWait!==null || resending?<Button data-slot="telegram-resend" variant="link" size="sm" className="h-auto min-h-8 px-0" type="button" disabled={resendWait!==0 || resending || codeBusy} onClick={()=>void resend()}><span className="tabular-nums">{t(resending?'cloud.telegram.phone.waiting':resendWait?'cloud.telegram.phone.resendWait':'cloud.telegram.phone.resend',{n:resendWait})}</span></Button>:null}
          <Button data-slot="telegram-login-method" variant="link" size="sm" className="h-auto min-h-8 px-0 whitespace-normal" type="button" disabled={s.busyAction==='CLOUD_CANCEL'} onClick={()=>switchMethod(false)}>{t('cloud.telegram.account.open')}</Button>
        </div>
        <div data-slot="telegram-auth-actions" className="flex items-center justify-end gap-2">{cancel}<Button size="sm" type="submit" disabled={!code.trim() || codeBusy || resending}>{t('cloud.telegram.account.unlock')}</Button></div>
      </form>:null}
      {pending && passwordStage?<form className="space-y-3" autoComplete="off" onSubmit={unlock}>
        <Label htmlFor="telegramAccountPassword">{t('cloud.telegram.account.password')}</Label>
        <SecretInput id="telegramAccountPassword" nameLabel={t('cloud.telegram.account.password')} autoComplete="off" maxLength={1024} required value={password} onChange={e=>setPassword(e.target.value)}/>
        {login.stage==='invalid_password' || passwordError?<p role="alert" className="text-xs text-warning">{t('cloud.telegram.account.passwordError')}</p>:null}
        <div data-slot="telegram-auth-actions" className="flex items-center justify-end gap-2">{cancel}<Button size="sm" type="submit" disabled={!password || passwordBusy}>{t('cloud.telegram.account.unlock')}</Button></div>
      </form>:null}
    </ConnectionDialog>
  </Dialog.Root>
}

function CredentialForm({cloud,id,setOpen,busy,other,connected,errorKey}:{cloud:CloudController;id:string;setOpen:(v:boolean)=>void;busy:boolean;other:boolean;connected:boolean;errorKey?:string}) {
  const {t}=useI18n(),[email,setEmail]=useState(''),[secret,setSecret]=useState(''),[code,setCode]=useState(''),[channel,setChannel]=useState('')
  const mega=id==='mega',prefix='cloudCredential-'+id
  const botChannel=useRef<HTMLInputElement>(null)
  const channelInvalid=!mega&&['CLOUD_CHANNEL_INVALID','CLOUD_CHANNEL_IS_BOT','CLOUD_CHANNEL_DENIED'].some(code=>errorKey==='cloud.error.'+code)
  const errorId='cloudConnectionError-'+id
  const secretLabel=t(mega?'cloud.mega.password':connected?'cloud.telegram.token':'cloud.telegram.tokenRequired')
  useEffect(()=>{if(channelInvalid&&!busy)botChannel.current?.focus()},[channelInvalid,busy])
  const submit=async(e:FormEvent)=>{
    e.preventDefault();if(busy || other)return
    const value=secret,second=code;setSecret('');setCode('')
    const ok=mega?await cloud.connectMega({email,password:value,code:second}):await cloud.connectTelegram(value.trim() || undefined,channel)
    if(ok)setOpen(false)
  }
  return <form id={prefix} data-slot="cloud-credentials" onSubmit={submit} className="space-y-3" autoComplete="off">
    <StorageSetupGuide service={mega?'mega':'telegram-bot'}>
      {!mega?<Button asChild variant="outline" size="sm"><a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather<ExternalLink aria-hidden="true"/></a></Button>:null}
    </StorageSetupGuide>
    <div className="grid gap-3">
      {mega?<div className="space-y-1.5"><Label htmlFor={prefix+'Email'}>{t('cloud.mega.email')}</Label><Input id={prefix+'Email'} type="email" value={email} maxLength={254} autoComplete="off" required disabled={busy || other} onChange={e=>setEmail(e.target.value)}/></div>:null}
      <div className="space-y-1.5"><Label htmlFor={prefix+'Secret'}>{secretLabel}</Label><SecretInput nameLabel={secretLabel} id={prefix+'Secret'} value={secret} maxLength={mega?1024:160} autoComplete="off" spellCheck={false} required={mega || !connected} disabled={busy || other} onChange={e=>setSecret(e.target.value)}/></div>
      {mega?<div className="space-y-1.5"><Label htmlFor={prefix+'Code'}>{t('cloud.mega.code')}</Label><Input id={prefix+'Code'} inputMode="numeric" pattern="[0-9]{6}" value={code} maxLength={6} autoComplete="off" disabled={busy || other} onChange={e=>setCode(e.target.value)}/></div>
        :<div className="space-y-1.5">
          <Label htmlFor={prefix+'Channel'}>{t('cloud.telegram.channelInput')}</Label>
          <Input ref={botChannel} id={prefix+'Channel'} value={channel} maxLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false}
            required disabled={busy || other} aria-invalid={channelInvalid} aria-describedby={[prefix+'ChannelHint',channelInvalid?errorId:''].filter(Boolean).join(' ')}
            onChange={e=>{setChannel(e.target.value);if(channelInvalid)cloud.clearError()}}/>
          <p id={prefix+'ChannelHint'} className="text-xs text-muted-foreground">{t('cloud.telegram.channelInputHint')}</p>
        </div>}
    </div>
    <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" disabled={busy || other || (mega?!email || !secret:!channel.trim() || !connected && !secret.trim())}>{busy?<LoaderCircle className="motion-safe:animate-spin"/>:<LogIn/>}{t(mega?'cloud.mega.connect':connected?'cloud.telegram.connect':'cloud.telegram.account.bot')}</Button><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>setOpen(false)}>{t('cloud.token.cancel')}</Button>
    {!mega?<Button asChild type="button" size="sm" variant="ghost"><a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">BotFather<ExternalLink/></a></Button>:null}</div>
  </form>
}

function ActiveTarget() {
  const {t}=useI18n()
  return <span data-slot="cloud-in-use" className="ml-storage-target"><Check aria-hidden="true" className="size-3.5 shrink-0"/>{t('cloud.inUse')}</span>
}

function ActivateTarget({cloud,id,disabled}:{cloud:CloudController;id:string;disabled:boolean}){
  const {t}=useI18n()
  return <Button data-slot="storage-activate" type="button" size="sm" disabled={disabled} onClick={async ({currentTarget})=>{
    const doc=currentTarget.ownerDocument,hadFocus=doc.activeElement===currentTarget
    const selected=await cloud.select(id)
    if(hadFocus && (doc.activeElement===doc.body || selected && doc.activeElement===currentTarget)){
      const trigger=selected?doc.getElementById('storageInspect-'+id):currentTarget
      trigger?.focus()
    }
  }}><ArrowRight/>{t('cloud.useDestination')}</Button>
}

function ProviderCard({ cloud, s, id, masked, dialog, setDialog, onNavigate }: { cloud: CloudController; s: any; id: string; masked:boolean; dialog:string; setDialog:(id:string)=>void; onNavigate?: (section:string)=>void }) {
  const { t } = useI18n()
  const tokenOpen=dialog===id
  const setTokenOpen=(open:boolean)=>setDialog(open?id:'')
  const p = s.providers.find((row: any) => row.id === id)
  const busy = s.busy === id || p.state === "connecting", other = !!s.busy && s.busy !== id
  const name = t("cloud.name." + id)
  const inUse = s.backend === id
  const connected = p.state === "connected"
  const reconnect = p.state === "reconnect"
  const session = connected || reconnect
  const credentials = id === "mega" || id === "telegram"
  const botConnected=id==='telegram' && connected && p.method==='token'
  return <Dialog.Root open={tokenOpen} onOpenChange={open => { if (!busy) { setTokenOpen(open); if (open) cloud.clearError() } }}><section data-slot="cloud-card" data-provider={id} data-state={p.state} aria-labelledby={"cloudName-" + id} className="ml-provider-card">
    <div className="ml-provider-heading">
      <span className="ml-storage-detail-mark"><StorageMark provider={id} /></span>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><h3 id={"cloudName-" + id} className="text-sm leading-5 font-semibold">{name}</h3><StateLabel state={p.state} />
          {!credentials && !p.oauth && !connected ? <a href={CLOUD_GUIDE} target="_blank" rel="noopener noreferrer" title={t("cloud.oauthMissing")} className="inline-flex items-center gap-0.5 text-xs text-ring underline underline-offset-2 hover:text-foreground">{t("cloud.guide")}<ExternalLink aria-hidden="true" className="size-3" /></a> : null}</div>
        <p className="text-xs leading-[18px] text-muted-foreground">{t("cloud.folderText." + id)}</p>
        {reconnect&&s.error?.key!=='cloud.error.CLOUD_RECONNECT_REQUIRED' ? <p className="pt-1 text-xs leading-[18px] text-warning" role="status">{t("cloud.error.CLOUD_RECONNECT_REQUIRED")}</p> : null}
      </div>
      {connected?<div className="ml-provider-actions ml-provider-header-actions">
        {id==='telegram'?(onNavigate?<Button size="sm" variant="outline" data-slot="telegram-open-posting" onClick={()=>onNavigate('posting')}>{t('posting.openWorkspace')}<ArrowRight aria-hidden="true"/></Button>:null):inUse?<ActiveTarget/>:<ActivateTarget cloud={cloud} id={id} disabled={!!s.busy}/>}
      </div>:null}
      <div className={session?'ml-provider-session':'ml-provider-header-actions ml-provider-actions'} data-slot={session?'storage-session':'storage-connect'}>
        {session?<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-[18px] text-muted-foreground wrap-anywhere">
          {p.label?<span className="font-medium text-foreground"><AccountLabel value={p.label} masked={masked}/></span>:id==="yandex_disk"?<span>{t('cloud.emailUnavailable')}</span>:null}
          <span className="inline-flex items-center gap-1.5"><LockKeyhole aria-hidden="true" className="size-3.5 shrink-0"/>{t("cloud.method." + (p.method || "oauth"))}</span>
        </div>:null}
        <div className="ml-provider-actions">
          {busy && (p.state==="connecting" || ["CLOUD_CONNECT", "CLOUD_CONNECT_TOKEN", "CLOUD_CONNECT_MEGA", "CLOUD_CONNECT_TELEGRAM", "CLOUD_CONNECT_TELEGRAM_ACCOUNT", "CLOUD_CONNECT_TELEGRAM_PHONE", "CLOUD_CANCEL"].includes(s.busyAction))?<Button type="button" size="sm" variant="outline" disabled={s.busyAction==="CLOUD_CANCEL"} onClick={()=>void cloud.cancel(id)}>{t("cloud.cancelConnect")}</Button>:null}
          {id!=='mega'||!connected?<Dialog.Trigger asChild><Button type="button" size="sm" variant={!session && (id==='mega' || !credentials && !p.oauth)?'default':'outline'} disabled={busy || other} aria-controls={"cloudConnection-" + id}><KeyRound />{t(id==='telegram'?(botConnected?'cloud.telegram.add':'cloud.telegram.account.bot'):credentials?(reconnect?'cloud.reconnect':'cloud.signIn.'+id):'cloud.token.open')}</Button></Dialog.Trigger>:null}
          {id==='telegram'?<TelegramAccountDialog cloud={cloud} s={s} busy={busy} other={other} secondary={connected} switching={connected&&!botConnected} open={dialog==='telegram-account'} setOpen={open=>setDialog(open?'telegram-account':'')}/>:null}
          {!credentials && !connected && p.oauth?<Button type="button" size="sm" disabled={busy || other} aria-busy={busy} onClick={()=>void cloud.connect(id)}>
            {busy?<LoaderCircle className="motion-safe:animate-spin"/>:reconnect?<RefreshCw/>:<LogIn/>}{t(busy?'cloud.connecting':reconnect?'cloud.reconnect':'cloud.signIn.'+id)}</Button>:null}
          {session?<Button type="button" size="sm" variant="ghost" className="text-danger hover:bg-danger/10 hover:text-danger" disabled={busy || other} onClick={()=>void cloud.disconnect(id)}><Unplug/>{t("cloud.disconnect")}</Button>:null}
        </div>
      </div>
    </div>
    {id==='telegram'?<p role="status" aria-atomic="true" data-slot="telegram-logout-warning" className={s.telegramLogoutUnconfirmed?'mt-3 text-xs leading-5 text-warning':undefined}>
      {s.telegramLogoutUnconfirmed?t('cloud.telegram.logoutUnconfirmed'):null}
    </p>:null}
    {p.state==='not_configured'&&(id==='google_drive'||id==='yandex_disk')?<p data-slot="provider-setup-hint" className="mt-3 text-xs leading-5 text-muted-foreground">{t('cloud.setupHint.'+id)}</p>:null}
    {!connected && p.oauth && (id==='google_drive'||id==='yandex_disk')?<div className="mt-4"><StorageSetupGuide service={id}/></div>:null}
    {id === "telegram" && connected ? <div className="mt-4 space-y-3 border-t border-sub-edge pt-4" data-slot="telegram-options">
      <div className="grid items-end gap-3 @min-[26rem]:grid-cols-2"><ChannelChooser cloud={cloud} s={s} scope="storage" />
      <div className="flex min-w-0 flex-col items-start gap-1.5"><Label htmlFor="telegramDelivery" className="text-xs leading-4">{t('cloud.telegram.delivery')}</Label>
        <Segmented id="telegramDelivery" role="group" aria-label={t('cloud.telegram.delivery')} className="ml-sub flex min-h-9 min-w-0 max-w-full flex-wrap items-center gap-1 rounded-lg p-0.5">{['media','document'].map(value=><Button key={value} size="xs" variant="ghost" disabled={!!s.busy} aria-pressed={(p.delivery || 'document')===value} onClick={()=>void cloud.selectTelegramDelivery(value)}>{t('cloud.telegram.'+value)}</Button>)}</Segmented>
      </div>
      </div><div data-slot="telegram-format-rules" role="group" aria-label={t('cloud.telegram.delivery')} className="grid gap-2.5 @min-[30rem]:grid-cols-3">{['photo','video','document'].map(kind=><Button key={kind} type="button" variant="ghost" data-format-rule={kind} aria-pressed={(p.delivery==='media')===(kind!=='document')} data-selected={((p.delivery==='media')===(kind!=='document')) || undefined} disabled={!!s.busy} onClick={()=>void cloud.selectTelegramDelivery(kind==='document'?'document':'media')} className="ml-sub h-auto min-w-0 flex-col items-stretch gap-1.5 p-3 text-left font-normal whitespace-normal"><span className="flex flex-wrap items-center justify-between gap-1 text-xs font-semibold"><span data-slot="telegram-format-kind" className="text-ring">{t('cloud.telegram.rule.'+kind)}</span><span data-slot="telegram-format-limit">{t('cloud.telegram.rule.'+kind+'.limit')}</span></span><span className="text-xs leading-4 text-muted-foreground">{t('cloud.telegram.rule.'+kind+'.hint')}</span></Button>)}</div><p className="text-xs leading-[18px] text-muted-foreground">{t('cloud.telegram.deliveryHint')}</p>
    </div> : null}
    <ConnectionDialog cloud={cloud} s={s} id={id} busy={busy} title={t(id==='telegram'?(botConnected?'cloud.telegram.add':'cloud.telegram.account.bot'):credentials?'cloud.signIn.'+id:'cloud.token.label.'+id)} description={t(credentials ? id === "mega" ? "cloud.mega.help" : "cloud.telegram.help" : "cloud.token.hint")}>
      {id==='telegram'&&p.method==='session'&&session?<p className="mb-3 text-xs text-warning">{t('cloud.telegram.replaceSession')}</p>:null}
      {tokenOpen ? credentials ? <CredentialForm cloud={cloud} id={id} busy={busy} other={other} connected={id==='telegram'?botConnected:connected} errorKey={s.error?.key} setOpen={setTokenOpen} /> : <TokenForm cloud={cloud} id={id} busy={busy} other={other} setOpen={setTokenOpen} /> : null}
    </ConnectionDialog>
  </section></Dialog.Root>
}

/** The Storage section: this PC and the two cloud accounts, and which one new saves use. */
export function StoragePanel({ cloud, onNavigate, settings, preferences, queue, headerActions, active, children }: { cloud: CloudController | null; onNavigate?: (section: string) => void; settings?:SettingsController; preferences?:Record<string,any>|null; queue?:DownloadsViewState; headerActions?:ReactNode; active:boolean; children?:ReactNode }) {
  const { t } = useI18n()
  const [masked,setMasked]=useState(true)
  return <section data-slot="storage" className="space-y-4">
    <SectionHeader icon={<Cloud/>} title={t("tab.storage")} titleAddon={headerActions} description={t("section.storage")}><Button type="button" variant="outline" size="sm" data-slot="account-visibility" title={t('cloud.accountsHint')} onClick={()=>setMasked(v=>!v)}>{masked?<Eye/>:<EyeOff/>}{t(masked?'cloud.showAccounts':'cloud.hideAccounts')}</Button><span title={t("cloud.privacy")} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck aria-hidden="true" className="size-3.5 shrink-0 text-success" />{t("cloud.direct")}</span></SectionHeader>
    {cloud ? <StorageBody cloud={cloud} onNavigate={onNavigate} settings={settings} preferences={preferences} masked={masked} queue={queue} active={active}>{children}</StorageBody> : <><p role="status" className="text-sm text-muted-foreground">{t("cloud.loading")}</p>{children}</>}
  </section>
}
function StorageBody({ cloud, onNavigate, settings, preferences, masked, queue, active, children }: { cloud: CloudController; onNavigate?: (section: string) => void; settings?:SettingsController; preferences?:Record<string,any>|null; masked:boolean; queue?:DownloadsViewState; active:boolean; children?:ReactNode }) {
  const { t, plural, lang } = useI18n()
  const s: any = useStore(cloud.store)
  const [inspected,setInspected]=useState<string|null>(null)
  const [dialog,setDialog]=useState('')
  const vk=useVKAccount()
  useEffect(()=>setInspected(s.backend),[s.backend])
  const current=inspected || s.backend
  const local=settings&&preferences?settings.savedProfile({...preferences,saveBackend:'local'}):null
  const path=local&&settings?settings.preview(lang,{...settings.store.getState(),...local,profile:'local',directoryName:local.saveDirectoryId===settings.store.getState().saveDirectoryId?settings.store.getState().directoryName:t('saving.selectedFolder')}):null
  // Inspecting a service never routes a save or starts authentication.
  const option=(id:string)=>{
    const isVK=id==='vk',p=s.providers.find((row:any)=>row.id===id),figures=id!=='telegram'&&p?.state==='connected'&&capacityFresh(p.capacity)?capacityFigures(p.capacity):null
    const channel=id==='telegram'?p?.channels?.find((c:any)=>c.id===p.channel):null
    const active=s.backend===id
    const state=isVK?vk.value.state:p?.state || 'disconnected'
    const accountLabel=isVK?vk.value.label:p?.label
    return <div key={id} data-slot="storage-option" data-provider={id} data-inspected={current===id || undefined} data-active={s.backend===id || undefined} className="ml-storage-option">
      <button type="button" id={'storageInspect-'+id} data-slot="storage-inspect" aria-controls={'storageDetail-'+id} aria-expanded={current===id} onClick={()=>setInspected(id)}>
        <span className="ml-storage-option-mark"><StorageMark provider={id}/></span>
        <span className="min-w-0 space-y-1">
          <span data-slot="storage-option-title" className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <strong className="text-sm font-semibold">{t(isVK?'posting.vk.name':'cloud.name.'+id)}</strong>{id!=='local'?<StateLabel state={state}/>:null}{active?<ActiveTarget/>:null}
            {figures?<span data-slot="storage-option-capacity" className="rounded-full bg-success/10 px-1.5 py-0.5 text-[11px] font-medium text-success tabular-nums">{t('cloud.capacity.freeShort',{free:formatCapacity(figures.free,lang)})}</span>:null}
          </span>
          {(!isVK||state==='connected')?<span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground wrap-anywhere">
            {isVK?t('posting.vk.destinations',{n:vk.value.channels.length}):id==='local' && local?.saveDirectoryId?t('saving.selectedFolder'):channel?.label || t('cloud.storage.location.'+id)}
            {accountLabel?<AccountLabel value={accountLabel} masked={masked}/>:null}
          </span>:null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" data-slot="storage-option-state"/>
      </button>
    </div>
  }
  if (s.status === "loading") return <><p role="status" data-slot="storage-loading" className="text-sm text-muted-foreground">{t("cloud.loading")}</p>{children}</>
  if (s.status === "error") return <><Alert variant="destructive" role="alert"><AlertDescription className="flex flex-wrap items-center gap-3"><span>{t("cloud.loadFailed")}</span><Button type="button" size="sm" variant="outline" onClick={() => void cloud.load()}><RefreshCw />{t("cloud.retry")}</Button><Button type="button" size="sm" variant="outline" disabled={!!s.busy} onClick={() => void cloud.select("local")}><Monitor />{t("cloud.usePc")}</Button></AlertDescription></Alert>{children}</>
  return <>

    <div className="ml-storage-workspace" data-slot="storage-workspace">
      <div className="min-w-0 space-y-4">
        <Panel className="min-w-0" slot="storage-primary"><h3 className="ml-storage-group-title"><Monitor aria-hidden="true" className="size-4"/>{t('cloud.localAndChannels')}</h3><div>{['local','telegram','vk'].map(option)}</div></Panel>
        <Panel className="min-w-0" slot="storage-clouds"><h3 className="ml-storage-group-title"><Cloud aria-hidden="true" className="size-4"/>{t('cloud.integrations')}</h3><div>{CLOUD_PROVIDERS.filter((id:string)=>id!=='telegram').map(option)}</div></Panel>
      </div>
      <div className="grid min-w-0 gap-4"><div className="ml-storage-inspector ml-surface @container min-w-0" data-slot="storage-inspector" data-provider={current}>
        {current==='vk'?<VKAccount account={vk} masked={masked}/>:null}
        <section id="storageDetail-local" hidden={current!=='local'} data-slot="cloud-pc" data-state="connected" aria-labelledby="cloudName-local" className="px-4 py-4 sm:px-5">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 @min-[47rem]:grid-cols-[auto_minmax(0,1fr)_auto]">
            <span className="ml-storage-detail-mark"><Monitor/></span>
            <div className="min-w-0 space-y-2"><h3 id="cloudName-local" className="text-lg font-semibold">{t('cloud.name.local')}</h3><p className="text-sm leading-5 text-muted-foreground">{t('cloud.pc.text')}</p></div>
            <div className="ml-provider-actions col-start-2 @min-[47rem]:col-start-auto @min-[47rem]:justify-end">
              {s.backend==='local'?<ActiveTarget/>:<ActivateTarget cloud={cloud} id="local" disabled={!!s.busy}/>}
              {onNavigate?<Button type="button" size="sm" variant="outline" onClick={()=>onNavigate('saving')}>{t('cloud.configureFolder')}<ArrowRight/></Button>:null}
            </div>
          </div>
          <div data-slot="storage-local-facts" className="mt-4 grid gap-2.5 @min-[32rem]:grid-cols-3">{[
            [Monitor,'cloud.pc.location',local?local.saveDirectoryId?t('saving.selectedFolder'):t('cloud.pc.default'):preferences===undefined?t('settings.loading'):'—','cloud.pc.sizeHint'],
            [Folder,'cloud.pc.layout',t('cloud.pc.layoutValue'),'cloud.pc.layoutHint'],
            [Cloud,'cloud.pc.connected',[
              plural('count.cloud',s.providers.filter((p:any)=>p.id!=='telegram'&&p.state==='connected').length),
              plural('count.channel',s.providers.find((p:any)=>p.id==='telegram'&&p.state==='connected')?.channels?.length || 0),
              ...(vk.value.state==='connected'?[t('posting.vk.destinations',{n:vk.value.channels.length})]:[]),
            ].join(' · '),'cloud.pc.connectedHint'],
          ].map(([Icon,label,value,hint])=>{const Mark=Icon as typeof Monitor;return <div key={label as string} className="ml-sub min-w-0 space-y-1.5 rounded-xl p-3"><Mark className="size-4 text-ring" aria-hidden="true"/><h4 className="text-xs font-semibold">{t(label as string)}</h4><p className="text-xs leading-5">{value as string}</p><p className="text-xs leading-4 text-muted-foreground">{t(hint as string)}</p></div>})}</div>
          {settings?<div data-slot="storage-local-path" className="ml-sub mt-3 space-y-2 rounded-xl p-3"><h4 className="text-xs font-semibold text-muted-foreground">{t('cloud.pc.path')}</h4>{path&&!path.error?<><span className="sr-only">{path.text}</span><PathCrumbs text={path.text} kinds={path.kinds} tokens={path.tokens} prefix="storage"/></>:active?<p className={cn('text-xs wrap-anywhere',path?.error&&'text-danger')}>{path?.text||t(preferences===undefined?'settings.loading':'settings.error.load')}</p>:null}</div>:null}
          <div className="mt-4"><StorageSetupGuide service="local"/></div>
        </section>
        {CLOUD_PROVIDERS.map((id:string)=><div key={id} id={'storageDetail-'+id} hidden={current!==id}><ProviderCard cloud={cloud} s={s} id={id} masked={masked} dialog={dialog} setDialog={setDialog} onNavigate={onNavigate}/></div>)}
      </div>
      <StorageQuotas cloud={cloud} s={s} queue={queue} inspected={current}/>
      {children}
      </div>
    </div>
    {active&&!dialog?<ErrorLine cloud={cloud} s={s} />:null}
    {!usable(s, s.backend) ? <div data-slot="destination-unusable" role="status" className="flex flex-wrap items-center gap-2 text-xs text-warning"><TriangleAlert className="size-3.5" />{t("cloud.needsConnect", { name: t("cloud.name." + s.backend), state: t("cloud.state." + (s.providers.find((p: any) => p.id === s.backend)?.state || "disconnected")) })}<Button type="button" size="sm" variant="outline" disabled={!!s.busy} onClick={() => void cloud.select("local")}>{t("cloud.usePc")}</Button></div> : null}
  </>
}
