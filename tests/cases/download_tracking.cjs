// Original integration assertions, run by test_suite.js in their original order with the same fixtures.
exports.verifySessionLifecycle = async function ({assert, mockChrome, sandbox, loadFreshBackgroundWorker}) {
  // 80. Storage session persistence: сохранение trackedDownloadIds в session storage и выживание при перезапуске SW
  {
    mockChrome.storage.session._store = {};
    sandbox.trackedDownloadIds.clear();

    await sandbox.addTrackedDownloadId(99901);
    const sessionData = await mockChrome.storage.session.get({ trackedDownloadIds: [] });
    const storedOk = Array.isArray(sessionData.trackedDownloadIds) && sessionData.trackedDownloadIds.includes(99901);

    // Симулируем выгрузку (suspension) service worker: новый контекст воркера с той же session storage выполняет стартовую регидрацию
    sandbox.trackedDownloadIds.clear();
    const restartedWorker = loadFreshBackgroundWorker(mockChrome.storage.session);

    // ID остаётся отслеживаемым после регидрации из session storage
    const survivesCheck = await restartedWorker.isTrackedDownloadId(99901);
    const countAfterRehydration = await restartedWorker.getTrackedDownloadCount();

    await restartedWorker.removeTrackedDownloadId(99901);
    const sessionAfterRemove = await mockChrome.storage.session.get({ trackedDownloadIds: [] });
    const isCleaned = !sessionAfterRemove.trackedDownloadIds.includes(99901);

    assert(
      storedOk && survivesCheck && countAfterRehydration === 1 && isCleaned,
      'storage session: trackedDownloadIds персистятся в session storage и выдерживают suspension'
    );
  }

  // 81. USER_CANCELED handling: отмена пользователем не показывает ERR и корректно восстанавливает бейдж
  {
    await sandbox.setBadge('', null);
    mockChrome._badgeHistory = [];
    mockChrome.storage.session._store = {};
    sandbox.trackedDownloadIds.clear();

    await sandbox.addTrackedDownloadId(88801);
    await sandbox.setBadge('DL', '#9333ea');

    await mockChrome.downloads._onChangedCb({
      id: 88801,
      state: { current: 'interrupted', previous: 'in_progress' },
      error: { current: 'USER_CANCELED', previous: null }
    });

    const hadErr = mockChrome._badgeHistory.some(b => b.text === 'ERR');
    const isBadgeRestored = mockChrome._lastBadgeText === '';
    const isRemoved = !(await sandbox.isTrackedDownloadId(88801));

    assert(
      !hadErr && isBadgeRestored && isRemoved,
      'cancellation: USER_CANCELED не показывает ERR и возвращает бейдж в исходное состояние'
    );
  }

  // 82. Badge concurrency: при завершении одной загрузки бейдж возвращается к DL, если другие активны
  {
    await sandbox.setBadge('', null);
    mockChrome._badgeHistory = [];
    mockChrome.storage.session._store = {};
    sandbox.trackedDownloadIds.clear();

    // Запускаем две параллельные загрузки
    await sandbox.addTrackedDownloadId(77701);
    await sandbox.addTrackedDownloadId(77702);
    await sandbox.setBadge('DL', '#9333ea');

    // A peer completion must keep the busy phase without a transient OK.
    await mockChrome.downloads._onChangedCb({
      id: 77701,
      state: { current: 'complete', previous: 'in_progress' }
    });
    const keptBusy = mockChrome._lastBadgeText === 'DL' && !mockChrome._badgeHistory.some(b => b.text === 'OK');

    // По истечении таймера (или при явном вызове restoreOrClearBadge) бейдж ДОЛЖЕН вернуться к 'DL'
    await sandbox.restoreOrClearBadge();
    const restoredDl = mockChrome._lastBadgeText === 'DL' && mockChrome._lastBadgeColor === '#9333ea';

    // Теперь отменяем оставшуюся вторую загрузку через USER_CANCELED: бейдж должен очиститься, т.к. активных больше нет
    await mockChrome.downloads._onChangedCb({
      id: 77702,
      state: { current: 'interrupted', previous: 'in_progress' },
      error: { current: 'USER_CANCELED' }
    });
    const clearedAll = mockChrome._lastBadgeText === '';

    assert(
      keptBusy && restoredDl && clearedAll,
      'badge concurrency: завершение одной загрузки возвращает DL пока активны другие, отмена не сбивает чужой статус'
    );
  }

};

