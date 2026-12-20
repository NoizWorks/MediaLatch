import {ChevronRight,FileImage,Folder,UserRound} from "lucide-react"
import {FileName} from "@/components/app/file-name"
import {SITE_MARKS,SiteMark} from "@/components/app/site-mark"
import {useI18n} from "@/hooks/use-i18n"
import {cn} from "@/lib/utils"

const SITE_SEGMENT = new Set(SITE_MARKS)

/** The example path is display only; Saving may link its subfolder/author chips back to their controls. */
export function PathCrumbs({ text, prefix="path", subfolders, kinds, tokens, onActivate }: { text:string;prefix?:string;subfolders?:number;kinds?:string[];tokens?:(string|undefined)[];onActivate?:(kind:string,part:string)=>void }) {
  const {t}=useI18n()
  const parts = text.split("/").filter(Boolean)
  return (
    <span aria-hidden={onActivate?undefined:true} data-slot={`${prefix}-crumbs`} className={cn("flex flex-wrap items-center gap-x-1",prefix==='storage'?"gap-y-2":"gap-y-1.5")}>
      {parts.map((part, i) => {
        const user = part.startsWith("@"), last = i === parts.length - 1, site = i > 0 && !last && SITE_SEGMENT.has(part.toLowerCase())
        const kind = kinds?.[i] ?? (subfolders === undefined ? undefined : last ? "file" : i === 0 ? "root" : i <= subfolders ? "subfolder" : "layout")
        const token = tokens?.[i] ?? kind
        const target=kind==='subfolder'?'subfolder':kind==='author'?'author':''
        const Crumb=onActivate&&target?'button':'span'
        return (
          <span key={i + ":" + part} data-slot="crumb-step" className="flex min-w-0 items-center gap-1">
            <Crumb type={Crumb==='button'?'button':undefined} onClick={Crumb==='button'?()=>onActivate?.(kind || '',part):undefined} data-target={target || undefined} title={Crumb==='button'?t(target==='author'?'saving.authorFolders':'saving.folderLabel'):undefined} data-slot={`${prefix}-crumb`} data-output-kind={kind} data-output-token={token} className={cn("ml-sub inline-flex max-w-full items-center gap-1.5 rounded-lg leading-5 wrap-anywhere",prefix==='overview'?"px-2 py-0.5 text-xs":"px-2.5 py-1 text-[13px]", (user || site) && "ml-selected font-medium", last && "border-success/40 text-success",Crumb==='button'&&'hover:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring')}>
              {user ? <UserRound className="size-3.5 shrink-0 text-ring" /> : site ? <SiteMark site={part.toLowerCase()} className="size-3.5 shrink-0" /> : last ? <FileImage className="size-3.5 shrink-0" /> : <Folder className={cn("size-3.5 shrink-0", !kind && "text-warning")} />}
              {prefix==='overview'&&last?<FileName name={part}/>:<span className="min-w-0 wrap-anywhere">{part}</span>}
            </Crumb>
            {!last ? subfolders === undefined ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" /> : <span className="px-0.5 text-muted-foreground" aria-hidden="true">/</span> : null}
          </span>
        )
      })}
    </span>
  )
}
