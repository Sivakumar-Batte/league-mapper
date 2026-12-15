/* Load as a classic script after the existing harness script and before </body>.
   No network: records and refresh are stubbed. */
test('results UI', 'paginate, filter, sort and export all matching rows safely', () => {
  const p = M.PDC, el = id => M.doc.getElementById('pdc-' + id);
  const saved = Object.fromEntries(['records','fileName','loaded','checked','mappings','refreshMappings','skippedEmpty'].map(k => [k, p[k]]));
  const size = el('size').value;
  function change(id, value) {
    el(id).value = value;
    el(id).dispatchEvent(new M.win.Event(id === 'search' ? 'input' : 'change'));
  }
  try {
    const records = Array.from({length: 103}, (_, i) => ({id:'id' + i, rowNumber:i + 2,
      competition:'Cup', region:'Region', originalRegion:'Raw place', originalCompetition:'Raw cup',
      date:'01/03/2026', dateIso:'2026-03-01', provider:i % 2 ? 'BetGenius' : 'Sportradar',
      status:i % 2 ? 'Correct' : 'High', mappedFeedEvent:'A - B'}));
    Object.assign(records[102], {dateIso:'2025-12-01', date:'01/12/2025', issue:'bad input', bcmEventName:'  =1,"x"\ny', originalCompetition:'<img>'});
    let refreshes = 0;
    Object.assign(p, {records, fileName:'test.xlsx', loaded:true, checked:true, skippedEmpty:0, mappings:{loadedAt:'2026-03-01T00:00:00Z'}, refreshMappings:() => { refreshes++; }});
    p.render(); change('size', '50'); change('sort', 'row');
    el('next').click(); el('next').click();
    eq(bodyRows().length, 3, 'partial last page'); assert(el('next').disabled, 'last page');
    assert(el('tbody').textContent.includes('<img> → Cup') && !el('tbody').querySelector('img'), 'escaped original → alias');
    assert(bodyRows()[2].textContent.includes('104') && bodyRows()[2].textContent.includes('01/12/2025'), 'source row and date');
    assert(/Rows with quality warnings:\s*1\b/.test(el('summary').textContent), 'input warning summary');
    change('severity', 'High'); change('provider', 'Sportradar'); change('search', 'RAW PLACE'); change('sort', 'date');
    eq(bodyRows().length, 50, 'first filtered page'); assert(el('prev').disabled, 'filter resets page');
    eq(cellsOf(bodyRows()[0])[0], 'id102', 'date order');
    const filtered = p.resultsCsv(true), full = p.resultsCsv(false);
    eq((filtered.match(/"id\d+"/g) || []).length, 52, 'all filtered pages');
    eq((full.match(/"id\d+"/g) || []).length, 103, 'all records');
    assert(filtered.includes('"\'  =1,""x""\ny"'), 'formula neutralized and quotes/newline preserved');
    eq(records[0].id, 'id0', 'source order preserved');
    change('provider', 'BetGenius'); assert(el('export-filtered').disabled && !el('export-all').disabled, 'empty filtered export');
    assert(el('cache').textContent.includes(p.mappings.loadedAt), 'cache timestamp');
    el('refresh').click(); eq(refreshes, 1, 'delegates to refreshMappings');
  } finally { Object.assign(p, saved); el('size').value = size; p.render(); }
});

test('results UI', 'upload panel shrinks after checking and expands again with Change file', () => {
  const p = M.PDC, panel = M.doc.getElementById('pdc-upload'), saved = Object.fromEntries(['records','fileName','loaded','checked'].map(k => [k, p[k]]));
  try {
    Object.assign(p, {records:[{id:'1', status:'Correct', mappedFeedEvent:'A - B'}], fileName:'x.xlsx', loaded:true, checked:false});
    p.render(); assert(!panel.classList.contains('compact'), 'full before check');
    p.checked = true; p.render(); assert(panel.classList.contains('compact'), 'compact after check');
    assert(M.win.getComputedStyle(M.doc.getElementById('pdc-file')).display === 'none', 'file input hidden');
    M.doc.getElementById('pdc-change').click(); assert(!panel.classList.contains('compact'), 'expanded by Change file');
    p.checked = false; p.render(); p.checked = true; p.render(); assert(panel.classList.contains('compact'), 'compact again after next check');
  } finally { Object.assign(p, saved); p.render(); }
});