// Load before the harness script, then call registerPdcLifecycleRegressions() before its run section.
function registerPdcLifecycleRegressions() {
  const group = 'lifecycle';
  const workbook = () => makeWb([['Cloned_events_details', sampleRows()]]);
  function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }

  test(group, 'obsolete reader success and error leave the newest upload alone', async () => {
    const p = M.PDC, RealReader = M.win.FileReader, readers = [];
    M.win.FileReader = class { readAsArrayBuffer() { readers.push(this); } };
    try {
      p.acceptWorkbook(workbook(), 'original.xlsx');
      const old = p.loadFile({ name: 'old.xlsx', size: 10 });
      assert(!p.loaded && !p.checked && !p.records.length, 'old report still checkable');
      const other = p.loadFile({ name: 'other.xlsx', size: 10 });
      p.acceptWorkbook(workbook(), 'latest.xlsx');
      readers[0].onload({}); readers[1].onerror();
      assert(!(await old).ok && !(await other).ok, 'stale reader accepted');
      eq(p.fileName, 'latest.xlsx'); assert(p.loaded && !p.checked);
    } finally { M.win.FileReader = RealReader; p.reset(); }
  });

  test(group, 'identity switch while mappings load discards both data and late replies', async () => {
    const p = M.PDC, auth = stubAuth('active'), started = deferred(), body = deferred();
    let emit, calls = 0;
    auth.state.userId = 'first'; auth.onChange = cb => { emit = cb; return () => {}; };
    p.attachAuth(auth);
    try {
      await withConfig({ supabaseUrl: DEV, publishableKey: AKEY }, async () => {
        p.fetchImpl = () => ({ ok: true, status: 200, json() { if (++calls === 2) started.resolve(); return body.promise; } });
        p.acceptWorkbook(workbook(), 'first.xlsx');
        const check = p.checkEvents(); await started.promise;
        auth.state.userId = 'second'; emit(auth.getState()); // Same email, same gate.
        assert(!p.loaded && !p.checking && !p.mappings, 'old identity retained');
        p.acceptWorkbook(workbook(), 'second.xlsx');
        const message = text('pdc-message'); body.resolve([{ id: 1 }]);
        assert(!(await check).ok); eq(p.mappings, null); eq(text('pdc-message'), message);
        eq(p.fileName, 'second.xlsx'); assert(!p.checked);
      });
    } finally { p.fetchImpl = null; p.attachAuth(stubAuth('active')); }
  });

  test(group, 'cached checks skip reads; failed explicit refresh removes old verdicts', async () => {
    const p = M.PDC, m = baseMappings();
    try {
      await withConfig({ supabaseUrl: DEV, publishableKey: AKEY }, async () => {
        let calls = 0; p.fetchImpl = () => { ++calls; throw Error('offline'); };
        p.acceptWorkbook(workbook(), 'cache.xlsx'); p.setMappings(m.leagues, m.teams, 'test');
        assert((await p.checkEvents()).ok && (await p.checkEvents()).ok); eq(calls, 0);
        const issues = p.records.map(r => r.issue);
        assert(!(await p.refreshMappings()).ok && calls > 0); eq(p.mappings, null);
        assert(!p.checked && !p.checking && p.records.every((r,i) => r.status === 'Pending' && !r.resultIssue && !r.unmappedTeams && r.issue === issues[i]));
      });
    } finally { p.fetchImpl = null; p.clearSessionData(); }
  });

  for (const status of [200, 503]) test(group, 'deadline covers stalled ' + status + ' response body', async () => {
    const p = M.PDC, timeout = p.FETCH_TIMEOUT_MS;
    try {
      p.FETCH_TIMEOUT_MS = 10;
      const never = () => new Promise(() => {});
      p.fetchImpl = () => ({ status, ok: status === 200, text: never, json: never });
      let error; try { await p.fetchTable({ url: 'https://local.invalid', key: 'fake' }, 'teams', ['id']); } catch (e) { error = e; }
      assert(error && /timed out/i.test(error.message), 'missing body deadline');
    } finally { p.FETCH_TIMEOUT_MS = timeout; p.fetchImpl = null; }
  });
}