exports.verifyTrackingRaces = async function ({assert, mockChrome, sandbox, loadFreshBackgroundWorker}) {
  // ── Test 259: tracked download reader synchronization & resurrection prevention (STAB-05) ──
  // While removeTrackedDownloadId is in flight, an asynchronous storage read by getTrackedDownloadCount or isTrackedDownloadId
  // saw stale persisted data and added the removed id back into memory. The removal write subsequently emptied storage but
  // left the resurrected id in trackedDownloadIds, sticking the DL badge permanently on.
  {
    console.log('\n--- Test 259: tracked download reader synchronization & resurrection prevention ---');
    const prevGet259 = mockChrome.storage.session.get;
    const prevSet259 = mockChrome.storage.session.set;
    let getDelay259 = 8;
    let setDelay259 = 4;
    let injectGetError259 = false;

    mockChrome.storage.session.get = async (...a) => {
      if (injectGetError259) {
        injectGetError259 = false;
        throw new Error('STORAGE_SIMULATED_GET_ERROR');
      }
      const snapshot = JSON.parse(JSON.stringify(await prevGet259(...a)));
      if (getDelay259 > 0) await new Promise((r) => setTimeout(r, getDelay259));
      return snapshot;
    };
    mockChrome.storage.session.set = async (...a) => {
      if (setDelay259 > 0) await new Promise((r) => setTimeout(r, setDelay259));
      return prevSet259(...a);
    };

    const getPersistedIds = async () => (await prevGet259({ trackedDownloadIds: [] })).trackedDownloadIds || [];

    try {
      // 259.1: getTrackedDownloadCount called during removeTrackedDownloadId must not resurrect the removed id
      await mockChrome.storage.session.set({ trackedDownloadIds: [] });
      sandbox.trackedDownloadIds.clear();

      await sandbox.addTrackedDownloadId(500123);
      const afterAdd = await getPersistedIds();
      assert(afterAdd.includes(500123) && sandbox.trackedDownloadIds.has(500123),
        '259.1a: id 500123 added and persisted');

      // Start removal without awaiting
      const removePromise1 = sandbox.removeTrackedDownloadId(500123);
      // Concurrently query count while removal's storage write is in flight
      const countInFlight = await sandbox.getTrackedDownloadCount();
      await removePromise1;

      const finalCount1 = await sandbox.getTrackedDownloadCount();
      const persisted1 = await getPersistedIds();

      assert(persisted1.length === 0, '259.1b: persisted storage is empty after removal');
      assert(!sandbox.trackedDownloadIds.has(500123), '259.1c: in-memory Set does not contain removed id 500123 (no resurrection)');
      assert(finalCount1 === 0, '259.1d: final tracked download count is 0');

      // 259.2: isTrackedDownloadId called during removeTrackedDownloadId must not resurrect the removed id
      await mockChrome.storage.session.set({ trackedDownloadIds: [] });
      sandbox.trackedDownloadIds.clear();

      await sandbox.addTrackedDownloadId(500124);
      assert(sandbox.trackedDownloadIds.has(500124), '259.2a: id 500124 added');

      const removePromise2 = sandbox.removeTrackedDownloadId(500124);
      const isTrackedInFlight = await sandbox.isTrackedDownloadId(500124);
      await removePromise2;

      const isTrackedFinal = await sandbox.isTrackedDownloadId(500124);
      const persisted2 = await getPersistedIds();

      assert(persisted2.length === 0, '259.2b: persisted storage is empty after removal');
      assert(!sandbox.trackedDownloadIds.has(500124), '259.2c: in-memory Set does not contain 500124 (no resurrection via isTrackedDownloadId)');
      assert(!isTrackedFinal, '259.2d: isTrackedDownloadId returns false after removal settles');

      // 259.3: Preservation of other active downloads during concurrent remove and count read
      await mockChrome.storage.session.set({ trackedDownloadIds: [] });
      sandbox.trackedDownloadIds.clear();

      await sandbox.addTrackedDownloadId(500201);
      await sandbox.addTrackedDownloadId(500202);

      const removePromise3 = sandbox.removeTrackedDownloadId(500201);
      await sandbox.getTrackedDownloadCount();
      await removePromise3;

      const persisted3 = await getPersistedIds();
      assert(persisted3.length === 1 && persisted3[0] === 500202, '259.3a: persisted storage retains active id 500202');
      assert(!sandbox.trackedDownloadIds.has(500201) && sandbox.trackedDownloadIds.has(500202),
        '259.3b: in-memory Set keeps 500202 and drops 500201');
      assert((await sandbox.getTrackedDownloadCount()) === 1, '259.3c: count is 1 for remaining active download');

      // 259.4: Queue recovery after storage read error
      injectGetError259 = true;
      let caughtError = false;
      try {
        await sandbox.getTrackedDownloadCount();
      } catch (e) {
        caughtError = true;
      }
      // Subsequent operations on the queue must continue to function normally
      await sandbox.addTrackedDownloadId(500203);
      assert(sandbox.trackedDownloadIds.has(500203), '259.4: queue recovers and processes subsequent add after storage error');
    } finally {
      mockChrome.storage.session.get = prevGet259;
      mockChrome.storage.session.set = prevSet259;
      await mockChrome.storage.session.set({ trackedDownloadIds: [] });
      sandbox.trackedDownloadIds.clear();
    }
  }

  // ── Test 260: the tracked-id reads and writes are ordered by the queue, not by a "queue is busy" flag (STAB-06) ──
  // A global "an update is running" flag let every unrelated call that arrived while storage was awaited skip the queue: a reader merged
  // the pre-removal storage snapshot back into the set (a finished id came back and the DL badge stayed on), and concurrent adds raced
  // each other's read-modify-write again. Barriers (deferred promises) hold a storage write at an exact point; storage answers a read
  // from the state at the time it was requested, as Chrome does.
  {
    console.log('\n--- Test 260: tracked ids: ordered reads/writes under suspended storage operations ---');
    const base260 = { get: mockChrome.storage.session.get, set: mockChrome.storage.session.set };
    const deferred260 = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
    const turns260 = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
    const prevWarn260 = sandbox.console.warn;
    sandbox.console.warn = () => {};
    let setHook260 = null;
    let getHook260 = null;
    mockChrome.storage.session.get = async (...a) => {
      const snapshot = JSON.parse(JSON.stringify(await base260.get(...a)));
      if (getHook260) await getHook260(a[0]);
      else await turns260(1);
      return snapshot;
    };
    mockChrome.storage.session.set = async (items) => {
      if (setHook260) await setHook260(items);
      return base260.set(items);
    };
    // holds the first write of the id list that matches `match`; `reached` resolves once the write is suspended
    const pauseWrite260 = (match) => {
      const reached = deferred260();
      const release = deferred260();
      let used = false;
      setHook260 = async (items) => {
        if (used || !Array.isArray(items.trackedDownloadIds) || !match(items.trackedDownloadIds)) return;
        used = true;
        reached.resolve();
        await release.promise;
      };
      return { reached: reached.promise, release: release.resolve };
    };
    const persisted260 = async () => (await base260.get({ trackedDownloadIds: [] })).trackedDownloadIds;
    const reset260 = async (ids = []) => {
      setHook260 = null;
      getHook260 = null;
      await sandbox.getTrackedDownloadCount();
      await base260.set({ trackedDownloadIds: ids.slice() });
      sandbox.trackedDownloadIds.clear();
      for (const id of ids) sandbox.trackedDownloadIds.add(id);
    };
    try {
      // 260.1 / 260.2: the reader arrives while the removal is already running and its write is suspended
      for (const [label, read] of [
        ['getTrackedDownloadCount', async () => (await sandbox.getTrackedDownloadCount()) === 0],
        ['isTrackedDownloadId', async () => (await sandbox.isTrackedDownloadId(500123)) === false]
      ]) {
        await reset260();
        await sandbox.addTrackedDownloadId(500123);
        const gate = pauseWrite260((list) => !list.includes(500123));
        const removal = sandbox.removeTrackedDownloadId(500123);
        await gate.reached;
        const reader = read();
        await turns260();
        gate.release();
        const [readerOk] = await Promise.all([reader, removal]);
        assert(readerOk === true, `260.1 (${label}): a read made while the removal is suspended does not bring the finished id back`);
        assert(!sandbox.trackedDownloadIds.has(500123) && (await persisted260()).length === 0 && (await sandbox.getTrackedDownloadCount()) === 0,
          `260.2 (${label}): once the removal settles the id is gone from memory and storage`);
      }

      // 260.3: adds that arrive while the first write is suspended are all persisted and counted
      await reset260();
      {
        const gate = pauseWrite260((list) => list.includes(600001));
        const first = sandbox.addTrackedDownloadId(600001);
        await gate.reached;
        const others = [sandbox.addTrackedDownloadId(600002), sandbox.addTrackedDownloadId(600003)];
        await turns260();
        gate.release();
        await Promise.all([first, ...others]);
        const list = await persisted260();
        assert([600001, 600002, 600003].every((id) => list.includes(id)) && list.length === 3 && (await sandbox.getTrackedDownloadCount()) === 3,
          '260.3: three registrations overlapping a suspended write are all persisted (no lost update)');
      }

      // 260.4: another active download survives the removal of a finished one made while a reader and an add are queued around it
      await reset260([700001, 700002]);
      {
        const gate = pauseWrite260((list) => !list.includes(700001));
        const removal = sandbox.removeTrackedDownloadId(700001);
        await gate.reached;
        const count = sandbox.getTrackedDownloadCount();
        const add = sandbox.addTrackedDownloadId(700003);
        await turns260();
        gate.release();
        await Promise.all([count, removal, add]);
        const list = await persisted260();
        assert(list.length === 2 && list.includes(700002) && list.includes(700003) && !list.includes(700001)
          && sandbox.trackedDownloadIds.size === 2 && sandbox.trackedDownloadIds.has(700002) && sandbox.trackedDownloadIds.has(700003),
          '260.4: the other active downloads stay tracked and persisted, the finished one does not');
      }

      // 260.5: a restarted worker whose startup hydration still waits for storage, then the terminal removal of a listed id
      await reset260([800001, 800002]);
      {
        const readGate = deferred260();
        getHook260 = async () => { await readGate.promise; };
        const worker = loadFreshBackgroundWorker(mockChrome.storage.session);
        const removal = worker.removeTrackedDownloadId(800001);
        const reader = worker.isTrackedDownloadId(800001);
        await turns260();
        getHook260 = null;
        readGate.resolve();
        await removal;
        assert((await reader) === false && !worker.trackedDownloadIds.has(800001) && worker.trackedDownloadIds.has(800002)
          && JSON.stringify(await persisted260()) === JSON.stringify([800002]),
          '260.5: ids listed by a late hydration are kept, except the one removed meanwhile');
      }

      // 260.6: a failing storage read or write neither loses the in-memory state nor blocks the queue
      await reset260([900001]);
      {
        setHook260 = async () => { throw new Error('STORAGE_SIMULATED_SET_ERROR'); };
        await sandbox.removeTrackedDownloadId(900001);
        assert(!sandbox.trackedDownloadIds.has(900001), '260.6a: a failed write of the removal still drops the id from memory');
        setHook260 = null;
        let failedOnce = false;
        getHook260 = async () => { if (!failedOnce) { failedOnce = true; throw new Error('STORAGE_SIMULATED_GET_ERROR'); } };
        await sandbox.addTrackedDownloadId(900002);
        getHook260 = null;
        await sandbox.addTrackedDownloadId(900003);
        assert(sandbox.trackedDownloadIds.has(900002) && sandbox.trackedDownloadIds.has(900003) && (await persisted260()).includes(900003)
          && (await sandbox.getTrackedDownloadCount()) === 2 && (await sandbox.isTrackedDownloadId(900002)) === true,
          '260.6b: after a failed read the queue keeps working and the active ids stay counted');
      }

      // Failed writes must be retried with the complete authoritative snapshot, including after a worker restart.
      await reset260();
      {
        let fail = true;
        setHook260 = async () => { if (fail) { fail = false; throw new Error('STORAGE_SIMULATED_SET_ERROR'); } };
        await sandbox.addTrackedDownloadId(920001);
        await sandbox.addTrackedDownloadId(920002);
        setHook260 = null;
        const list = await persisted260();
        const restarted = loadFreshBackgroundWorker(mockChrome.storage.session, async ({id}) => [{id, state:'in_progress'}]);
        assert(list.length === 2 && [920001, 920002].every(id => list.includes(id))
          && await restarted.isTrackedDownloadId(920001) && await restarted.isTrackedDownloadId(920002),
          '260.6c: a failed add is included in the next successful snapshot and survives a restart');
      }
      await reset260([930001, 930002]);
      {
        setHook260 = async () => { throw new Error('STORAGE_SIMULATED_SET_ERROR'); };
        await sandbox.removeTrackedDownloadId(930001);
        setHook260 = null;
        await sandbox.getTrackedDownloadCount();
        const list = await persisted260();
        assert(list.length === 1 && list[0] === 930002,
          '260.6d: a later operation retries a failed removal without losing the other download');
      }

      // A metadata-only event must not perform tracking or offscreen storage work.
      {
        let reads = 0, searches = 0;
        const previousSearch = mockChrome.downloads.search;
        mockChrome.downloads.search = async (...args) => { searches++; return previousSearch(...args); };
        getHook260 = async () => { reads++; };
        try {
          await mockChrome.downloads._onChangedCb({id: 940001, filename: {current: 'renamed'}});
          assert(reads === 0 && searches === 0, '260.6e: nonterminal download changes skip storage and tracking reconciliation');
        } finally {
          mockChrome.downloads.search = previousSearch;
          getHook260 = null;
        }
      }

      // 260.7: a completion flash that starts while the badge restore waits for the queue is not overwritten
      await reset260([910001]);
      {
        mockChrome._lastBadgeText = '';
        const gate = pauseWrite260((list) => !list.includes(910001));
        const removal = sandbox.removeTrackedDownloadId(910001);
        await gate.reached;
        const restore = sandbox.restoreOrClearBadge();
        await turns260();
        await sandbox.flashBadge('OK', '#22c55e');
        gate.release();
        await Promise.all([restore, removal]);
        assert(mockChrome._lastBadgeText === 'OK', '260.7: a restore that was waiting does not overwrite the OK flash shown meanwhile');
        await sandbox.setBadge('', null);
      }
    } finally {
      setHook260 = null;
      getHook260 = null;
      mockChrome.storage.session.get = base260.get;
      mockChrome.storage.session.set = base260.set;
      sandbox.console.warn = prevWarn260;
      await base260.set({ trackedDownloadIds: [] });
      sandbox.trackedDownloadIds.clear();
    }
  }

};
