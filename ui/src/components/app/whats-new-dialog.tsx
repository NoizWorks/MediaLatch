import { useRef } from "react"
import { Dialog } from "radix-ui"
import { ArrowRight, Check, ExternalLink, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BrandMark } from "@/components/app/brand"
import { NOTE_TONE, ReleaseNotes, releaseNotes, type Release } from "@/components/app/release-notes"
import { useI18n } from "@/hooks/use-i18n"
import { RELEASES_URL } from "@/core/updates.js"

/** A bounded release reader: the header and dismissal controls stay visible while only the notes scroll. */
export function WhatsNewDialog({ open, entry, saving, error, onClose, onAllReleases, returnFocus }: { open: boolean; entry: Release; saving: boolean; error: boolean; onClose: () => void; onAllReleases: () => void; returnFocus: () => HTMLElement | null }) {
  const { t, lang } = useI18n()
  const title = useRef<HTMLHeadingElement>(null)
  const counts = releaseNotes(entry, lang)
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose() }}>
    <Dialog.Portal>
      <Dialog.Overlay data-slot="whats-new-overlay" className="ml-whats-new-overlay" />
      <Dialog.Content data-slot="whats-new-dialog" className="ml-floating-surface ml-whats-new-dialog border" onOpenAutoFocus={event => { event.preventDefault(); title.current?.focus() }} onCloseAutoFocus={event => { event.preventDefault(); returnFocus()?.focus({ preventScroll: true }) }}>
        <header className="ml-whats-new-hero relative flex items-start gap-3 p-4 pr-14 sm:gap-4 sm:p-5 sm:pr-14">
          <BrandMark className="mt-0.5 size-10 sm:size-12" />
          <div className="min-w-0 space-y-2">
            <Dialog.Title ref={title} tabIndex={-1} className="text-lg leading-6 font-semibold tracking-[-0.01em] sm:text-xl">{t('whatsNew.title')}</Dialog.Title>
            <Dialog.Description className="text-xs leading-5 text-muted-foreground">{t('whatsNew.description')}</Dialog.Description>
            <div data-slot="whats-new-summary" className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
              <span className="rounded-full border border-(--select-edge) bg-(--select-bg) px-2.5 py-0.5 font-semibold text-ring tabular-nums">v{entry.version}</span>
              {['new', 'fix', 'note'].map(key => { const count = counts.filter(note => note.category === key).length; return count ? <span key={key} className={'rounded-full px-2.5 py-0.5 ' + (NOTE_TONE[key] || 'bg-muted text-muted-foreground')}>{t((key === 'note' ? 'updates.note.' : 'updates.category.') + key)}: {count}</span> : null })}
            </div>
          </div>
          <Dialog.Close asChild><Button type="button" variant="ghost" size="icon-sm" disabled={saving} data-slot="whats-new-close" aria-label={t('whatsNew.close')} className="absolute top-3 right-3"><X aria-hidden="true" /></Button></Dialog.Close>
        </header>
        <div data-slot="whats-new-body" className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5"><ReleaseNotes entry={entry} dialog /></div>
        <footer className="space-y-3 border-t border-sub-edge p-4 sm:px-5">
          {error ? <p role="alert" className="text-xs text-danger">{t('whatsNew.saveFailed')}</p> : null}
          <div className="ml-whats-new-actions flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={saving} data-slot="whats-new-all" onClick={onAllReleases}>{t('whatsNew.allReleases')}<ArrowRight aria-hidden="true" /></Button>
            <Button asChild variant="ghost" size="sm"><a href={RELEASES_URL} target="_blank" rel="noopener noreferrer">GitHub Releases<ExternalLink aria-hidden="true" /></a></Button>
            <Button type="button" size="sm" disabled={saving} data-slot="whats-new-got-it" className="ml-auto" onClick={onClose}><Check aria-hidden="true" />{t('whatsNew.gotIt')}</Button>
          </div>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
