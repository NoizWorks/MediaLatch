// Entry of the jsdom render tests (test_ui_render.js): bundles the real components with React into one classic script that the
// test evaluates in a jsdom window. Test-only; not part of the extension build.
import * as React from "react"
import { createRoot } from "react-dom/client"

import { QuickApp } from "@/components/app/quick-app"
import { FullApp } from "@/components/app/full-app"
import { createLanguage } from "@/core/language.js"
import { createQuick } from "@/core/quick.js"
import { createSettings } from "@/core/settings.js"
import { I18nProvider } from "@/hooks/use-i18n"
import { splitName } from "@/components/app/file-name"
import { DownloadsPanel } from "@/components/app/downloads-panel"
import { createStore } from "@/core/store.js"
import { ImagePreview, viewerFrame } from "@/components/app/image-preview"
import { InPagePostModal } from "@/components/app/posting-panel"
import { splitReleaseNoteLead } from "@/components/app/release-notes"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { useThumbnail } from "@/components/app/media-thumbnail"

/* eslint-disable @typescript-eslint/no-explicit-any */
;(globalThis as any).__ui = {
  React,
  createRoot,
  act: (React as any).act,
  QuickApp,
  FullApp,
  createQuick,
  createSettings,
  createLanguage,
  I18nProvider,
  splitName,
  DownloadsPanel,
  createStore,
  viewerFrame,
  ImagePreview,
  InPagePostModal,
  splitReleaseNoteLead,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  useThumbnail,
}
