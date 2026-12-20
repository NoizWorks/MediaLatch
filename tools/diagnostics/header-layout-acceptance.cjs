'use strict';
// Real-browser geometry acceptance for the FullApp header (ROADMAP97 narrow header overlap).
// Loads the repository (or, with --baseline, the committed HEAD popup build) as an unpacked extension in a disposable
// private profile and measures actual rendered rectangles: no two header items may intersect, the brand text must be the
// topmost element at its own centre, nothing may leave the viewport and the global search stays centred on wide screens.
// Also checks keyboard disclosure focus, native open state, contiguous body edges and compact closed geometry in Red/Light.
// "No horizontal overflow" alone is not evidence of that, so it is only one of the checks here.
//
//   MEDIALATCH_BROWSER=<chrome.exe> node tools/diagnostics/header-layout-acceptance.cjs [--baseline] [--out=<dir>] [--widths=320,390,1280]
//   (--browser=<exe> and --playwright=<module dir> may replace MEDIALATCH_BROWSER / PLAYWRIGHT_MODULE)
//
// Evidence bound: an unpacked extension in an isolated browser profile with synthetic storage. It is not the owner browser,
// not another OS or font stack, and not a manual accessibility review.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const repo = path.resolve(__dirname, '..', '..');
const arg = name => process.argv.find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const baseline = process.argv.includes('--baseline');
const out = path.resolve(arg('out') || path.join(repo, 'local-notes', 'checks', 'roadmap97-batch', baseline ? 'header-baseline' : 'header'));
const widths = (arg('widths') || '320,390,1280').split(',').map(Number);
const THEMES = ['violet', 'red', 'blue', 'dark', 'light'], LANGS = ['en', 'ru'];

function playwright() {
  for (const candidate of [arg('playwright'), process.env.PLAYWRIGHT_MODULE, 'playwright']) {
    if (!candidate) continue;
    try { return require(candidate); } catch (_) { /* try the next location */ }
  }
  throw Error('playwright is not resolvable; set PLAYWRIGHT_MODULE to its directory');
}

/** The extension tree: this checkout, or a temporary copy whose popup/ is the committed HEAD build (negative control). */
function extensionRoot(temp) {
  if (!baseline) return repo;
  const root = path.join(temp, 'baseline-extension');
  const copy = (relative) => fs.cpSync(path.join(repo, relative), path.join(root, relative), { recursive: true });
  fs.mkdirSync(root, { recursive: true });
  for (const item of ['manifest.json', 'background.js', 'offscreen.html', 'offscreen.js', 'icons', '_locales', 'lib', 'worker', 'content', 'offscreen']) {
    if (fs.existsSync(path.join(repo, item))) copy(item);
  }
  const listed = execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD', 'popup'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const file of listed) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, execFileSync('git', ['show', 'HEAD:' + file], { cwd: repo, maxBuffer: 64 * 1024 * 1024 }));
  }
  return root;
}

/** Runs in the page: rectangles of the header parts and the pairwise intersections. */
function measure() {
  const r = el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
  const header = document.querySelector('[data-slot="app-header"]');
  const brandCluster = header.querySelector('h1').closest('div').parentElement;
  const h1 = header.querySelector('h1');
  const textRange = document.createRange(); textRange.selectNodeContents(h1.firstChild);
  const textRect = textRange.getBoundingClientRect();
  const pill = h1.querySelector('span');
  const items = {
    mark: brandCluster.firstElementChild,
    name: { rect: { x: textRect.x, y: textRect.y, w: textRect.width, h: textRect.height, r: textRect.right, b: textRect.bottom } },
    version: pill,
    theme: header.querySelector('[data-slot="theme"]'),
    language: header.querySelector('[data-slot="language"]'),
    search: document.getElementById('globalSearch'),
  };
  const rects = {};
  for (const [key, value] of Object.entries(items)) rects[key] = value.rect || r(value);
  const names = Object.keys(rects), overlaps = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const a = rects[names[i]], b = rects[names[j]];
    const x = Math.min(a.r, b.r) - Math.max(a.x, b.x), y = Math.min(a.b, b.b) - Math.max(a.y, b.y);
    if (x > 0.5 && y > 0.5) overlaps.push(`${names[i]}×${names[j]} ${x.toFixed(1)}×${y.toFixed(1)}`);
  }
  const top = (rect) => document.elementFromPoint(rect.x + rect.w / 2, rect.y + rect.h / 2);
  const coverOf = key => { const el = top(rects[key]); const own = items[key].rect ? h1 : items[key]; return !!el && own.contains(el); };
  const outside = names.filter(key => rects[key].x < -0.5 || rects[key].r > innerWidth + 0.5);
  const searchRect = rects.search;
  return {
    rects, overlaps, outside,
    covered: ['name', 'mark', 'theme', 'language', 'search'].filter(key => !coverOf(key)),
    nameClipped: h1.scrollWidth > h1.clientWidth + 1,
    pageOverflow: document.documentElement.scrollWidth > innerWidth,
    searchCentre: searchRect.x + searchRect.w / 2, viewport: innerWidth,
    headerHeight: header.getBoundingClientRect().height,
    labels: { theme: document.getElementById('themeSelect')?.labels?.[0]?.textContent || '', language: document.getElementById('languageSelect')?.labels?.[0]?.textContent || '' },
  };
}

