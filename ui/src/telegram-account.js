// Loaded only by the extension offscreen document. The SDK never owns persistent storage.
import { InputMedia, Long, MemoryStorage, MtPeerNotFoundError, TelegramClient, WebCryptoProvider, networkMiddlewares, toggleChannelIdMark } from '@mtcute/web'
import { thtml } from '@mtcute/html-parser'
import wasm from '@mtcute/wasm/mtcute.wasm?url'
import { encodeQR } from 'qr'

const login = new Map()
const publicationAge = 14 * 24 * 60 * 60 * 1000
const publicationCoverBytes = 192 * 1024
const idle = {stage:'waiting'}
const finishing = {stage:'finishing'}
const phoneDelivery = new Map([['app','app'],['sms','sms'],['email','email'],['call','call'],['sms_word','sms_text'],['sms_phrase','sms_text']])
const publishMethods = new Set(['messages.sendMessage','messages.sendMedia','messages.sendMultiMedia'])
// A failed send may already be visible in the channel. Preserve SDK retries for reads and staging.
const unlessPublishing = middleware => (ctx,next) => publishMethods.has(ctx.request._) ? next(ctx) : middleware(ctx,next)
const client = ({apiId,apiHash},updates=false) => new TelegramClient({
  apiId,apiHash,storage:new MemoryStorage(),crypto:new WebCryptoProvider({wasmInput:wasm}),
  disableUpdates:!updates,skipConversationUpdates:true,logLevel:0,
  initConnectionOptions:{deviceModel:'MediaLatch',systemVersion:'Chromium'},
  network:{middlewares:[networkMiddlewares.mediaThrottle(),unlessPublishing(networkMiddlewares.floodWaiter({})),unlessPublishing(networkMiddlewares.internalErrorsHandler({}))]},
})

function safeError(error,signal){
  if(signal?.aborted)return Error(signal.reason?.message==='CLOUD_CONNECT_TIMEOUT'?'CLOUD_CONNECT_TIMEOUT':'CLOUD_CONNECT_CANCELLED')
  if (/^[A-Z][A-Z0-9_]{1,47}$/.test(error?.message || '') && /^(CLOUD_|POST_)/.test(error.message))return Error(error.message)
  const code=error?.text
  if(['AUTH_KEY_UNREGISTERED','AUTH_KEY_INVALID','SESSION_REVOKED','SESSION_EXPIRED','USER_DEACTIVATED'].includes(code))return Error('CLOUD_RECONNECT_REQUIRED')
  if(['CHAT_ADMIN_REQUIRED','CHAT_WRITE_FORBIDDEN','CHANNEL_PRIVATE','USER_BANNED_IN_CHANNEL'].includes(code))return Error('CLOUD_CHANNEL_DENIED')
  if(['API_ID_INVALID','API_ID_PUBLISHED_FLOOD'].includes(code))return Error('CLOUD_TELEGRAM_API_INVALID')
  if(code==='PHONE_NUMBER_INVALID')return Error('CLOUD_TELEGRAM_PHONE_INVALID')
  if(['PHONE_NUMBER_UNOCCUPIED','PHONE_NUMBER_BANNED','UPDATE_APP_TO_LOGIN','SEND_CODE_UNAVAILABLE'].includes(code))return Error('CLOUD_TELEGRAM_PHONE_UNSUPPORTED')
  if(['PHONE_CODE_EXPIRED','PHONE_CODE_HASH_INVALID'].includes(code))return Error('CLOUD_TELEGRAM_CODE_EXPIRED')
  if(typeof code==='string' && /^(FLOOD_|SLOWMODE_|PHONE_NUMBER_FLOOD$|PHONE_PASSWORD_FLOOD$)/.test(code))return Error('CLOUD_RATE_LIMIT')
  return Error('CLOUD_UNAVAILABLE')
}

const canPublishTo = peer => peer.raw._==='channel' && peer.raw.broadcast && !peer.raw.left && (peer.raw.creator || peer.raw.adminRights?.postMessages)

async function* writableChannels(tg,signal){
  for await(const {peer} of tg.iterDialogs({archived:'keep'})){
    signal.throwIfAborted()
    if(canPublishTo(peer)){
      yield {peer,channel:{id:String(peer.id),label:peer.title.slice(0,128),username:peer.username}}
    }
  }
}
async function listChannels(tg,signal){
  const result=new Map()
  for await(const {channel} of writableChannels(tg,signal)){
    result.set(channel.id,channel)
  }
  return [...result.values()]
}

