import {Info} from "lucide-react"
import {authorProfileUrl} from "@/core/present.js"
import {getEnv} from "@/lib/env"
import {useI18n} from "@/hooks/use-i18n"

/** Author identity stays separate from its display name and the post's sharing host. */
export function AuthorLink({site,author,label,explainWarning=false}:{site:string;author?:unknown;label?:string;explainWarning?:boolean}) {
  const {FB}=getEnv(),{t}=useI18n()
  const text=label ?? FB.authorLabel(site,author)
  if(!text)return null
  const href=authorProfileUrl(FB,site,author)
  const account=FB.safeAuthor(site,author)
  const stable=!!account && (site==='pixiv' || ((site==='x' || site==='vk') && !!account.userId))
  const purpose=t('author.openProfile',{author:text})+(stable?'':' — '+t('author.renameWarning'))
  return href?<><a data-slot="author-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={purpose} title={purpose} data-profile-stable={stable?'true':'false'} className="rounded-sm text-ring underline decoration-ring/35 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{text}{explainWarning&&!stable?<Info aria-hidden="true" className="ml-0.5 inline size-2.5 align-[-1px] text-muted-foreground"/>:null}</a>{explainWarning&&!stable?<span data-slot="file-info-author-warning" className="mt-1 block text-[11px] font-normal text-muted-foreground">{t('author.renameWarning')}</span>:null}</>:<span>{text}</span>
}
