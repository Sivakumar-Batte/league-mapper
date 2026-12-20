/* Load as a classic script after the existing harness script and before </body>.
   Covers: the mainbet_id column, the Name conversions window and its effect on a loaded report,
   and the Copy name button for unmapped teams. No network. */
(function () {
  const SHEET = 'Cloned_events_details';
  const NEW_HEADERS = HEADERS.map(h => h === 'Id' ? 'mainbet_id' : h);
  const parse = aoa => M.PDC.parseWorkbook(makeWb([[SHEET, aoa]]));
  const el = id => M.doc.getElementById(id);
  function rowFor(id, region, comp) {
    return row(id, '07/12/2026 14:30', region || 'Spain', comp || 'ACB', '71234567', 'Alpha - Beta', 'Alpha - Beta');
  }
  function mappings() {
    return { leagues: [league('Basketball', 'Spain', 'ACB')],
             teams: [team('Basketball', 'Spain', 'ACB', 'Alpha', 'Alpha', ''), team('Basketball', 'Spain', 'ACB', 'Beta', 'Beta', '')] };
  }
  function withAliases(fn) {
    return async () => {
      const p = M.PDC, saved = p.getAliasLayers(), savedFetch = p.fetchImpl;
      try { p.setAliasLayers({ team: [], personal: [], hiddenTeam: [] }); await fn(p); }
      finally { p.setAliasLayers(saved); p.fetchImpl = savedFetch; p.mappings = null; p.reset(); }
    };
  }

  /* ---------------- mainbet_id ---------------- */
  test('mainbet_id', 'the mainbet_id column is read as the event id', () => {
    const res = parse([NEW_HEADERS, rowFor('555')]);
    assert(res.ok, res.errors.join()); eq(res.records[0].id, '555');
  });
  test('mainbet_id', 'older reports that still use Id are accepted', () => {
    const res = parse([HEADERS, rowFor('556')]);
    assert(res.ok, res.errors.join()); eq(res.records[0].id, '556');
  });
  test('mainbet_id', 'when both columns exist, mainbet_id is used and Id is ignored', () => {
    const res = parse([NEW_HEADERS.concat('Id'), rowFor('777').concat('999')]);
    assert(res.ok, res.errors.join()); eq(res.records[0].id, '777');
  });
  test('mainbet_id', 'a report with neither column is refused and the message names mainbet_id', () => {
    const drop = NEW_HEADERS.indexOf('mainbet_id');
    const cut = r => r.filter((_, i) => i !== drop);
    const res = parse([cut(NEW_HEADERS), cut(rowFor('1'))]);
    assert(!res.ok && /mainbet_id/.test(res.errors[0]), res.errors.join());
  });
  test('mainbet_id', 'the results table, details, CSV and warnings say mainbet_id', () => {
    const p = M.PDC;
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, rowFor('')]]]), 'm.xlsx');
    eq(M.doc.querySelector('#pdc-table thead th').textContent.trim(), 'mainbet_id');
    assert(/Missing mainbet_id/.test(p.records[0].issue), p.records[0].issue);
    assert(p.resultsCsv(false).split('\r\n')[0].includes('"mainbet_id"'), 'CSV header');
    assert(!/BCM ID/.test(M.doc.getElementById('pdc-results').textContent), 'old label still shown');
  });

  /* ---------------- name conversions ---------------- */
  test('name conversions', 'a country conversion is applied while reading the file and the file value is kept', withAliases(async p => {
    assert(p.addAlias('country', 'Espa\u00F1a', 'Spain').ok);
    const res = parse([NEW_HEADERS, rowFor('1', 'espa\u00F1a')]);
    eq(res.records[0].region, 'Spain'); eq(res.records[0].originalRegion, 'espa\u00F1a');
  }));
  test('name conversions', 'adding a conversion fixes a checked report and checks it again with no new request', withAliases(async p => {
    const m = mappings(); p.setMappings(m.leagues, m.teams, 'test');
    let calls = 0; p.fetchImpl = () => { calls++; return Promise.reject(new Error('no network')); };
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, rowFor('1', 'Spain', 'Old ACB')]]]), 'a.xlsx');
    const out = await p.checkEvents();
    assert(out.ok, out.error); eq(p.records[0].status, 'High');
    assert(/League Not Found/.test(p.records[0].resultIssue), p.records[0].resultIssue);
    assert(p.addAlias('competition', 'old acb', 'ACB').ok, 'case is ignored');
    await p.reapplyAliases();
    eq(p.records[0].status, 'Correct'); eq(p.records[0].competition, 'ACB'); eq(p.records[0].originalCompetition, 'Old ACB');
    assert(p.checked, 'still checked'); eq(calls, 0, 'requests');
    assert(p.removeAlias('competition', 'Old ACB'));
    await p.reapplyAliases();
    eq(p.records[0].status, 'High', 'back to league not found');
  }));
  test('name conversions', 'a conversion added before checking updates the table and leaves the report unchecked', withAliases(async p => {
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, rowFor('1', 'Spain', 'Old ACB')]]]), 'a.xlsx');
    p.addAlias('competition', 'Old ACB', 'ACB'); await p.reapplyAliases();
    assert(!p.checked, 'not checked'); eq(p.records[0].status, 'Pending');
    assert(/Old ACB/.test(cellsOf(bodyRows()[0])[C.comp]) && /ACB/.test(cellsOf(bodyRows()[0])[C.comp]), cellsOf(bodyRows()[0])[C.comp]);
  }));
  test('name conversions', 'bad entries are refused and a repeated old name updates the entry', withAliases(async p => {
    assert(!p.addAlias('country', '', 'x').ok, 'empty old');
    assert(!p.addAlias('country', 'x', '  ').ok, 'empty new');
    assert(!p.addAlias('country', 'Same', ' same ').ok, 'same name');
    assert(!p.addAlias('team', 'a', 'b').ok, 'unknown type');
    assert(!p.addAlias('country', 'a'.repeat(201), 'b').ok, 'too long');
    eq(p.getAliases().length, 0);
    assert(p.addAlias('country', 'Old', 'New1').ok);
    const again = p.addAlias('country', 'OLD', 'New2');
    assert(again.ok && again.updated, 'updated'); eq(p.getAliases().length, 1); eq(p.getAliases()[0].to, 'New2');
  }));
  test('name conversions', 'conversions are saved in the browser and never mix league with country', withAliases(async p => {
    p.addAlias('competition', 'Same Name', 'League Version'); p.addAlias('country', 'Same Name', 'Country Version');
    const stored = JSON.parse(M.win.localStorage.getItem('pdc_name_conversions_v2')).personal;
    eq(stored.length, 2); eq(JSON.stringify(stored), JSON.stringify(p.getAliases()));
    const res = parse([NEW_HEADERS, rowFor('1', 'Same Name', 'Same Name')]);
    eq(res.records[0].region, 'Country Version'); eq(res.records[0].competition, 'League Version');
  }));
  test('name conversions', 'the window opens, adds, shows and removes a conversion', withAliases(async p => {
    const dlg = el('pdc-aliases');
    el('pdc-aliases-open').click(); assert(dlg.open, 'dialog open');
    el('pdc-alias-type').value = 'country'; el('pdc-alias-from').value = 'Georgia B'; el('pdc-alias-to').value = 'Georgien B';
    el('pdc-alias-form').dispatchEvent(new M.win.Event('submit', { bubbles: true, cancelable: true }));
    assert(/Georgia B/.test(el('pdc-alias-body').textContent) && /Georgien B/.test(el('pdc-alias-body').textContent), 'row shown');
    assert(/Added/.test(el('pdc-alias-msg').textContent), el('pdc-alias-msg').textContent);
    eq(el('pdc-aliases-count').textContent, '1'); eq(el('pdc-alias-from').value, '');
    el('pdc-alias-from').value = 'Same'; el('pdc-alias-to').value = 'same';
    el('pdc-alias-form').dispatchEvent(new M.win.Event('submit', { bubbles: true, cancelable: true }));
    assert(el('pdc-alias-msg').classList.contains('error'), 'error shown');
    el('pdc-alias-body').querySelector('button[data-type]').click();
    eq(p.getAliases().length, 0); assert(/No conversions yet/.test(el('pdc-alias-body').textContent));
    el('pdc-aliases-close').click(); assert(!dlg.open, 'dialog closed');
  }));

  /* ---------------- league conversions are scoped by country ---------------- */
  test('name conversions', 'a league conversion with a country applies only to that country', withAliases(async p => {
    assert(p.addAlias('competition', 'Premier League', 'English Premier League', 'England').ok);
    const res = parse([NEW_HEADERS, rowFor('1', 'England', 'Premier League'), rowFor('2', 'Scotland', 'Premier League')]);
    eq(res.records[0].competition, 'English Premier League'); eq(res.records[1].competition, 'Premier League', 'other country unchanged');
  }));
  test('name conversions', 'a conversion with a country wins over one with no country, which still covers other countries', withAliases(async p => {
    p.addAlias('competition', 'Premier League', 'Any PL'); p.addAlias('competition', 'Premier League', 'English PL', 'england');
    const res = parse([NEW_HEADERS, rowFor('1', 'England', 'Premier League'), rowFor('2', 'Scotland', 'Premier League')]);
    eq(res.records[0].competition, 'English PL'); eq(res.records[1].competition, 'Any PL'); eq(p.getAliases().length, 2);
  }));
  test('name conversions', 'the country can be written as in the file or as converted', withAliases(async p => {
    p.addAlias('country', 'Georgia', 'Georgien');
    p.addAlias('competition', 'Superliga', 'Georgian Superliga', 'Georgien');
    p.addAlias('competition', 'Cup', 'Georgian Cup', 'Georgia');
    const res = parse([NEW_HEADERS, rowFor('1', 'Georgia', 'Superliga'), rowFor('2', 'Georgia', 'Cup'), rowFor('3', 'Georgien', 'Cup')]);
    eq(res.records[0].region, 'Georgien'); eq(res.records[0].competition, 'Georgian Superliga');
    eq(res.records[1].competition, 'Georgian Cup'); eq(res.records[2].competition, 'Cup', 'not the same country text');
  }));
  test('name conversions', 'a loaded report is re-read with the country scope, and entries are removed one country at a time', withAliases(async p => {
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, rowFor('1', 'England', 'Premier League'), rowFor('2', 'Scotland', 'Premier League')]]]), 'a.xlsx');
    p.addAlias('competition', 'Premier League', 'English PL', 'England'); await p.reapplyAliases();
    eq(p.records[0].competition, 'English PL'); eq(p.records[1].competition, 'Premier League');
    p.addAlias('competition', 'Premier League', 'Scottish PL', 'Scotland'); await p.reapplyAliases();
    eq(p.records[1].competition, 'Scottish PL');
    assert(!p.removeAlias('competition', 'Premier League', 'Wales'), 'no such country');
    assert(p.removeAlias('competition', 'Premier League', 'England'));
    await p.reapplyAliases();
    eq(p.records[0].competition, 'Premier League'); eq(p.records[1].competition, 'Scottish PL');
  }));
  test('name conversions', 'older saved entries without a country still apply to every country', withAliases(async p => {
    p.setAliases([{ type: 'competition', from: 'Old Cup', to: 'New Cup' }]);
    eq(p.getAliases()[0].country, '');
    const res = parse([NEW_HEADERS, rowFor('1', 'Spain', 'Old Cup'), rowFor('2', 'Italy', 'Old Cup')]);
    eq(res.records[0].competition, 'New Cup'); eq(res.records[1].competition, 'New Cup');
  }));
  test('name conversions', 'the window takes a country for a league, disables it for a country conversion, and shows it in the list', withAliases(async p => {
    const submit = () => el('pdc-alias-form').dispatchEvent(new M.win.Event('submit', { bubbles: true, cancelable: true }));
    el('pdc-aliases-open').click();
    el('pdc-alias-type').value = 'competition'; el('pdc-alias-type').dispatchEvent(new M.win.Event('change'));
    assert(!el('pdc-alias-country').disabled, 'country enabled for League');
    el('pdc-alias-type').value = 'competition'; el('pdc-alias-country').value = 'England'; el('pdc-alias-from').value = 'PL'; el('pdc-alias-to').value = 'English PL'; submit();
    el('pdc-alias-country').value = 'Scotland'; el('pdc-alias-from').value = 'PL'; el('pdc-alias-to').value = 'Scottish PL'; submit();
    eq(p.getAliases().length, 2, 'same league name in two countries is two entries');
    assert(/England/.test(el('pdc-alias-body').textContent) && /Scotland/.test(el('pdc-alias-body').textContent), 'countries listed');
    eq(el('pdc-alias-country').value, 'Scotland', 'country kept for the next league');
    el('pdc-alias-type').value = 'country'; el('pdc-alias-type').dispatchEvent(new M.win.Event('change'));
    assert(el('pdc-alias-country').disabled && el('pdc-alias-country').value === '', 'disabled and cleared for Country');
    const england = Array.from(el('pdc-alias-body').querySelectorAll('button[data-type]')).find(b => b.getAttribute('data-country') === 'England');
    england.click();
    eq(JSON.stringify(p.getAliases().map(e => e.country)), '["Scotland"]', 'only the England entry removed');
    el('pdc-aliases-close').click();
  }));
  /* ---------------- same team under two BCM names ---------------- */
  const pairRow = bcm => row('1', '07/12/2026 14:30', 'Spain', 'ACB', '71234567', 'Alpha - Beta', bcm);
  test('same team', 'a declared pair accepts the duplicate BCM name for that country and league only, in either order', withAliases(async p => {
    const m = mappings(); p.setMappings(m.leagues, m.teams, 'test');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, pairRow('Alpha FC - Beta')]]]), 't.xlsx');
    await p.checkEvents();
    eq(p.records[0].status, 'Critical', 'before'); assert(/Team Mismatch/.test(p.records[0].resultIssue), p.records[0].resultIssue);
    assert(p.addTeamPair('Spain', 'Other League', 'Alpha', 'Alpha FC').ok); await p.reapplyAliases();
    eq(p.records[0].status, 'Critical', 'a pair for another league does not apply');
    assert(p.addTeamPair('spain', 'acb', 'Alpha FC', 'Alpha').ok); await p.reapplyAliases();
    eq(p.records[0].status, 'Correct', 'after');
    assert(/Accepted as the same team: "Alpha" and "Alpha FC"/.test(p.records[0].resultIssue), p.records[0].resultIssue);
    assert(p.removeTeamPair('Spain', 'ACB', 'Alpha', 'Alpha FC')); await p.reapplyAliases();
    eq(p.records[0].status, 'Critical', 'removed');
  }));
  test('same team', 'a pair does not hide a reversed fixture or a different wrong team', withAliases(async p => {
    const m = mappings(); p.setMappings(m.leagues, m.teams, 'test');
    p.addTeamPair('Spain', 'ACB', 'Alpha', 'Alpha FC');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, pairRow('Beta - Alpha FC')]]]), 'r.xlsx');
    await p.checkEvents();
    eq(p.records[0].status, 'Critical'); assert(/Home\/Away Reversed/.test(p.records[0].resultIssue), p.records[0].resultIssue);
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, pairRow('Gamma - Beta')]]]), 'w.xlsx');
    await p.checkEvents();
    eq(p.records[0].status, 'Critical'); assert(/Team Mismatch/.test(p.records[0].resultIssue), p.records[0].resultIssue);
  }));
  test('same team', 'a pair needs a country, a league and two different names, and is saved with the other entries', withAliases(async p => {
    assert(!p.addTeamPair('', 'ACB', 'a', 'b').ok, 'no country');
    assert(!p.addTeamPair('Spain', '', 'a', 'b').ok, 'no league');
    assert(!p.addTeamPair('Spain', 'ACB', 'a', '').ok, 'no second name');
    assert(!p.addTeamPair('Spain', 'ACB', 'Same', ' same ').ok, 'same names');
    eq(p.getAliases().length, 0);
    assert(p.addTeamPair('Spain', 'ACB', 'A', 'B').ok);
    const again = p.addTeamPair('Spain', 'ACB', 'b', 'a');
    assert(again.ok && again.updated, 'same pair in the other order updates'); eq(p.getAliases().length, 1);
    eq(JSON.parse(M.win.localStorage.getItem('pdc_name_conversions_v2')).personal[0].league, 'ACB');
    assert(!p.addAlias('team', 'a', 'b').ok, 'a pair cannot be added as a name conversion');
  }));
  test('same team', 'the window adds and removes a same-team pair and the report is checked again', withAliases(async p => {
    const m = mappings(); p.setMappings(m.leagues, m.teams, 'test');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, pairRow('Alpha FC - Beta')]]]), 'd.xlsx');
    await p.checkEvents(); eq(p.records[0].status, 'Critical');
    el('pdc-aliases-open').click();
    el('pdc-team-country').value = 'Spain'; el('pdc-team-league').value = 'ACB'; el('pdc-team-a').value = 'Alpha'; el('pdc-team-b').value = 'Alpha FC';
    el('pdc-team-form').dispatchEvent(new M.win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => p.records[0].status === 'Correct', 2000, 'report checked again');
    assert(/Alpha FC/.test(el('pdc-team-body').textContent) && /checked again/.test(el('pdc-team-msg').textContent), el('pdc-team-msg').textContent);
    el('pdc-team-body').querySelector('button[data-a]').click();
    await waitFor(() => p.records[0].status === 'Critical', 2000, 'back to mismatch');
    assert(/No pairs yet/.test(el('pdc-team-body').textContent));
    el('pdc-team-country').value = ''; el('pdc-team-form').dispatchEvent(new M.win.Event('submit', { bubbles: true, cancelable: true }));
    assert(el('pdc-team-msg').classList.contains('error'), 'error shown');
    el('pdc-aliases-close').click();
  }));
  /* ---------------- team list (shared file) ---------------- */
  const teamEntry = (from, to, country) => ({ type: 'competition', from, to, country: country || '' });
  const loadTeam = (p, team) => p.setAliasLayers({ team, personal: [], hiddenTeam: [], teamFileLoaded: true });
  test('team list', 'team entries apply, and an own entry can replace one until it matches again', withAliases(async p => {
    loadTeam(p, [teamEntry('Old ACB', 'ACB', 'Spain'), { type: 'country', from: 'Espana', to: 'Spain' }]);
    let res = parse([NEW_HEADERS, rowFor('1', 'Espana', 'Old ACB')]);
    eq(res.records[0].region, 'Spain'); eq(res.records[0].competition, 'ACB'); eq(p.unsharedCount(), 0);
    assert(p.addAlias('competition', 'Old ACB', 'Liga ACB', 'Spain').ok);
    res = parse([NEW_HEADERS, rowFor('1', 'Spain', 'Old ACB')]);
    eq(res.records[0].competition, 'Liga ACB', 'own entry replaces the team entry');
    eq(p.getAliases().length, 2); eq(p.unsharedCount(), 1);
    eq(p.aliasSource(p.getAliases().find(e => e.type === 'competition')), 'personal');
    assert(p.addAlias('competition', 'Old ACB', 'acb', 'Spain').ok);
    eq(p.unsharedCount(), 0, 'same as the team entry again, so nothing to share');
  }));
  test('team list', 'removing a team entry hides it here and leaves it out of the export until added back', withAliases(async p => {
    loadTeam(p, [teamEntry('Old ACB', 'ACB', 'Spain')]);
    eq(p.removeAlias('competition', 'Old ACB', 'Spain'), 'team');
    eq(p.getAliases().length, 0); eq(p.unsharedCount(), 1);
    eq(parse([NEW_HEADERS, rowFor('1', 'Spain', 'Old ACB')]).records[0].competition, 'Old ACB');
    assert(!/Old ACB/.test(p.teamFileText()), 'not exported');
    assert(p.addAlias('competition', 'Old ACB', 'ACB', 'Spain').ok);
    eq(p.getAliases().length, 1); eq(p.unsharedCount(), 0, 'adding it back un-hides it');
  }));
  test('team list', 'Export for team writes every active entry as a file the page can load', withAliases(async p => {
    loadTeam(p, [teamEntry('Old ACB', 'ACB', 'Spain'), teamEntry('Gone', 'X')]);
    p.addAlias('country', 'Georgia', 'Georgien'); p.addTeamPair('Spain', 'ACB', 'Alpha', 'Alpha FC'); p.removeAlias('competition', 'Gone', '');
    const text = p.teamFileText();
    assert(/^\/\* Priority Datafeed Check: team name conversions/.test(text) && /window\.PDC_TEAM_CONVERSIONS = \[/.test(text), text.slice(0, 200));
    const sandbox = {}; new M.win.Function('window', text)(sandbox);
    const list = sandbox.PDC_TEAM_CONVERSIONS;
    eq(list.length, 3); eq(list[0].type, 'country', 'sorted: countries first');
    assert(!list.some(e => e.from === 'Gone'), 'hidden entry left out');
    assert(list.some(e => e.type === 'team' && e.league === 'ACB'), 'pair included');
  }));
  test('team list', 'once the uploaded file is loaded, own entries it contains are shared', withAliases(async p => {
    const win = M.win, savedTeam = win.PDC_TEAM_CONVERSIONS;
    try {
      loadTeam(p, []);
      p.addAlias('competition', 'Old ACB', 'ACB', 'Spain'); p.addAlias('country', 'Brasil', 'Brazil');
      eq(p.unsharedCount(), 2);
      const sandbox = {}; new win.Function('window', p.teamFileText())(sandbox);
      win.PDC_TEAM_CONVERSIONS = sandbox.PDC_TEAM_CONVERSIONS.filter(e => e.from !== 'Brasil');
      p.reloadAliases();
      eq(p.getAliasLayers().teamFileLoaded, true);
      eq(p.unsharedCount(), 1, 'only the entry missing from the file'); eq(p.getAliases().length, 2);
      eq(p.aliasSource(p.getAliases().find(e => e.from === 'Old ACB')), 'team');
    } finally { win.PDC_TEAM_CONVERSIONS = savedTeam; }
  }));
  test('team list', 'entries saved by the earlier version are kept as this computer\'s entries', withAliases(async p => {
    const win = M.win, ls = win.localStorage, savedTeam = win.PDC_TEAM_CONVERSIONS;
    const v1 = ls.getItem('pdc_name_conversions_v1'), v2 = ls.getItem('pdc_name_conversions_v2');
    try {
      win.PDC_TEAM_CONVERSIONS = [teamEntry('EuroLeague - Men', 'Euroleague Men')];
      ls.removeItem('pdc_name_conversions_v2');
      ls.setItem('pdc_name_conversions_v1', JSON.stringify([teamEntry('EuroLeague - Men', 'Euroleague Men'), teamEntry('1. Division', 'Division 1', 'Qatar')]));
      p.reloadAliases();
      eq(p.getAliases().length, 2); eq(p.unsharedCount(), 1, 'the copy of the team entry drops out');
      eq(p.aliasSource(p.getAliases().find(e => e.country === 'Qatar')), 'personal');
    } finally {
      win.PDC_TEAM_CONVERSIONS = savedTeam;
      if (v1 === null) ls.removeItem('pdc_name_conversions_v1'); else ls.setItem('pdc_name_conversions_v1', v1);
      if (v2 === null) ls.removeItem('pdc_name_conversions_v2'); else ls.setItem('pdc_name_conversions_v2', v2);
    }
  }));
  test('team list', 'without the team file the built-in list is used and the window says so', withAliases(async p => {
    const win = M.win, ls = win.localStorage, savedTeam = win.PDC_TEAM_CONVERSIONS, v2 = ls.getItem('pdc_name_conversions_v2');
    try {
      win.PDC_TEAM_CONVERSIONS = undefined; ls.removeItem('pdc_name_conversions_v2');
      p.reloadAliases();
      eq(p.getAliasLayers().teamFileLoaded, false); assert(p.getAliases().some(e => e.from === 'Georgia'), 'built-in list');
      el('pdc-aliases-open').click();
      assert(/did not load/.test(el('pdc-share-status').textContent), el('pdc-share-status').textContent);
      el('pdc-aliases-close').click();
    } finally {
      win.PDC_TEAM_CONVERSIONS = savedTeam;
      if (v2 === null) ls.removeItem('pdc_name_conversions_v2'); else ls.setItem('pdc_name_conversions_v2', v2);
    }
  }));
  test('team list', 'the window marks Team and Only me entries, counts unshared changes and exports', withAliases(async p => {
    loadTeam(p, [teamEntry('Old ACB', 'ACB', 'Spain')]);
    const savedDl = p.downloadTeamFile; let downloads = 0;
    try {
      p.downloadTeamFile = () => { downloads++; };
      el('pdc-aliases-open').click();
      assert(/Everything here is shared/.test(el('pdc-share-status').textContent), el('pdc-share-status').textContent);
      assert(/Team/.test(el('pdc-alias-body').textContent), 'team entry marked');
      el('pdc-alias-type').value = 'country'; el('pdc-alias-type').dispatchEvent(new M.win.Event('change'));
      el('pdc-alias-from').value = 'Brasil'; el('pdc-alias-to').value = 'Brazil';
      el('pdc-alias-form').dispatchEvent(new M.win.Event('submit', { bubbles: true, cancelable: true }));
      assert(/Only me/.test(el('pdc-alias-body').textContent), 'own entry marked');
      assert(/1 change on this computer is not shared yet/.test(el('pdc-share-status').textContent), el('pdc-share-status').textContent);
      const teamBtn = Array.from(el('pdc-alias-body').querySelectorAll('button[data-type]')).find(b => b.getAttribute('data-from') === 'Old ACB');
      teamBtn.click();
      assert(/team entry/.test(el('pdc-alias-msg').textContent), el('pdc-alias-msg').textContent);
      assert(/2 changes on this computer are not shared yet/.test(el('pdc-share-status').textContent), el('pdc-share-status').textContent);
      el('pdc-export-team').click();
      eq(downloads, 1); assert(/Upload it to GitHub/.test(el('pdc-alias-msg').textContent), el('pdc-alias-msg').textContent);
      el('pdc-aliases-close').click();
    } finally { p.downloadTeamFile = savedDl; }
  }));  /* ---------------- Day Checks: provider league ---------------- */
  const DAY_HEADERS = ['Day','Date','Time','Feed','Stream','Region','Sport','League','Court','Event','Trading Group','Trading Type','Mainbet_id','Feed_id'];
  const dayRow = (league, mainbet, feed, region) => ['Sa','05-12-2026','16:30','Sportradar','', region || 'Portugal','Basketball', league, '', 'A VS. B', '1 - TeamTrading', 'Team', mainbet, feed || ''];
  const ptRow = (id, comp, feed) => row(id, '05/12/2026 16:30', 'Portugal', comp, feed || '7' + id, 'Alpha - Beta', 'Alpha - Beta');
  function ptMappings() {
    const lg = (country, comp, br) => ({ id: comp + country, sport: 'Basketball', country, bcm_competition: comp, betradar: br, betgenius: 'N/A' });
    const two = comp => [team('Basketball', 'Portugal', comp, 'Alpha', 'Alpha', ''), team('Basketball', 'Portugal', comp, 'Beta', 'Beta', '')];
    return {
      leagues: [lg('Portugal', 'Campeonato Nacional 1. Divisao Feminina', '1. Divisao, Women'), lg('Portugal', 'Campeonato Nacional Liga Feminina', 'N/A'),
                lg('Portugal', 'Campeonato Nacional 1. Divisao', 'Campeonato Nacional 1. Divisao'), lg('Spain', 'Primera FEB', 'Super League')],
      teams: two('Campeonato Nacional Liga Feminina').concat(two('Campeonato Nacional 1. Divisao'), two('Campeonato Nacional 1. Divisao Feminina'))
    };
  }
  test('day checks', 'Day Checks rows are read by header name, from pasted text or from a sheet', () => {
    const p = M.PDC;
    const text = [DAY_HEADERS, dayRow('1. Divisao, Women', '20164053', '75623928'), dayRow('2. Divisao', '20163710')].map(r => r.join('\t')).join('\r\n');
    const res = p.parseDayChecks(p.dayRowsFromText(text));
    assert(res.ok, res.errors && res.errors.join()); eq(res.count, 2);
    eq(res.byId.get('20164053').league, '1. Divisao, Women'); eq(res.byFeed.get('75623928').league, '1. Divisao, Women');
    eq(p.parseDayChecks([DAY_HEADERS.map(h => ' ' + h.toLowerCase() + ' '), dayRow('X', 20164053)]).byId.get('20164053').league, 'X', 'numeric id, header case');
    const noHeader = p.parseDayChecks(p.dayRowsFromText(dayRow('X', '1').join('\t')));
    assert(!noHeader.ok && /header row/.test(noHeader.errors[0]), 'the header row is required');
    eq(p.parseDayChecks([DAY_HEADERS, dayRow('A', '5'), dayRow('B', '5'), dayRow('C', '6'), dayRow('C', '6')]).conflicts, 1, 'two leagues for one id');
    const wb = makeWb([['Other', [['x']]], ['Results', [DAY_HEADERS, dayRow('Liga', '7')]]]);
    eq(p.parseDayChecks(p.dayRowsFromWorkbook(wb)).byId.get('7').league, 'Liga', 'Results sheet found');
  });
  test('day checks', 'an event under a different BCM league than its provider league is Critical: Wrong League', withAliases(async p => {
    const m = ptMappings(); p.setMappings(m.leagues, m.teams, 'test');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, ptRow('101', 'Campeonato Nacional Liga Feminina'), ptRow('102', 'Campeonato Nacional 1. Divisao')]]]), 'c.xlsx');
    try {
      await p.setDayChecks(p.parseDayChecks([DAY_HEADERS, dayRow('1. Divisao, Women', '101'), dayRow('1. Divisao', '102')]), 'test');
      await p.checkEvents();
      const [a, b] = p.records;
      eq(a.providerLeague, '1. Divisao, Women'); eq(a.status, 'Critical'); eq(a.leagueCheck, 'wrong');
      assert(/^Wrong League: this match should be created under "Campeonato Nacional 1\. Divisao Feminina", not "Campeonato Nacional Liga Feminina" \(Sportradar league "1\. Divisao, Women" is "Campeonato Nacional 1\. Divisao Feminina" in League Mapper\)/.test(a.resultIssue), a.resultIssue);
      eq(b.status, 'Correct', 'a provider league missing from League Mapper does not change the result');
      assert(/League check: Sportradar league "1\. Divisao" is not linked to any League Mapper league in Portugal/.test(b.resultIssue), b.resultIssue);
      assert(/Wrong league:\s*1/.test(el('pdc-summary').textContent), el('pdc-summary').textContent);
      assert(/Provider: 1\. Divisao, Women/.test(bodyRows()[0].textContent), 'provider league shown under the competition');
      assert(p.resultsCsv(false).split('\r\n')[0].includes('"Provider league"'), 'CSV column');
    } finally { p.dayChecks = null; }
  }));
  test('day checks', 'a matching provider league adds nothing; a wrong league is reported when the BCM league is missing; other countries are ignored', withAliases(async p => {
    const m = ptMappings(); p.setMappings(m.leagues, m.teams, 'test');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, ptRow('201', 'Campeonato Nacional 1. Divisao Feminina'), ptRow('202', 'Old Women League'), ptRow('203', 'Campeonato Nacional 1. Divisao')]]]), 'c.xlsx');
    try {
      await p.setDayChecks(p.parseDayChecks([DAY_HEADERS, dayRow('1. Divisao, Women', '201'), dayRow('1. Divisao, Women', '202'), dayRow('Super League', '203')]), 'test');
      await p.checkEvents();
      const [ok, missing, other] = p.records;
      eq(ok.status, 'Correct'); eq(ok.resultIssue, ''); eq(ok.leagueCheck, 'ok');
      eq(missing.status, 'Critical'); assert(/^Wrong League: .*; League Not Found/.test(missing.resultIssue), missing.resultIssue);
      eq(other.status, 'Correct'); eq(other.leagueCheck, 'unmapped', 'Super League is only in Spain');
    } finally { p.dayChecks = null; }
  }));
  test('day checks', 'pasted in the panel, matched by Feed_id when mainbet_id differs, checked again, kept for the next report and cleared', withAliases(async p => {
    const m = ptMappings(); p.setMappings(m.leagues, m.teams, 'test');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, ptRow('301', 'Campeonato Nacional Liga Feminina', '75623928')]]]), 'c.xlsx');
    await p.checkEvents(); eq(p.records[0].status, 'Correct', 'before day checks');
    try {
      el('pdc-day-paste').value = [DAY_HEADERS, dayRow('1. Divisao, Women', '999', '75623928')].map(r => r.join('\t')).join('\n');
      el('pdc-day-use').click();
      await waitFor(() => /clone report records matched/.test(el('pdc-day-msg').textContent), 2000, 'loaded message');
      eq(p.records[0].status, 'Critical', 'checked again');
      assert(/1 of 1 clone report records matched/.test(el('pdc-day-msg').textContent) && /checked again/.test(el('pdc-day-msg').textContent), el('pdc-day-msg').textContent);
      assert(/Day checks: 1 event \(pasted rows\), matched to 1 clone record/.test(el('pdc-day-info').textContent) && !el('pdc-day-info').hidden, el('pdc-day-info').textContent);
      p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, ptRow('302', 'Campeonato Nacional Liga Feminina', '75623928')]]]), 'd.xlsx');
      eq(p.records[0].providerLeague, '1. Divisao, Women', 'kept for the next clone report');
      el('pdc-day-clear').click();
      await waitFor(() => /cleared/.test(el('pdc-day-msg').textContent), 2000, 'cleared message');
      assert(!p.dayChecks && p.records[0].providerLeague === '' && el('pdc-day-info').hidden, 'cleared');
      el('pdc-day-paste').value = 'no header row here'; el('pdc-day-use').click();
      assert(el('pdc-day-msg').classList.contains('error') && /header row/.test(el('pdc-day-msg').textContent), el('pdc-day-msg').textContent);
    } finally { p.dayChecks = null; el('pdc-day-paste').value = ''; }
  }));  test('day checks', 'without day checks: teams mapped only under another league of the country point to the wrong league', withAliases(async p => {
    const m = ptMappings();
    const teams = m.teams.filter(t => t.bcm_competition === 'Campeonato Nacional 1. Divisao Feminina');
    p.setMappings(m.leagues, teams, 'test');
    p.acceptWorkbook(makeWb([[SHEET, [NEW_HEADERS, ptRow('401', 'Campeonato Nacional Liga Feminina'),
      row('402', '05/12/2026 16:30', 'Portugal', 'Campeonato Nacional Liga Feminina', '7402', 'Alpha - Gamma', 'Alpha - Gamma'),
      row('403', '05/12/2026 16:30', 'Portugal', 'Campeonato Nacional Liga Feminina', '7403', 'Alpha - Beta', 'Alpha - Delta')]]]), 'c.xlsx');
    await p.checkEvents();
    const [a, b, c] = p.records;
    eq(a.status, 'Critical'); eq(a.unmappedTeams.length, 0, 'teams are not reported as missing');
    assert(/^Wrong League: this match should be created under "Campeonato Nacional 1\. Divisao Feminina", not "Campeonato Nacional Liga Feminina" \(both Sportradar teams are mapped/.test(a.resultIssue), a.resultIssue);
    assert(!/Unmapped Team/.test(a.resultIssue), a.resultIssue);
    eq(b.status, 'High', 'one team is missing everywhere: no league claim'); assert(/Unmapped Team/.test(b.resultIssue), b.resultIssue);
    assert(!/Wrong League/.test(c.resultIssue), 'the teams there do not match the BCM event: no league claim');
  }));  /* ---------------- Copy name ---------------- */
  test('copy name', 'Betradar upper case names become proper case; BetGenius and mixed case names are untouched', () => {
    const p = M.PDC, cases = [
      ['REAL MADRID', 'Real Madrid'], ['FC BARCELONA', 'FC Barcelona'], ['SAINT-ETIENNE', 'Saint-Etienne'],
      ["L'HOSPITALET", "L'Hospitalet"], ["PEOPLE'S TEAM", "People's Team"], ['BAYER 04 LEVERKUSEN', 'Bayer 04 Leverkusen'],
      ['REAL MADRID (W)', 'Real Madrid (W)'], ['ST. PETERSBURG', 'St. Petersburg'], ['CSKA MOSCOW', 'CSKA Moscow'],
      ['AL AHLY', 'Al Ahly'], ['BC KHIMIK-2', 'BC Khimik-2'], ['SPORTING DE GIJON', 'Sporting de Gijon'],
      ['LA ROCHELLE', 'La Rochelle'], ['LEVSKI U21', 'Levski U21']];
    cases.forEach(([from, to]) => eq(p.properCase(from), to, from));
    eq(p.feedNameForCopy('Sportradar', 'REAL MADRID'), 'Real Madrid');
    eq(p.feedNameForCopy('Sportradar', 'Unicaja malaga'), 'Unicaja malaga');
    eq(p.feedNameForCopy('BetGenius', 'REAL MADRID'), 'REAL MADRID');
    eq(p.feedNameForCopy('Sportradar', '1234'), '1234');
  });
  test('copy name', 'Copy name copies only the feed name; a blocked clipboard shows the name to select', async () => {
    const p = M.PDC, nav = M.win.navigator, saved = Object.fromEntries(['records', 'fileName', 'loaded', 'checked', 'mappings', 'skippedEmpty'].map(k => [k, p[k]]));
    let copied = null;
    try {
      Object.defineProperty(nav, 'clipboard', { configurable: true, value: { writeText: async t => { copied = t; } } });
      Object.assign(p, { fileName: 'x.xlsx', loaded: true, checked: true, skippedEmpty: 0, mappings: { loadedAt: 'now' },
        records: [{ id: '1', rowNumber: 2, status: 'High', provider: 'Sportradar', competition: 'ACB', region: 'Spain', sport: 'Basketball',
          mappedFeedEvent: 'REAL MADRID - Valencia BC', bcmEventName: 'A - B', date: '', dateIso: '',
          resultIssue: 'Unmapped Team: x', unmappedTeams: [
            { provider: 'Sportradar', providerTeam: 'REAL MADRID', side: 'home' },
            { provider: 'BetGenius', providerTeam: 'Valencia BC', side: 'away' }] }] });
      p.render();
      const buttons = Array.from(M.doc.querySelectorAll('#pdc-tbody button[data-copy]'));
      eq(buttons.length, 2); eq(M.doc.querySelectorAll('#pdc-tbody .clamp .unmapped').length, 0, 'buttons are outside the clamped text');
      eq(M.doc.querySelector('#pdc-tbody .unmapped b').textContent, 'Real Madrid', 'shows the name that will be copied');
      buttons[0].click(); await waitFor(() => /Copied/.test(buttons[0].nextElementSibling.textContent), 1000, 'copied note');
      eq(copied, 'Real Madrid', 'only the proper-case name');
      buttons[1].click(); await waitFor(() => copied === 'Valencia BC', 1000, 'second copy');
      eq(bodyRows()[0].getAttribute('aria-expanded'), 'false', 'row not toggled by the button');
      nav.clipboard.writeText = async () => { throw new Error('denied'); }; M.doc.execCommand = () => false;
      buttons[0].click(); await waitFor(() => buttons[0].nextElementSibling.querySelector('input.copy-fallback'), 1000, 'manual copy box');
      eq(buttons[0].nextElementSibling.querySelector('input.copy-fallback').value, 'Real Madrid');
    } finally {
      delete nav.clipboard; delete M.doc.execCommand;
      Object.assign(p, saved); p.render();
    }
  });
})();