async function writablePeer(tg,signal,channelId){
  for await(const {peer,channel} of writableChannels(tg,signal)){
    if(channel.id===channelId)return peer.inputPeer
  }
  throw Error('CLOUD_CHANNEL_DENIED')
}

async function publicationPeer(tg,signal,channel,peerHash){
  const channelId=toggleChannelIdMark(Number(channel))
  if(peerHash && Number.isSafeInteger(channelId) && channelId>0 && String(toggleChannelIdMark(channelId))===channel){
    const accessHash=Long.fromString(peerHash)
    let chat
    try{chat=await tg.getChat({_:'inputPeerChannel',channelId,accessHash})}
    catch(error){
      if(!(error instanceof MtPeerNotFoundError) && !['CHANNEL_INVALID','PEER_ID_INVALID'].includes(error?.text))throw error
    }
    signal.throwIfAborted()
    if(chat){
      if(String(chat.id)!==channel || !canPublishTo(chat))throw Error('CLOUD_CHANNEL_DENIED')
      return chat.inputPeer
    }
  }
  return writablePeer(tg,signal,channel)
}

async function listScheduled(tg,signal,channelId){
  const peer=await writablePeer(tg,signal,channelId)
  const messages=await tg.getAllScheduledMessages(peer)
  signal.throwIfAborted()
  const posts=new Map()
  for(const message of messages){
    const {id,isScheduled,date,groupedIdUnique}=message
    const at=date?.getTime()
    if(!isScheduled || String(message.chat.id)!==channelId || !Number.isSafeInteger(id) || id<1 || !Number.isSafeInteger(at) || at<1)throw Error('CLOUD_PROTOCOL')
    const key=groupedIdUnique?`album:${groupedIdUnique}:${at}`:`message:${id}`
    const text=(message.text || '').replace(/\s+/g,' ').trim().slice(0,160)
    const existing=posts.get(key)
    if(existing){
      existing.id=Math.min(existing.id,id)
      if(!existing.text)existing.text=text
    }else posts.set(key,{id,at,text})
  }
  return [...posts.values()].sort((a,b)=>a.at-b.at || a.id-b.id)
}

function thumbnailData(bytes){
  if(!ArrayBuffer.isView(bytes) || bytes.length>publicationCoverBytes || bytes[0]!==255 || bytes[1]!==216 || bytes[2]!==255)return ''
  let binary=''
  for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return 'data:image/jpeg;base64,'+btoa(binary)
}

function publicationThumbnails(message){
  try{
    const media=message.media
    if(!media || media.hasSpoiler || message.raw.media?.spoiler || media.ttlSeconds || message.raw.media?.ttlSeconds)return []
    const sizes=media.thumbnails || media.photo?.thumbnails || []
    return sizes.filter(s=>!s.isVideo && ['m','a','b','c','d','x','y','w'].includes(s.type) && s.width>=160 && s.height>=100 &&
      Number.isSafeInteger(s.fileSize) && s.fileSize>0 && s.fileSize<=publicationCoverBytes).sort((a,b)=>b.width*b.height-a.width*a.height)
  }catch{return []}
}

async function publicationCovers(tg,signal,messages,channel,scheduled,coverIds){
  const allowed=new Set(coverIds)
  const cutoff=Date.now()-publicationAge
  const pending=messages.filter(message=>message?.raw._==='message' && allowed.has(message.id) && String(message.chat.id)===channel &&
    message.isScheduled===scheduled && (scheduled || message.date.getTime()>=cutoff))
  const items=[]
  if(pending.length){
    const budget=AbortSignal.any([signal,AbortSignal.timeout(10000)])
    let done
    const deadline=new Promise(resolve=>{done=resolve;budget.addEventListener('abort',done,{once:true})})
    let next=0
    const load=async()=>{
      while(next<pending.length && !budget.aborted){
        const message=pending[next++]
        for(const size of publicationThumbnails(message)){
          if(budget.aborted)break
          try{
            const image=thumbnailData(await tg.downloadAsBuffer(size,{abortSignal:budget}))
            if(image && !budget.aborted){items.push({coverId:message.id,image});break}
          }catch{}
        }
      }
    }
    try{await Promise.race([Promise.all(pending.slice(0,4).map(load)),deadline])}finally{budget.removeEventListener('abort',done)}
  }
  signal.throwIfAborted()
  return items
}

