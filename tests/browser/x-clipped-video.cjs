// Run with MEDIALATCH_BROWSER and PLAYWRIGHT_MODULE set to Chromium and the Playwright package.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const source = path.resolve(__dirname, '../..');
const root = process.env.MEDIALATCH_RUNTIME || source;
const html = path.join(source, 'tests/fixtures/x-clipped-video.html');
const url = 'https://x.com/fixture/status/2123889278501495127';
const box = (x, y, width, height) => ({ x, y, width, height });

(async () => {
  assert(process.env.MEDIALATCH_BROWSER, 'Set MEDIALATCH_BROWSER to a Chromium executable');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'medialatch-x-clipped-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.MEDIALATCH_BROWSER,
    headless: true,
    viewport: { width: 1100, height: 780 },
    reducedMotion: 'reduce',
    args: ['--disable-extensions-except=' + root, '--load-extension=' + root,
      '--disable-features=DisableLoadExtensionCommandLineSwitch', '--disable-sync', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(() => {
      globalThis.xFixtureSaves = 0;
      chrome.runtime.onMessage.addListener(message => {
        if (message?.action === 'X_INLINE_SAVE' && !message.inlineStatusOnly) globalThis.xFixtureSaves++;
      });
    });
    const page = await context.newPage();
    await context.route(requestUrl => [url, `${url}/video/1`].includes(requestUrl.origin + requestUrl.pathname),
      route => route.fulfill({ path: html, contentType: 'text/html; charset=utf-8' }));
    await context.route('https://video.twimg.com/**', route => route.fulfill({
      path: path.join(source, 'tests/fixtures/generic-media/silent-loop.mp4'), contentType: 'video/mp4'
    }));
    await context.route('https://pbs.twimg.com/**', route => route.fulfill({
      path: path.join(source, 'icons/128.png'), contentType: 'image/png'
    }));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const mode of ['exact', 'fractional', 'native', 'redesign', 'quote-gif', 'lightbox']) for (const formats of [false, true]) {
      const redesigned = ['redesign', 'quote-gif', 'lightbox'].includes(mode);
      await worker.evaluate(formats => chrome.storage.local.set({
        askMp4Format: formats, firstRunGuideDismissed: true, whatsNewSeenVersion: chrome.runtime.getManifest().version
      }), formats);
      await page.mouse.move(1, 1);
      const fixtureUrl = `${url}${mode === 'lightbox' ? '/video/1' : ''}?mode=${mode}&formats=${formats}`;
      for (let attempt = 0; ; attempt++) {
        try {
          await page.goto(fixtureUrl);
          break;
        } catch (error) {
          if (!/ERR_ABORTED|interrupted/.test(error.message) || attempt === 2) throw error;
          if (await page.waitForURL(fixtureUrl, { waitUntil: 'load', timeout: 1800 }).then(() => true, () => false)) break;
        }
      }
      await page.evaluate(mode => {
        if (mode !== 'exact') document.querySelector('video').style.width = '519.25px';
        if (['redesign', 'quote-gif', 'lightbox'].includes(mode)) {
          const [tile, player, component, clip, overlay, video] = ['#tile', '#player', '#component', '#clip', '#overlay', 'video'].map(s => document.querySelector(s));
          tile.removeAttribute('data-testid');
          player.dataset.testid = 'customPlayer';
          component.removeAttribute('data-testid');
          clip.style.zIndex = '0';
          overlay.style.zIndex = '50';
          overlay.setAttribute('role', 'button');
          video.style.pointerEvents = 'none';
          const poster = new Image();
          poster.src = 'https://pbs.twimg.com/ext_tw_video_thumb/2670/pu/img/fixture.jpg';
          if (mode === 'quote-gif') {
            const quote = document.createElement('div');
            quote.setAttribute('role', 'link');
            quote.style.cssText = 'position:absolute;left:0;top:300px;width:1000px;height:400px';
            quote.innerHTML = '<a href="/quoted/status/2123889278501495128"><time>Quoted</time></a>';
            tile.before(quote);
            quote.append(tile);
            tile.style.top = '31px';
            video.src = 'https://video.twimg.com/tweet_video/QUOTED.mp4';
            poster.src = 'https://pbs.twimg.com/tweet_video_thumb/QUOTED.jpg';
            const photo = document.createElement('div');
            photo.style.cssText = 'position:absolute;left:387px;top:70px;width:516px;height:200px';
            photo.innerHTML = '<img src="https://pbs.twimg.com/media/OUTER.png" width="516" height="200">';
            quote.before(photo);
          } else if (mode === 'lightbox') {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.style.cssText = 'position:relative;width:1000px;height:700px';
            dialog.append(tile);
            document.querySelector('article').replaceWith(dialog);
          }
          poster.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
          clip.append(poster);
          overlay.addEventListener('click', () => { overlay.dataset.clicked = 'true'; });
          if (mode === 'redesign') {
            const article = document.querySelector('article');
            article.style.display = 'grid';
            article.firstElementChild.style.position = 'absolute';
            tile.style.cssText = 'position:static;margin:331px 0 0 387px;transform:translateZ(0)';
          }
        }
        if (mode !== 'native') return;
        for (const [tag, id, position] of [
          ['button', 'settings', 'right:8px;top:8px'],
          ['button', 'mute', 'left:8px;bottom:8px'],
          ['a', 'help', 'right:8px;bottom:8px']
        ]) {
          const control = document.createElement(tag);
          control.id = id;
          control.textContent = id;
          if (tag === 'a') control.href = '#help';
          control.style.cssText = `position:absolute;z-index:0;width:140px;height:44px;${position}`;
          control.addEventListener('click', event => { event.preventDefault(); control.dataset.clicked = 'true'; });
          document.querySelector('#overlay').append(control);
        }
      }, mode);
      assert.deepEqual(await page.locator('video').boundingBox(), box(386, 330, mode === 'exact' ? 519 : 519.25, 291));
      for (const id of ['clip', 'overlay']) assert.deepEqual(await page.locator('#' + id).boundingBox(), box(387, 331, 516, 290));
      const stacks = await page.evaluate(() => [[645, 476], [889, 345], [401, 345]].map(([x, y]) =>
        document.elementsFromPoint(x, y).slice(0, 4).map(node => node.id || node.tagName)));
      if (redesigned) assert(stacks.every(stack => stack.slice(0, 3).join() === 'inner,middle,overlay' && !stack.includes('VIDEO')));
      else assert.deepEqual(mode === 'native' ? [stacks[0], stacks[2]] : stacks,
        Array(mode === 'native' ? 2 : 3).fill(['inner', 'middle', 'overlay', 'VIDEO']));
      await page.mouse.move(645, 476);
      const host = page.locator('[data-image-saver-inline="x"]:not([inert])');
      await host.waitFor({ state: 'visible', timeout: 4000 });
      const rect = await host.boundingBox();
      if (mode === 'native') assert.equal(rect.x, 395, 'native Settings leaves the opposite top corner');
      else assert.equal(rect.x + rect.width, 895, '8px from the visible right edge');
      assert.equal(rect.y, 339, '8px from the visible top edge');
      assert(rect.x >= 387 && rect.y + rect.height <= 621);
      assert(await host.evaluate(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return document.elementsFromPoint(x + width / 2, y + height / 2)[0] === node;
      }), 'the closed shadow host wins the browser hit test');
      assert.equal(await host.evaluate(node => node.parentElement.id), 'tile');
      if (redesigned) {
        await page.evaluate(() => {
          const tile = document.querySelector('#tile');
          const overlay = document.querySelector('#overlay');
          overlay.style.zIndex = '2147483647';
          tile.append(overlay);
        });
        await page.waitForFunction(() => document.querySelector('#tile').lastElementChild?.hasAttribute('data-image-saver-inline'), null, { timeout: 3500 }).catch(async error => {
          const diagnostic = await page.evaluate(() => [...document.querySelector('#tile').children].map(node => [node.id, node.getAttribute('data-image-saver-inline'), node.inert, getComputedStyle(node).zIndex, node.getBoundingClientRect().toJSON()]));
          throw new Error(`${mode} ${formats}: ${JSON.stringify(diagnostic)}`, { cause: error });
        });
        const saves = await worker.evaluate(() => globalThis.xFixtureSaves);
        await page.mouse.click(rect.x + 16, rect.y + 16);
        assert.equal(await page.locator('#overlay').getAttribute('data-clicked'), null, 'the late overlay does not intercept the trusted click');
        for (let attempts = 0; attempts < 40 && await worker.evaluate(() => globalThis.xFixtureSaves) === saves; attempts++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.equal(await worker.evaluate(() => globalThis.xFixtureSaves), saves + 1, 'the click sends one save action to the worker');
        if (mode === 'redesign') {
          await page.evaluate(() => {
            const button = document.createElement('button');
            button.id = 'late-settings';
            button.textContent = 'Playback Settings';
            button.style.cssText = 'position:absolute;right:8px;top:8px;width:140px;height:44px';
            button.addEventListener('click', () => { button.dataset.clicked = 'true'; });
            document.querySelector('#overlay').append(button);
          });
          await page.waitForFunction(() => document.querySelector('[data-image-saver-inline="x"]')?.getBoundingClientRect().left === 395);
          const settings = page.locator('#late-settings');
          await settings.click();
          assert.equal(await settings.getAttribute('data-clicked'), 'true', 'late native settings remain clickable');
        }
        if (mode === 'quote-gif') {
          await page.mouse.move(645, 150);
          await page.waitForFunction(() => document.querySelector('[data-image-saver-inline="x"]')?.style.zIndex === '1');
          assert.equal(await host.count(), 1);
        }
      }
      if (mode === 'native') for (const id of ['settings', 'mute', 'help']) {
        const control = page.locator('#' + id);
        await control.click();
        assert.equal(await control.getAttribute('data-clicked'), 'true');
      }
      console.log(`PASS ${mode}, MP4/GIF ${formats ? 'on' : 'off'}`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
