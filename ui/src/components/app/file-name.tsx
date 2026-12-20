import { cn } from "@/lib/utils"

/** A generated date (and time) prefix such as 2026-10-29_16-40-24_ : the group header already shows when the file was saved. */
export const GENERATED_PREFIX = /^(\d{4}-\d{2}-\d{2}(?:[_-]\d{2}-\d{2}-\d{2})?[_-])([\s\S]+)$/
const segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null
const toGraphemes = (text: string) => segmenter ? Array.from(segmenter.segment(text), (g) => g.segment) : Array.from(text)

/** Splits a name for middle truncation: the end never shrinks, the beginning takes an ellipsis. A generated date/time prefix is the
 * part that gives way first, so the meaningful stem and the extension stay readable; any other name keeps the last characters of the stem
 * plus the extension. Whole user-perceived characters only (a surrogate pair or combining sequence is never split) and
 * head + tail is always the exact name: this is display only and never renames a file. */
export function splitName(name: string, keep = 16): [string, string] {
  const graphemes = toGraphemes(name)
  const dot = name.lastIndexOf(".")
  const ext = dot > 0 && name.length - dot <= 10 ? toGraphemes(name.slice(dot)).length : 0
  const prefix = GENERATED_PREFIX.exec(name)
  if (prefix) {
    const rest = graphemes.length - toGraphemes(prefix[1]).length
    const tail = Math.min(rest, Math.max(ext + keep, 22))
    if (tail > 0 && tail < graphemes.length) return [graphemes.slice(0, graphemes.length - tail).join(""), graphemes.slice(graphemes.length - tail).join("")]
  }
  const tail = Math.min(graphemes.length, ext + keep)
  if (graphemes.length <= tail + 4) return [name, ""]
  return [graphemes.slice(0, graphemes.length - tail).join(""), graphemes.slice(graphemes.length - tail).join("")]
}

/** A file name on one line. The exact text stays available while the visible stem yields space to the index and extension. */
export function FileName({ name, className = "", compact = false, hideTimestamp = false }: { name: string; className?: string; compact?: boolean; hideTimestamp?: boolean }) {
  const generated = GENERATED_PREFIX.exec(name)
  if (compact) {
    const prefix = generated && !/^\d{2}-\d{2}-\d{2}[_-]?$/.test(generated[2]) ? generated : null
    const visible = prefix?.[2] ?? name
    const gap = /^\s+/.exec(visible)?.[0] || ""
    const value = visible.slice(gap.length)
    const dot = value.lastIndexOf('.')
    const extension = dot > 0 && value.length-dot <= 10 ? dot : value.length
    return <span data-slot="file-name" data-compact="true" title={name} className={cn("flex min-w-0 max-w-full", className)}>
      {prefix || gap ? <span className="sr-only">{(prefix?.[1] || "") + gap}</span> : null}
      <span data-slot="file-name-tail" className="flex min-w-0 max-w-full font-semibold text-foreground">
        <span className="min-w-0 truncate">{value.slice(0,extension)}</span>
        {extension<value.length?<span data-slot="file-name-extension" className="shrink-0 whitespace-nowrap font-normal text-muted-foreground">{value.slice(extension)}</span>:null}
      </span>
    </span>
  }
  const timestamp = hideTimestamp ? generated?.[1] || "" : ""
  const [head, tail] = timestamp ? ["", name.slice(timestamp.length)] : splitName(name)
  const gap = /^\s+/.exec(tail)?.[0] || ""
  const visible = (tail || head).slice(gap.length)
  const ending = /(?:[_-]\d{1,6})?\.[^.\s]{1,9}$/.exec(visible)?.[0] || ""
  const extension = ending.lastIndexOf(".")
  return (
    <span data-slot="file-name" title={name} className={cn("flex min-w-0 max-w-full", className)}>
      {head && tail ? <span className="min-w-0 truncate">{generated?<><span className="text-muted-foreground font-normal">{generated[1]}</span>{head.slice(generated[1].length)}</>:head}</span> : null}
      {timestamp || gap ? <span className="sr-only">{timestamp+gap}</span> : null}
      <span data-slot={tail ? "file-name-tail" : undefined} className="flex min-w-0 max-w-full shrink-0 overflow-hidden">
        <span className="min-w-0 truncate whitespace-pre">{visible.slice(0, visible.length - ending.length)}</span>
        {ending ? <span data-slot="file-name-ending" className="shrink-0 whitespace-pre">{ending.slice(0, extension)}<span data-slot="file-name-extension">{ending.slice(extension)}</span></span> : null}
      </span>
    </span>
  )
}
