/* Load as a classic script after the existing harness script and before </body>.
   Covers the interactive layer: result chips, expandable rows, sortable headers,
   reset filters, drag and drop upload and the "/" shortcut. No network. */
(function () {
  const KEYS = ['records', 'fileName', 'loaded', 'checked', 'mappings', 'skippedEmpty', 'loadFile'];
  const el = id => M.doc.getElementById('pdc-' + id);
  function fixture() {
    const mk = (i, status, extra) => Object.assign({ id: 'id' + i, rowNumber: i + 2, competition: 'Cup ' + (i % 3), region: 'Spain',
      date: '01/03/2026', dateIso: '2026-03-01', provider: 'Sportradar', status, mappedFeedEvent: 'A' + i + ' - B' + i,
      bcmEventName: 'A' + i + ' - B' + i, sport: 'Basketball', feedId: '7000' + i }, extra || {});
    return [mk(0, 'Critical', { resultIssue: 'Team Mismatch: <b>x</b>; Second finding' }), mk(1, 'High', { unmappedTeams: [{ provider: 'Sportradar', providerTeam: 'Ghost FC', side: 'home' }] }),
      mk(2, 'Correct'), mk(3, 'Correct'), mk(4, 'Needs Review')];
  }
  function withState(fn) {
    return async () => {
      const p = M.PDC, saved = Object.fromEntries(KEYS.map(k => [k, p[k]]));
      try {
        Object.assign(p, { records: fixture(), fileName: 'x.xlsx', loaded: true, checked: true, skippedEmpty: 0, mappings: { loadedAt: 'now' } });
        ['search', 'severity', 'provider'].forEach(k => { el(k).value = ''; });
        el('sort').value = 'severity'; p.render();
        await fn(p);
      } finally {
        Object.assign(p, saved); ['search', 'severity', 'provider'].forEach(k => { el(k).value = ''; }); el('sort').value = 'severity'; p.render();
      }
    };
  }
  test('interactive', 'result chips show counts, filter on click and clear on second click', withState(async () => {
    const chips = Array.from(el('chips').querySelectorAll('button[data-sev]'));
    eq(chips.map(c => c.dataset.sev).join(','), 'Critical,High,Needs Review,Correct');
    assert(/Correct\s*2/.test(chips[3].textContent), chips[3].textContent);
    el('chips').querySelector('[data-sev="Correct"]').click();
    eq(bodyRows().length, 2, 'only Correct rows'); eq(el('severity').value, 'Correct');
    eq(el('chips').querySelector('[data-sev="Correct"]').getAttribute('aria-pressed'), 'true');
    assert(!el('reset').disabled, 'reset enabled while filtered');
    el('chips').querySelector('[data-sev="Correct"]').click();
    eq(bodyRows().length, 5, 'filter cleared'); assert(el('reset').disabled, 'reset disabled when unfiltered');
  }));
  test('interactive', 'Reset filters clears search, severity and provider', withState(async () => {
    el('search').value = 'id1'; el('search').dispatchEvent(new M.win.Event('input'));
    eq(bodyRows().length, 1, 'search narrows'); el('reset').click();
    eq(bodyRows().length, 5, 'all rows back'); eq(el('search').value, '');
  }));
  test('interactive', 'clicking or pressing Enter on a row opens and closes escaped details', withState(async () => {
    const first = () => bodyRows()[0];
    eq(first().getAttribute('aria-expanded'), 'false');
    first().click();
    let detail = M.doc.querySelector('#pdc-tbody tr.detail');
    assert(detail, 'detail row'); assert(/Findings/.test(detail.textContent) && /Second finding/.test(detail.textContent), detail.textContent);
    assert(/<b>x<\/b>/.test(detail.textContent) && !detail.querySelector('b'), 'finding text is escaped');
    eq(first().getAttribute('aria-expanded'), 'true');
    first().dispatchEvent(new M.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert(!M.doc.querySelector('#pdc-tbody tr.detail'), 'closed again');
    el('sort').value = 'severity'; first().click();
    eq(bodyRows().filter(r => !r.classList.contains('detail')).length, 5, 'data rows unchanged');
  }));
  test('interactive', 'clicking a sortable header sorts and marks the column', withState(async () => {
    const th = M.doc.querySelector('#pdc-table th[data-sort="competition"]');
    th.click(); eq(el('sort').value, 'competition');
    eq(th.getAttribute('aria-sort'), 'ascending');
    eq(cellsOf(bodyRows()[0])[C.comp], 'Cup 0');
    M.doc.querySelector('#pdc-table th[data-sort="row"]').click();
    eq(el('sort').value, 'row'); assert(!th.hasAttribute('aria-sort'), 'old marker removed');
    eq(Array.from(M.doc.querySelectorAll('#pdc-table thead th')).map(t => t.textContent.trim()).join('|'),
       EXPECTED_COLUMNS.join('|'), 'header labels unchanged');
  }));
  test('interactive', 'dropping a file onto the upload panel loads it like the file picker', withState(async p => {
    const file = new M.win.File(['x'], 'dropped.xlsx'), got = [];
    p.loadFile = f => { got.push(f.name); };
    const dt = new M.win.DataTransfer(); dt.items.add(file);
    const panel = M.doc.getElementById('pdc-upload');
    panel.dispatchEvent(new M.win.DragEvent('dragenter', { bubbles: true, dataTransfer: dt }));
    assert(panel.classList.contains('dragging'), 'drop highlight');
    panel.dispatchEvent(new M.win.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    eq(got.join(), 'dropped.xlsx'); assert(!panel.classList.contains('dragging'), 'highlight removed');
  }));
  test('interactive', 'pressing / outside a field focuses the search box', withState(async () => {
    const main = M.doc.getElementById('pdc-main'), was = main.hidden; main.hidden = false;
    try {
      M.doc.body.focus();
      M.doc.dispatchEvent(new M.win.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
      eq(M.doc.activeElement, el('search'));
    } finally { main.hidden = was; }
  }));
})();
