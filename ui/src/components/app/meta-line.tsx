import { isMotionReduced, MOTION_CHANGE } from "@/core/motion.js"
import {useLayoutEffect,useRef,useState} from "react"
import {AuthorLink} from "@/components/app/author-link"
import {StorageMark} from "@/components/app/storage-mark"

/** The small success accent beside the localized "Saved" text: decorative, the text itself says Saved. `pop` is read once at mount
 * (the list saw this file finish). Hidden/reduced-motion completions and cancelled pops are consumed too, so showing the
 * list again never replays old feedback. */
export function SavedDot({ pop = false, transient = false }: { pop?: boolean; transient?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [fresh, setFresh] = useState(pop)
  useLayoutEffect(() => {
    const node = ref.current
    if (!fresh || !node) return
    const clear = () => setFresh(false)
    const doc = node.ownerDocument
    if (node.ownerDocument.hidden || node.closest('[hidden], [inert]') || isMotionReduced(doc)) { clear(); return }
    node.addEventListener('animationcancel', clear)
    node.ownerDocument.addEventListener('visibilitychange', clear)
    doc.addEventListener(MOTION_CHANGE, clear)
    return () => { node.removeEventListener('animationcancel', clear); node.ownerDocument.removeEventListener('visibilitychange', clear); doc.removeEventListener(MOTION_CHANGE, clear) }
  }) // Parent visibility can change before CSS starts (and therefore without animationcancel).
  return transient && !fresh ? null : <span ref={ref} data-slot="saved-dot" data-pop={fresh ? "true" : undefined} onAnimationEnd={() => setFresh(false)} aria-hidden="true" className="mr-1.5 inline-block size-1.5 shrink-0 rounded-full bg-success align-middle" />
}

/**
 * Completed-file metadata on one line: Saved · author · size. Status and size keep their width, the author takes the
 * remaining space with an ellipsis, and a missing field leaves no separator. The full author stays in the row's text and title.
 * The author pill uses spacing; plain author and size fields keep their leading " · ".
 * A compact (pill) row saved to a cloud shows the provider mark and a short label instead of the long "Saved to <provider>" text, which
 * stays in the row for assistive technology, copy and search; the author pill keeps a readable minimum width.
 */
export function MetaLine({ status, author, size, dimensions, pill=false, site="", authorData, pop, cloud, short, quietStatus=false }: { pill?:boolean;status: string; author?: string; size?: string; dimensions?: string; site?:string; authorData?:unknown; pop?:boolean; cloud?:string; short?:string; quietStatus?:boolean }) {
  const compactCloud = pill && !!cloud
  return (
    <span data-slot="meta-line" data-cloud={compactCloud ? cloud : undefined} title={compactCloud ? status : undefined} className="flex min-w-0 items-center whitespace-nowrap">
      {!quietStatus || pop!==undefined ? <SavedDot pop={pop} transient={quietStatus} /> : null}
      {quietStatus?<span className="sr-only">{status}{' '}</span>:null}
      {compactCloud ? <>
        <span data-slot="meta-cloud" aria-hidden="true" className="mr-1 inline-flex shrink-0 items-center [&_img]:size-3.5 [&_svg]:size-3.5"><StorageMark provider={cloud!} /></span>
        {short && !quietStatus ? <span aria-hidden="true" className="shrink-0">{short}</span> : null}
        {quietStatus?null:<span className="sr-only">{status}</span>}
      </> : quietStatus?null:<span className="shrink-0">{status}</span>}
      {author && pill && !quietStatus ? " " : null}
      {author ? <span data-slot="meta-author" title={author} className={pill?"ml-1 min-w-14 max-w-[11rem] shrink overflow-hidden text-ellipsis whitespace-pre rounded-[5px] bg-ring/10 px-1.5 text-[11.5px] leading-[18px] font-normal text-foreground/85":"min-w-0 shrink-[3] overflow-hidden text-ellipsis whitespace-pre"}>{pill ? null : " · "}<AuthorLink site={site} author={authorData} label={author}/></span> : null}
      {size ? <span data-slot="meta-size" className="shrink-0 whitespace-pre">{!quietStatus || author || compactCloud?" · ":""}{size}</span> : null}
      {size&&dimensions?<span data-slot="meta-dimensions" className="shrink-0 whitespace-pre tabular-nums">{' · '}{dimensions}</span>:null}
    </span>
  )
}