async function publicationPage(tg,signal,{channel,scheduled,offset,peerHash,coverIds}){
  const peer=await publicationPeer(tg,signal,channel,peerHash),limit=16
  if(coverIds){
    const messages=scheduled?await tg.getScheduledMessages(peer,coverIds):await tg.getMessages(peer,coverIds)
    const items=await publicationCovers(tg,signal,messages,channel,scheduled,coverIds)
    return {items,next:null,peerHash:peer.accessHash.toString()}
  }
  const messages=scheduled?await tg.getAllScheduledMessages(peer):await tg.getHistory(peer,{limit,offset:{id:offset,date:0}})
  signal.throwIfAborted()
  const groups=new Map(),cutoff=Date.now()-publicationAge
  let agedOut=false
  for(const message of messages){
    if(message.raw._!=='message' || !Number.isSafeInteger(message.id) || message.id<1)continue
    const at=message.date.getTime()
    if(String(message.chat.id)!==channel || message.isScheduled!==scheduled || !Number.isSafeInteger(at) || at<1)throw Error('CLOUD_PROTOCOL')
    if(!scheduled && at<cutoff){agedOut=true;break}
    const key=message.groupedIdUnique?'album:'+message.groupedIdUnique:'post:'+message.id
    const text=typeof message.text==='string'?message.text.slice(0,4096):''
    const existing=groups.get(key)
    const coverId=existing?.coverId ?? (publicationThumbnails(message).length?message.id:undefined)
    if(existing){if(!existing.text)existing.text=text;existing.coverId=coverId;continue}
    const link=scheduled?'':message.link
    const url=/^https:\/\/t\.me\/(?:[\w]{1,64}|c\/\d{1,16})\/\d{1,12}$/.test(link)?link:''
    groups.set(key,{key,at,text,url,coverId,image:''})
  }
  const all=[...groups.values()]
  if(scheduled)all.sort((a,b)=>a.at-b.at)
  const posts=scheduled?all.slice(offset,offset+limit):all
  const next=scheduled?(offset+limit<all.length?offset+limit:null):!agedOut&&Number.isSafeInteger(messages.next?.id)&&messages.next.id>0&&(offset===0||messages.next.id<offset)?messages.next.id:null
  return {items:posts,next,peerHash:peer.accessHash.toString()}
}

function receive(attempt,kind,state){
  const {signal}=attempt.control
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    attempt.state=state
    const abort=()=>{attempt.submit=null;reject(signal.reason)}
    signal.addEventListener('abort',abort,{once:true})
    attempt.submit={kind,accept(value,nextState=finishing){
      signal.removeEventListener('abort',abort)
      attempt.state=nextState
      attempt.submit=null
      resolve(value)
    }}
  })
}

async function signInPhone(tg,attempt,phone){
  const abortSignal=attempt.control.signal
  let sent=await tg.sendCode({phone,abortSignal}),resendAt
  let invalid=false
  for(;;){
    if(!('phoneCodeHash' in sent))return sent
    const delivery=phoneDelivery.get(sent.type)
    if(!delivery)throw Error('CLOUD_TELEGRAM_PHONE_UNSUPPORTED')
    if(resendAt===undefined && phoneDelivery.has(sent.nextType))resendAt=Date.now()+sent.timeout*1000
    const phoneCode=await receive(attempt,'code',{stage:invalid?'invalid_code':'code',delivery,...(resendAt===undefined?{}:{resendAt})})
    if(phoneCode===undefined){
      sent=await tg.resendCode({phone,phoneCodeHash:sent.phoneCodeHash,abortSignal})
      resendAt=undefined
      invalid=false
      continue
    }
    try{return await tg.signIn({phone,phoneCodeHash:sent.phoneCodeHash,phoneCode,abortSignal})}
    catch(error){
      if(error?.text==='SESSION_PASSWORD_NEEDED')break
      if(!['PHONE_CODE_INVALID','PHONE_CODE_EMPTY'].includes(error?.text))throw error
      invalid=true
    }
  }
  invalid=false
  for(;;){
    const password=await receive(attempt,'password',{stage:invalid?'invalid_password':'password'})
    try{return await tg.checkPassword({password,abortSignal})}
    catch(error){if(error?.text!=='PASSWORD_HASH_INVALID')throw error;invalid=true}
  }
}