async function main() {
  const { chromium } = playwright();
  const browser = arg('browser') || process.env.MEDIALATCH_BROWSER;
  assert(browser, 'MEDIALATCH_BROWSER (or --browser=) must name a Chromium-based browser executable');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'medialatch-header-'));
  fs.mkdirSync(out, { recursive: true });
  const root = extensionRoot(temp);
  const context = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
    executablePath: browser, headless: true,
    args: ['--disable-features=DisableLoadExtensionCommandLineSwitch', '--disable-extensions-except=' + root, '--load-extension=' + root, '--no-first-run', '--no-default-browser-check'],
  });
  const result = { scope: (baseline ? 'Negative control: committed HEAD popup build. ' : 'Current checkout. ') + 'Isolated unpacked extension, synthetic storage; not the owner browser.', baseline, cases: [], disclosures: [], selections: [], selectionFrames: [], failures: [] };
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 20000 });
    const id = new URL(worker.url()).host;
    for (const lang of LANGS) for (const theme of THEMES) {
      await worker.evaluate(async (settings) => { await chrome.storage.local.set(settings); }, { uiLanguage: lang, uiTheme: theme, firstRunGuideDismissed: true });
      for (const width of widths) {
        const page = await context.newPage();
        await page.setViewportSize({ width, height: width < 700 ? 740 : 900 });
        await page.goto(`chrome-extension://${id}/popup/popup.html#overview`);
        await page.waitForSelector('[data-slot="app-header"] #themeSelect');
        await page.waitForTimeout(250);
        const m = await page.evaluate(measure);
        const problems = [];
        if (m.overlaps.length) problems.push('overlap: ' + m.overlaps.join('; '));
        if (m.covered.length) problems.push('covered at own centre: ' + m.covered.join(','));
        if (m.outside.length) problems.push('outside viewport: ' + m.outside.join(','));
        if (m.nameClipped) problems.push('brand name clipped');
        if (m.pageOverflow) problems.push('horizontal page overflow');
        if (width >= 1280 && Math.abs(m.searchCentre - m.viewport / 2) > 2) problems.push(`search not centred (${m.searchCentre.toFixed(1)} vs ${m.viewport / 2})`);
        if (!m.labels.theme.trim() || !m.labels.language.trim()) problems.push('theme/language control lost its accessible label');
        // Keyboard: Tab reaches the theme then the language control, each visible in the viewport.
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        const order = [];
        for (let n = 0; n < 12 && order.length < 2; n++) {
          await page.keyboard.press('Tab');
          const active = await page.evaluate(() => { const el = document.activeElement, b = el?.getBoundingClientRect(); return { id: el?.id || '', visible: !!b && b.width > 0 && b.x >= 0 && b.right <= innerWidth + 0.5, focusVisible: !!el?.matches?.(':focus-visible') }; });
          if (active.id === 'themeSelect' || active.id === 'languageSelect') order.push(active);
        }
        if (order.length !== 2 || order.some(item => !item.visible || !item.focusVisible)) problems.push('keyboard focus did not reach both selects visibly');
        const file = path.join(out, `${lang}-${theme}-${width}.png`);
        await page.screenshot({ path: file, clip: { x: 0, y: 0, width, height: Math.min(260, Math.ceil(m.headerHeight) + 120) } });
        result.cases.push({ lang, theme, width, headerHeight: Math.round(m.headerHeight), rects: m.rects, problems });
        if (problems.length) result.failures.push({ lang, theme, width, problems });
        if (!baseline && ['red', 'light'].includes(theme)) {
          // Native details inside force-mounted tabs must retain their document, header focus and open state after animation.
          await page.evaluate(() => { window.__disclosureDocument = true; });
          for (const [section, slots] of [['saving', ['settings-transfer']], ['history', ['stats-method', 'routing-options', 'local-data']]]) {
            await page.locator(`[data-slot="app-nav"] [data-section="${section}"]`).click();
            await page.waitForTimeout(300);
            for (const slot of slots) {
              const details = page.locator(`[data-slot="${slot}"]`), summary = details.locator(':scope > summary');
              await summary.scrollIntoViewIfNeeded(); await summary.focus();
              await page.keyboard.press('Enter');
              await page.waitForTimeout(300);
              const opened = await summary.evaluate(n => ({ documentRetained: window.__disclosureDocument === true, focused: n === document.activeElement, open: n.parentElement.open, bodyGap: n.nextElementSibling.getBoundingClientRect().top - n.getBoundingClientRect().bottom }));
              if (!opened.documentRetained || !opened.focused || !opened.open || opened.bodyGap > 2) result.failures.push({ lang, theme, width, slot, opened });
              if (opened.focused) { await page.keyboard.press('Space'); await page.waitForTimeout(300); }
              const closed = await details.evaluate(n => ({ open: n.open, gap: n.getBoundingClientRect().height - n.querySelector('summary').getBoundingClientRect().height, outerGap: n.dataset.slot === 'stats-method' ? n.closest('[data-slot="stats-details-frame"]').getBoundingClientRect().height - n.getBoundingClientRect().height : 0 }));
              if (closed.open || closed.gap > 3 || closed.outerGap > 3) result.failures.push({ lang, theme, width, slot, closed });
              result.disclosures.push({ lang, theme, width, slot, opened, closed });
            }
          }
        }
        if (!baseline) for (const section of ['saving', 'notifications', 'saving', 'notifications']) {
          // Sample the entry itself: a settled screenshot misses unchecked marks animated briefly to opacity1.
          await page.evaluate(() => {
            window.__selectionSampling = new Promise(resolve => document.addEventListener('pointerdown', () => {
              const frames = [], start = performance.now();
              const sample = () => {
                const marks = Array.from(document.querySelectorAll('[data-slot="tabs-content"][data-state="active"] button[aria-pressed="false"] [data-slot="selection-check"]')).filter(n => n.getBoundingClientRect().width > 0);
                frames.push({ ms: performance.now() - start, count: marks.length, visible: marks.filter(n => Number(getComputedStyle(n).opacity) > 0).map(n => n.closest('button').textContent.trim()) });
                if (performance.now() - start < 320) requestAnimationFrame(sample); else resolve(frames);
              };
              requestAnimationFrame(sample);
            }, { once: true, capture: true }));
          });
          await page.locator(`[data-slot="app-nav"] [data-section="${section}"]`).click();
          const frames = await page.evaluate(() => window.__selectionSampling);
          result.selectionFrames.push({ lang, theme, width, section, frames });
          if (!frames.some(f => f.count) || frames.some(f => f.visible.length)) result.failures.push({ lang, theme, width, section, selectionFlash: frames });
        }
        await page.locator('[data-slot="app-nav"] [data-section="notifications"]').click();
        await page.waitForTimeout(300);
        const choices = page.locator('[data-slot="notice-duration"] button');
        const beforeWidths = await choices.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().width));
        await choices.nth(2).click(); await page.waitForTimeout(180);
        const selected = await choices.evaluateAll(nodes => {
          const n = nodes.find(n => n.getAttribute('aria-pressed') === 'true'), cs = getComputedStyle(n);
          return { count: nodes.filter(n => n.getAttribute('aria-pressed') === 'true').length, index: nodes.indexOf(n), check: getComputedStyle(n.querySelector('[data-slot="selection-check"]')).opacity, border: cs.borderTopColor, background: cs.backgroundColor, focused: n === document.activeElement, widths: nodes.map(n => n.getBoundingClientRect().width), overflow: document.documentElement.scrollWidth > innerWidth };
        });
        const luminance = color => { const c = color.match(/[\d.]+/g).slice(0,3).map(Number).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return c[0]*.2126+c[1]*.7152+c[2]*.0722; };
        const [light, dark] = [luminance(selected.border), luminance(selected.background)].sort((a,b)=>b-a);
        selected.edgeContrast = (light+.05)/(dark+.05);
        if (selected.count !== 1 || selected.index !== 2 || selected.check !== '1' || !selected.focused || selected.edgeContrast < 3 || selected.overflow || selected.widths.some((w,i)=>Math.abs(w-beforeWidths[i])>1)) result.failures.push({ lang, theme, width, selected });
        await page.reload(); await page.waitForSelector('[data-slot="notice-duration"] button[aria-pressed="true"]');
        const restored = await page.locator('[data-slot="notice-duration"] button').evaluateAll(nodes => nodes.findIndex(n => n.getAttribute('aria-pressed') === 'true'));
        if (restored !== 2) result.failures.push({ lang, theme, width, restored });
        await choices.nth(0).focus(); await page.keyboard.press('Space'); await page.waitForTimeout(180);
        if (await choices.nth(0).getAttribute('aria-pressed') !== 'true') result.failures.push({ lang, theme, width, keyboardSelection: false });
        await choices.nth(1).click(); await page.waitForTimeout(100);
        await page.emulateMedia({ forcedColors: 'active' });
        await page.keyboard.press('Tab'); await choices.nth(1).focus();
        const forcedFocus = await choices.nth(1).evaluate(n => ({ visible: n.matches(':focus-visible'), offset: getComputedStyle(n).outlineOffset, width: getComputedStyle(n).outlineWidth, selected: n.getAttribute('aria-pressed') }));
        await choices.nth(1).evaluate(n => n.blur());
        const forcedRest = await choices.nth(1).evaluate(n => ({ visible: n.matches(':focus-visible'), offset: getComputedStyle(n).outlineOffset, width: getComputedStyle(n).outlineWidth, selected: n.getAttribute('aria-pressed') }));
        if (!forcedFocus.visible || forcedFocus.offset !== '2px' || forcedFocus.width !== '2px' || forcedFocus.selected !== 'true' || forcedRest.visible || forcedRest.offset !== '-3px' || forcedRest.selected !== 'true') result.failures.push({ lang, theme, width, forcedFocus, forcedRest });
        await page.emulateMedia({ forcedColors: 'none' });
        result.selections.push({ lang, theme, width, selected, restored, keyboard: true, forcedFocus, forcedRest });
        await page.close();
      }
    }
    // A saving draft survives a theme change from the header (drafts are not part of the header).
    await worker.evaluate(async () => { await chrome.storage.local.set({ uiLanguage: 'en', uiTheme: 'violet' }); });
    const page = await context.newPage();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`chrome-extension://${id}/popup/popup.html#saving`);
    await page.waitForSelector('#subfolderInput:not([disabled])');
    await page.fill('#subfolderInput', 'DraftFolder');
    await page.locator('#themeSelect').click();
    await page.getByRole('option').nth(2).click();
    await page.waitForTimeout(300);
    const draft = await page.inputValue('#subfolderInput');
    if (draft !== 'DraftFolder') result.failures.push({ draft: 'unsaved Saving draft lost after header theme change: ' + draft });
    result.draftSurvivesThemeChange = draft === 'DraftFolder';
    await page.close();
    result.passed = result.failures.length === 0;
  } finally {
    fs.writeFileSync(path.join(out, 'header-geometry.json'), JSON.stringify(result, null, 2) + '\n');
    await context.close();
    // Only this run's own mkdtemp directory is removed.
    if (path.basename(temp).startsWith('medialatch-header-') && path.dirname(temp) === os.tmpdir()) fs.rmSync(temp, { recursive: true, force: true });
  }
  const summary = `${result.cases.length} cases (${LANGS.length} languages × ${THEMES.length} themes × ${widths.join('/')}px), ${result.failures.length} failing`;
  if (baseline) { console.log(`BASELINE ${summary}${result.failures.length ? ' (expected: the check detects the pre-fix layout)' : ' (WARNING: the negative control did not fail)'}`); process.exitCode = result.failures.length ? 0 : 1; return; }
  console.log(`${result.passed ? 'PASS' : 'FAIL'} header geometry ${summary}`);
  for (const failure of result.failures.slice(0, 8)) console.log(JSON.stringify(failure));
  process.exitCode = result.passed ? 0 : 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
