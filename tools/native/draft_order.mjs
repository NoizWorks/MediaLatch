export async function checkDraftOrder({ root, workerUrl, send, evaluate, sleep, path, readFile }) {
  const page = new URL('popup/popup.html#posting', workerUrl);
  const selector = '[data-slot="post-filmstrip"] > [data-attachment-id]';
  const order = `[...document.querySelectorAll(${JSON.stringify(selector)})].map(node => node.dataset.attachmentId)`;
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  async function waitFor(label, read, ready = Boolean) {
    for (let i = 0; i < 80; i++) {
      const value = await read().catch(() => null);
      if (ready(value)) return value;
      await sleep(75);
    }
    throw Error('Draft attachment order: ' + label);
  }
  async function withPage(url, run) {
    const {targetId} = await send('Target.createTarget', {url:'about:blank'});
    try {
      const session = (await send('Target.attachToTarget', {targetId, flatten:true})).sessionId;
      await send('Emulation.setDeviceMetricsOverride', {width:1440, height:1000, deviceScaleFactor:1, mobile:false}, session);
      await send('Page.navigate', {url:url.href}, session);
      return await run(session);
    } finally { await send('Target.closeTarget', {targetId}).catch(() => {}); }
  }
  const action = (session, message) => evaluate(session, `chrome.runtime.sendMessage(${JSON.stringify(message)})`);
  let finalOrder;
  await withPage(page, async session => {
    await waitFor('extension page did not load', () => evaluate(session, 'Boolean(chrome?.runtime?.id && document.querySelector("#root")?.firstElementChild)'));
    await evaluate(session, 'chrome.storage.local.set({firstRunGuideDismissed:true})');
    const created = await action(session, {action:'POSTS_NEW'});
    if (!created?.success || !created.draft?.id) throw Error('Could not create fixture draft');
    const files = ['red-16.png', 'blue-16.png', 'dark-16.png'].map(name => ({
      name, bytes:Array.from(readFile(path.join(root, 'icons', name))),
    }));
    const seeded = await evaluate(session, `(async () => {
      const request = message => chrome.runtime.sendMessage(message);
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('medialatch-downloads', {create:true});
      let draft = ${JSON.stringify(created.draft)};
      for (const {name, bytes} of ${JSON.stringify(files)}) {
        const begin = await request({action:'POSTS_FILE_BEGIN',id:draft.id,revision:draft.revision,file:{name,size:bytes.length,mime:'image/png'}});
        const fileId = begin?.draft?.upload?.id;
        if (!begin?.success || !fileId) throw Error('Fixture lease: '+begin?.error);
        const writer = await (await dir.getFileHandle(fileId,{create:true})).createWritable();
        await writer.write(new Uint8Array(bytes));
        await writer.close();
        const commit = await request({action:'POSTS_FILE_COMMIT',id:draft.id,fileId});
        if (!commit?.success) throw Error('Fixture commit: '+commit?.error);
        draft = commit.draft;
      }
      return draft.items.map(item => item.id);
    })()`);
    page.searchParams.set('draft', created.draft.id);
    await send('Page.navigate', {url:page.href}, session);
    const original = await waitFor('draft editor did not show the three fixture attachments',
      () => evaluate(session, order), items => same(items, seeded));
    const persisted = async expected => {
      await waitFor('rendered order did not change', () => evaluate(session, order), items => same(items, expected));
      await waitFor('saved order did not change', async () => {
        const response = await action(session, {action:'POSTS_LIST'});
        return response?.drafts?.find(draft => draft.id === created.draft.id)?.items?.map(item => item.id);
      }, items => same(items, expected));
    };
    const points = await evaluate(session, `(() => {
      const cards = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const grip = cards[0].querySelector('[data-slot="post-media-grip"]');
      grip.scrollIntoView({block:'center', inline:'nearest'});
      const start = grip.getBoundingClientRect(), second = cards[1].getBoundingClientRect(), third = cards[2].getBoundingClientRect();
      const x = start.x + start.width / 2, y = start.y + start.height / 2;
      return {x, y, to:(second.right + third.left) / 2,
        hit:grip.contains(document.elementFromPoint(x,y)), locked:grip.getAttribute('aria-disabled') === 'true'};
    })()`);
    if (!points.hit || points.locked) throw Error('Draft fixture grip is not ready: ' + JSON.stringify(points));
    const mouse = (type, x, buttons) => send('Input.dispatchMouseEvent',
      {type, x, y:points.y, button:'left', buttons, clickCount:1}, session);
    await mouse('mousePressed', points.x, 1);
    await mouse('mouseMoved', points.to, 1);
    await waitFor('pointer did not mark the third attachment', () => evaluate(session,
      `document.querySelector('[data-drop="before"]')?.dataset.attachmentId`), id => id === original[2]);
    await mouse('mouseReleased', points.to, 0);
    await persisted([original[1], original[0], original[2]]);
    await evaluate(session, `document.querySelector(${JSON.stringify(selector + ':nth-child(2) [data-slot="post-media-grip"]')}).focus()`);
    for (const type of ['keyDown','keyUp']) {
      await send('Input.dispatchKeyEvent', {type, key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39}, session);
    }
    finalOrder = [original[1], original[2], original[0]];
    await persisted(finalOrder);
  });
  await withPage(page, session => waitFor('draft did not retain the order when reopened', () => evaluate(session, order), items => same(items, finalOrder)));
}