async function signIn({id,apiId,apiHash,phone},byPhone){
  if(login.size)throw Error('CLOUD_BUSY')
  if(!byPhone && phone!==undefined)throw Error('CLOUD_TELEGRAM_PHONE_RELOAD')
  if(byPhone && (typeof phone!=='string' || !/^\+[1-9][0-9]{6,14}$/.test(phone)))throw Error('CLOUD_TELEGRAM_PHONE_INVALID')
  const tg=client({apiId,apiHash},!byPhone),control=new AbortController()
  const attempt={control,state:idle,submit:null}
  login.set(id,attempt)
  const {signal}=control
  const timeout=setTimeout(()=>control.abort(Error('CLOUD_CONNECT_TIMEOUT')),180000)
  let who,completed=false
  try{
    let invalid=false
    who=await (byPhone?signInPhone(tg,attempt,phone):tg.signInQr({
      abortSignal:signal,
      onUrlUpdated:(url,expires)=>{attempt.state={stage:'qr',qr:encodeQR(url,'data-url',{scale:5}),expiresAt:expires.getTime()}},
      onQrScanned:()=>{attempt.state=finishing},
      invalidPasswordCallback:()=>{invalid=true},
      password:()=>receive(attempt,'password',{stage:invalid?'invalid_password':'password'}),
    }))
    attempt.state=finishing
    const channels=await listChannels(tg,signal)
    const token=JSON.stringify({apiId,apiHash,session:await tg.exportSession()})
    signal.throwIfAborted()
    completed=true
    return {id:String(who.id),label:(who.username?'@'+who.username:who.displayName).slice(0,128),token,channels}
  }catch(error){throw safeError(error,signal)}
  finally{
    clearTimeout(timeout)
    login.delete(id)
    if(who && !completed){
      const timeout=AbortSignal.timeout(1500)
      await tg.call({_: 'auth.logOut'},{abortSignal:timeout}).catch(()=>{})
    }
    await tg.destroy().catch(()=>{})
  }
}

async function withSession(input,run,outerSignal,ms=30000){
  let tg
  const timeout=AbortSignal.timeout(ms),signal=outerSignal?AbortSignal.any([outerSignal,timeout]):timeout
  try{
    const session=JSON.parse(input.token)
    if(!Number.isSafeInteger(session.apiId) || session.apiId<1 || !/^[a-f0-9]{32}$/.test(session.apiHash) || typeof session.session!=='string')throw Error('CLOUD_RECONNECT_REQUIRED')
    signal.throwIfAborted()
    tg=client(session)
    const abort=()=>void tg.destroy().catch(()=>{})
    signal.addEventListener('abort',abort,{once:true})
    try{
      await tg.importSession(session.session)
      const who=await tg.getMe()
      if(String(who.id)!==input.account || who.isBot)throw Error('CLOUD_ACCOUNT_CHANGED')
      signal.throwIfAborted()
      return await run(tg,signal,who)
    }finally{signal.removeEventListener('abort',abort)}
  }catch(error){throw Object.assign(safeError(error,outerSignal),error?.notSent===true?{notSent:true}:{})}
  finally{await tg?.destroy().catch(()=>{})}
}

export async function request(operation,input){
  if(operation==='login' || operation==='login-phone')return signIn(input,operation==='login-phone')
  const attempt=login.get(input.id)
  if(operation==='status')return attempt?.state || idle
  if(operation==='cancel'){attempt?.control.abort();return}
  if(operation==='resend'){
    const state=attempt?.state
    if(attempt?.submit?.kind!=='code' || attempt.control.signal.aborted || !Number.isSafeInteger(state.resendAt) || Date.now()<state.resendAt)throw Error('CLOUD_LOGIN_INVALID')
    attempt.submit.accept(undefined,{stage:'resending',delivery:state.delivery})
    return
  }
  if(operation==='password' || operation==='code'){
    if(attempt?.submit?.kind!==operation || attempt.control.signal.aborted)throw Error('CLOUD_LOGIN_INVALID')
    attempt.submit.accept(input[operation])
    return
  }
  if(operation==='channels')return withSession(input,async(tg,signal,who)=>({id:String(who.id),channels:await listChannels(tg,signal)}))
  if(operation==='scheduled')return withSession(input,(tg,signal)=>listScheduled(tg,signal,input.channel))
  if(operation==='history')return withSession(input,(tg,signal)=>publicationPage(tg,signal,input))
  if(operation==='logout')return withSession(input,async(tg,signal)=>{
    const result=await tg.call({_:'auth.logOut'},{abortSignal:signal})
    return result?._==='auth.loggedOut'
  },undefined,5000)
  throw Error('CLOUD_PROTOCOL')
}

