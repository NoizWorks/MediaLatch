import { CHANGELOG } from "@/core/changelog.js"
import { useI18n } from "@/hooks/use-i18n"
import { translator } from "@/core/i18n.js"
import { cn } from "@/lib/utils"

export type Release = (typeof CHANGELOG)[number]
export const NOTE_TONE: Record<string, string> = { new: "bg-(--select-bg) text-ring", fix: "bg-success/12 text-success", core: "bg-sky-400/12 text-sky-700 dark:text-sky-300" }
export const releaseNotes = (entry: Release, lang: string) => entry.notes[lang === 'ru' ? 'ru' : 'en'].map((text, index) => ({
  text: 'localized' in entry && entry.localized === true ? translator(lang).t('updates.release.' + entry.version + '.' + (index + 1)) : text,
  category: entry.categories?.[index] || 'note',
}))

export function splitReleaseNoteLead(text: string, segmenter: Intl.Segmenter): [string, string] {
  const sentence = segmenter.segment(text)[Symbol.iterator]().next().value?.segment ?? text
  const colon = sentence.search(/:(?=\s)|：/u)
  const end = colon > 0 && colon <= 56 ? colon + 1 : sentence.trimEnd().length
  return [text.slice(0, end), text.slice(end)]
}

/** Both release views render the bundled editorial categories and the same readable note markers. */
export function ReleaseNotes({ entry, category = 'all', dialog = false }: { entry: Release; category?: string; dialog?: boolean }) {
  const { t, lang } = useI18n()
  const notes = releaseNotes(entry, lang)
  const notesLang = 'localized' in entry && entry.localized === true ? lang : lang === 'ru' ? 'ru' : 'en'
  const segmenter = new Intl.Segmenter(notesLang, { granularity: 'sentence' })
  const groups = ['new', 'fix', 'core', 'note'].map(key => ({ key, label: t((key === 'new' || key === 'fix' ? 'updates.category.' : 'updates.note.') + key), notes: notes.filter(note => note.category === key) })).filter(group => group.notes.length && (category === 'all' || category === group.key))
  const left = groups.filter(group => group.key === 'new' || group.key === 'core')
  const right = groups.filter(group => group.key === 'fix' || group.key === 'note')
  const twoColumns = !dialog && category === 'all' && left.length > 0 && right.length > 0
  const wideGrid = !dialog && !twoColumns
  const slot = dialog ? 'whats-new' : 'changelog'
  const Heading = dialog ? 'h3' : 'h5'
  const renderGroup = (group: (typeof groups)[number]) => (
    <section key={group.key} data-slot={slot + '-group'} data-category={group.key} aria-label={group.label} className="ml-sub ml-changelog-group min-w-0 rounded-xl p-4">
      <Heading className="border-b border-(--surface-edge) pb-2.5"><span data-slot={slot + '-category'} className={cn('inline-flex min-h-6 items-center rounded-md px-2.5 py-1 text-xs leading-4 font-semibold tabular-nums', NOTE_TONE[group.key] || 'bg-muted text-muted-foreground')}>{group.label} ({group.notes.length})</span></Heading>
      <ul lang={notesLang} data-columns={wideGrid ? '2' : '1'} className={cn('ml-changelog-list pt-3', wideGrid ? 'grid gap-x-6 gap-y-3 lg:grid-cols-2' : 'grid gap-y-2.5')}>{group.notes.map(note => {
        const [lead, rest] = splitReleaseNoteLead(note.text, segmenter)
        const marker = group.key === 'new' ? '+' : group.key === 'fix' ? '✓' : '·'
        return <li key={note.text} data-slot={slot + '-note'} className="flex items-start gap-2.5 wrap-anywhere">
          <span aria-hidden="true" className={cn('w-4 shrink-0 text-center font-semibold', group.key === 'new' ? 'text-ring' : group.key === 'fix' ? 'text-success' : 'text-muted-foreground')}>{marker}</span>
          <span className="min-w-0 text-muted-foreground"><strong className="font-semibold text-foreground">{lead}</strong>{rest}</span>
        </li>
      })}</ul>
    </section>
  )
  return <div id={dialog ? undefined : 'changelogNotes'} data-slot={slot + '-notes'} data-layout={twoColumns ? 'columns' : wideGrid ? 'wide' : 'stack'} className={cn('grid items-start gap-4 text-[13px] leading-5', !dialog && 'pt-4', twoColumns && 'lg:grid-cols-2')}>
    {twoColumns ? <>
      <div data-slot={slot + '-column'} data-column="left" className="grid min-w-0 gap-4">{left.map(renderGroup)}</div>
      <div data-slot={slot + '-column'} data-column="right" className="grid min-w-0 gap-4">{right.map(renderGroup)}</div>
    </> : groups.map(renderGroup)}
    {!groups.length ? <p className="text-muted-foreground">{t('updates.categoryEmpty')}</p> : null}
  </div>
}
