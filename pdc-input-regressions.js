/* Load before the browser harness; inside its scope call registerPdcInputRegressions(test, () => M). */
window.registerPdcInputRegressions = function (test, moduleAtRunTime) {
  'use strict';
  function eq(actual, expected) {
    if (actual !== expected) throw new Error(JSON.stringify(actual) + ' != ' + JSON.stringify(expected));
  }
  function check(name, run) {
    test('input regressions', name, function () {
      var m = moduleAtRunTime();
      var p = m.PDC, x = m.XLSX;
      var headers = ['Id','start_time','sport_name','region_name','competition_name','Feed_id','MappedFeedEvent','BCMEventName'];
      var row = ['0001','02/01/2026','Ice Hockey','Georgia','Euroleague - Men','7123','P - Q','A - B'];
      function parse(rows, change, dense) {
        var ws = x.utils.aoa_to_sheet(rows, {dense: !!dense});
        if (change) change(ws);
        return p.parseWorkbook({SheetNames:[p.SHEET_NAME], Sheets:{[p.SHEET_NAME]:ws}});
      }
      run(p, headers, row, parse);
    });
  }
  check('internal whitespace is kept and cannot manufacture a provider', function (p,h,r,parse) {
    ['7 123','1\t23','sr:match:\u200B123','sr:\u2060123'].forEach(function (id) {
      r[5] = id;
      var rec = parse([h,r]).records[0];
      eq(rec.feedId,id); eq(rec.provider,'Unknown'); eq(/internal whitespace/.test(rec.issue),true);
    });
    eq(p.providerOf('\u200b7123\u2060'),'Sportradar');
  });
  check('numeric precision warning starts at sixteen digits, not MAX_SAFE_INTEGER', function (p,h,r,parse) {
    [999999999999999,1000000000000000,'1000000000000000'].forEach(function (id,i) {
      r[0] = id; var rec = parse([h,r]).records[0];
      eq(/more than 15 digits/.test(rec.issue),i === 1); eq(rec.id,String(id));
    });
  });
  check('serial fractional seconds cannot advance midnight in either epoch', function (p) {
    var serial = (Date.UTC(2026,0,2) - Date.UTC(1899,11,30) - 100) / 86400000;
    eq(p.parseStartTime(serial).iso,'2026-01-01T23:59');
    eq(p.parseStartTime(serial - 1462,true).iso,'2026-01-01T23:59');
  });
  check('source aliases and canonical lookup values are both available', function (p,h,r,parse) {
    var rec = parse([h,r]).records[0];
    eq(rec.originalRegion,'Georgia'); eq(rec.region,'Georgien');
    eq(rec.originalCompetition,'Euroleague - Men'); eq(rec.competition,'Euroleague Men');
  });
  check('sparse gaps preserve row numbers without expanding !ref', function (p,h,r,parse) {
    [false,true].forEach(function (dense) {
      var result = parse([h,r],function (ws) {
        ws['!ref'] = 'A1:XFD1048576';
        if (dense) ws['!data'][999999] = [{t:'s',v:'002'}];
        else ws.A1000000 = {t:'s',v:'002'};
      },dense);
      eq(result.ok,true); eq(result.records.length,2); eq(result.records[1].rowNumber,1000000);
      eq(result.skippedEmpty,1048573); eq(/Missing Feed_id/.test(result.records[1].issue),true);
    });
  });
  check('required header ambiguity fails and optional-only rows are skipped', function (p,h,r,parse) {
    eq(/Duplicate required column/i.test(parse([h.concat(' ID '),r]).errors[0]),true);
    var result = parse([h.concat('event_name'),r,Array(8).fill('').concat('note')]);
    eq(result.records.length,1); eq(result.skippedEmpty,1);
  });
  check('repeated IDs retain all rows and distinguish agreement from conflict', function (p,h,r,parse) {
    var dup = parse([h,r,r]); eq(dup.records.length,2);
    dup.records.forEach(v => eq(/Duplicate mainbet_id.*Duplicate Feed_id/.test(v.issue),true));
    var other = r.slice(); other[0] = '1';
    var conflict = parse([h,r,other]);
    conflict.records.forEach(v => eq(/^Conflicting Feed_id/.test(v.issue),true));
    other[0] = r[0]; other[7] = 'A - C';
    parse([h,r,r,other]).records.forEach(v => eq(/Conflicting mainbet_id/.test(v.issue),true));
  });
  check('sport collisions and one-sided reversal cannot claim a match or full swap', function (p,h,r,parse) {
    var rec = parse([h,r]).records[0];
    function index(sport) {
      var l = {sport:sport,country:rec.region,bcm_competition:rec.competition};
      return p.buildIndex([l],[Object.assign({},l,{bcm_team:'B',betradar_team:'P'}),Object.assign({},l,{bcm_team:'A',betradar_team:'Q'})]);
    }
    rec.sport = 'ice-hockey'; eq(/Home\/Away Reversed/.test(p.verifyRecord(rec,index('Ice Hockey')).issue),true);
    rec.mappedFeedEvent = 'P - Missing'; var v = p.verifyRecord(rec,index('Ice Hockey'));
    eq(v.result,'Critical'); eq(/opposite BCM side/.test(v.issue),true); eq(/Reversed/.test(v.issue),false); eq(v.details.unmappedTeams.length,1);
    [['A+B','AB'],['甲','乙'],['Pádel','Pdel']].forEach(function (pair) {
      rec.sport = pair[0]; eq(/League Not Found/.test(p.verifyRecord(rec,index(pair[1])).issue),true);
    });
  });
};