export async function publish(input){
  const {files,text,options,root,delivery,before,signal}=input
  const schedule=options.publishDate
  // Telegram can send immediately within 10 seconds of the requested time.
  const remaining=()=>schedule*1000-Date.now()-15000
  if(schedule!==undefined&&(!Number.isSafeInteger(schedule)||remaining()<=0))throw Error('POST_SCHEDULE_INVALID')
  if(options.button)throw Error('POST_BUTTON_ACCOUNT')
  if(files.length>10 || !files.length && !text)throw Error('POST_INVALID')
  if(files.some(f=>!(f.blob instanceof Blob) || !f.blob.size || f.blob.size>50000000))throw Error('CLOUD_FILE_TOO_LARGE')
  return withSession(input,async(tg,abortSignal)=>{
    const target=await writablePeer(tg,abortSignal,root)
    const caption=typeof options.html==='string'?thtml(options.html):text
    const params={silent:options.silent===true,abortSignal}
    const kinds=files.map(f=>delivery!=='media'?'document':f.mime==='video/mp4'?'video':
      ['image/jpeg','image/png'].includes(f.mime) && f.blob.size<=10000000?'photo':f.mime==='image/gif' && files.length===1?'animation':'document')
    if(files.length>1 && kinds.includes('document'))kinds.fill('document')
    const captionAbove=files.length>0&&!!text&&options.captionAbove===true&&kinds[0]!=='document'
    const media=files.map((file,i)=>InputMedia[kinds[i]](new File([file.blob],file.name,{type:file.mime}),{
      ...(i===0?{caption}:{}),
      ...(kinds[i]==='video'?{supportsStreaming:true}:{}),
      ...(kinds[i]==='video' || kinds[i]==='photo'?{spoiler:options.spoiler===true}:{}),
    }))
    // Upload bytes before recording the durable barrier for the actual Telegram post.
    for(const m of media)m.file=await tg.uploadFile({file:m.file,abortSignal})
    const preview=options.linkPreview
    if(!files.length && preview?.url && !preview.is_disabled)media.push({type:'webpage',url:preview.url,size:preview.prefer_large_media?'large':'small',caption})
    abortSignal.throwIfAborted()
    if(schedule!==undefined&&remaining()<=0)throw Error('POST_SCHEDULE_INVALID')
    await before()
    if(abortSignal.aborted)throw Object.assign(Error('CLOUD_CANCELLED'),{notSent:true})
    if(schedule!==undefined){
      const budget=remaining()
      if(budget<=0)throw Object.assign(Error('POST_SCHEDULE_INVALID'),{notSent:true})
      params.schedule=new Date(schedule*1000)
      if(budget<240000)params.abortSignal=AbortSignal.any([abortSignal,AbortSignal.timeout(budget)])
    }
    let messages
    try{
      messages=media.length>1?await tg.sendMediaGroup(target,media,{...params,...captionAbove?{invertMedia:true}:{}}):[
        media.length?await tg.sendMedia(target,media[0],{...params,invert:captionAbove||!files.length&&preview?.show_above_text===true}):
          await tg.sendText(target,caption,{...params,disableWebPreview:preview?.is_disabled ?? options.hideLinkPreview!==false}),
      ]
    }catch(error){
      if(schedule!==undefined&&error?.text==='SCHEDULE_TOO_MUCH')throw Object.assign(Error('POST_TELEGRAM_SCHEDULE_FULL'),{notSent:true})
      if(schedule!==undefined&&error?.text==='SCHEDULE_DATE_TOO_LATE')throw Object.assign(Error('POST_SCHEDULE_INVALID'),{notSent:true})
      throw error
    }
    const ids=messages.map(message=>message.id)
    if(messages.length!==Math.max(files.length,1) || messages.some(message=>String(message.chat.id)!==root) ||
      schedule!==undefined&&messages.some(message=>!message.isScheduled||message.date.getTime()!==schedule*1000) ||
      files.length>1 && (!messages[0].groupedIdUnique || messages.some(message=>message.groupedIdUnique!==messages[0].groupedIdUnique)) ||
      files.some((file,i)=>kinds[i]==='document' && (messages[i].media?.fileName!==file.name || messages[i].media?.fileSize!==file.blob.size)) ||
      ids.some(id=>!Number.isSafeInteger(id) || id<=0) || new Set(ids).size!==ids.length)throw Error('CLOUD_PROTOCOL')
    return ids
  },signal,240000)
}
