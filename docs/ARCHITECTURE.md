# MediaLatch architecture

`manifest.json` maps MV3 content scripts, the service worker and extension pages. `background.js` wires worker modules and Chrome events.

## Directory map

| Path | Responsibility |
| --- | --- |
| `content/` | Content script entry points, context targeting, site extractors, link copy, viewer and notices |
| `content/inline/` | Inline runtime, interaction lifecycle, author helpers and bootstrap |
| `content/inline/sites/` | Host-specific inline selectors, media ownership and layout adapters |
| `worker/` | Context menus, proof validation, media resolvers, routing, download lifecycle, cloud and posting |
| `lib/` | Shared URL and media rules, geometry, storage, providers and common runtime helpers |
| `lib/locales/`, `_locales/` | App translation JSON and Chromium manifest localization, respectively |
| `lib/vendor/`, `offscreen/vendor/` | Bundled provider and media dependencies |
| `offscreen/` | Media staging, conversion, thumbnails, HLS and isolated provider workers. Entry point is `offscreen.html`. |
| `ui/` | React UI source, build and locale generation. Use `ui/src/components/app/` for surfaces and `ui/src/components/ui/` for primitives. |
| `popup/` | Generated extension pages and assets |
| `icons/` | Brand, extension and toolbar assets |
| `tests/` | Node regression suites and UI checks |
| `tools/` | Verification, generators and packaging, with `fixtures/`, `native/` and `diagnostics/` for browser evidence |
| `docs/` | Architecture, user guides and project history. |

## Media flow

```text
Inline / context menu
    -> target + one-shot proof (tab, frame, document, selected media)
    -> worker validates context, resolves candidates and selects format
    -> Local  (Chrome downloads or a directory export receipt)
    -> Cloud  (provider route and transfer)
    -> Draft  (Posts & Drafts, explicit publish or schedule)
```

- `content/content_context_target.js` captures context evidence. `worker/context_menu.js`, `worker/inline_save.js` and `worker/selected_save.js` dispatch to the validated worker path. Site and Booru resolvers own provider-specific media discovery.
- `worker/pipeline.js` coordinates saving and offscreen staging. Preserve signed URLs through resolution. Keep download IDs distinct from directory receipts, and keep credentials and session state private.
- `worker/download_tracking.js` persists native download identity, `worker/native_resume.js` owns recovery, and `worker/image_viewer.js` controls trusted viewer sessions.
- Download history schema 2 persists private jobs individually and migrates schema 1 atomically. The UI receives safe records and accepted deltas. It falls back to the trusted snapshot when a delta cannot be applied.
- The embed entry `popup/preview.html` is web-accessible. Preview access still requires a token bound to the source tab and document. Its extension-origin scripts and CSS stay private.
- `worker/posting.js` accepts full-page draft actions. `lib/posting_store.js` persists metadata in IndexedDB and `lib/posting.js` stages bytes in OPFS. Persist the send boundary before contacting a provider. Reconcile uncertain results without replaying publication.
- Put site-specific selectors and host rules in site adapters. Shared geometry and targeting can consume adapter data.
- Edit `lib/locales/*.json` and `lib/i18n_runtime.js` at the source. `npm run build --prefix ui` generates `lib/i18n.js`, `lib/i18n_inline.js` and the UI build.

## Verification

Build the UI before testing. Run `node tools/verify.mjs --ui` for the core, architecture and UI checks. For browser tests, set `MEDIALATCH_BROWSER` to a Chromium executable and run `node tools/native/extension_http.mjs --require-browser`.

`tools/package.mjs` reads a Git commit with built assets. The [CI workflow](../.github/workflows/ci.yml) creates a temporary local commit for this check. Generated files stay out of `main`.

See the [build instructions](../README.en.md) and [project status](STATUS.md).
