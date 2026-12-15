// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../src/engine.js');
require('../src/exporters.js');
const { Engine: E, Exporters: X } = globalThis;

const load = () => E.deserialize(fs.readFileSync(path.join(__dirname, '../examples/Kubkvarna 2022.schedule.json'), 'utf8'));
const table = (comp, details = false) => X.buildTable(comp, E.compute(comp), details);

test('csv has one line per entry and quotes special characters', () => {
  const comp = load();
  comp.startDate = '2022-02-26';
  comp.days[0].rows.push(Object.assign(E.newRow(E.CUSTOM), { title: 'Photo, "all" cubers', duration: 10 }));
  const lines = X.FORMATS.csv.write(table(comp)).trim().split('\r\n');
  assert.equal(lines.length, 1 + 13 + 17);
  // trim() also removes the byte order mark
  assert.equal(lines[0], 'Day,Date,Start,End,Event / activity,Round,Format,Time limit,Cumulative limit,Cutoff,Competitors');
  assert.equal(lines[3], '1,2022-02-26,11:20,12:10,Square-1,Round 1,Avg of 5,3:00,,1:00,42');
  assert.ok(lines.some((l) => l.includes('"Photo, ""all"" cubers"')));
  assert.ok(lines.at(-1).startsWith('2,2022-02-27,17:00,17:15,Awards'));
});

test('names are escaped in html and markdown', () => {
  const comp = load();
  comp.name = '<script>alert(1)</script> | x';
  assert.ok(!X.FORMATS.html.write(table(comp)).includes('<script>'));
  assert.ok(X.FORMATS.md.write(table(comp)).startsWith('# \\<script>alert(1)\\</script> \\| x'));
});

test('pdf offsets are correct and text beyond Windows-1252 is detected', () => {
  const comp = load();
  comp.name = 'Österreich – Finale (2027)';
  const t = table(comp, true);
  assert.ok(X.canPDF(t));
  const pdf = Buffer.from(X.FORMATS.pdf.write(t)).toString('latin1');
  const xref = +/startxref\n(\d+)/.exec(pdf)[1];
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
  const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => +m[1]);
  offsets.forEach((o, i) => assert.ok(pdf.slice(o).startsWith(`${i + 1} 0 obj`)));
  comp.name = 'Łódź Open';
  assert.ok(!X.canPDF(table(comp)));
});

test('spreadsheet files are zip files with the required entries', () => {
  for (const [f, first] of [['xlsx', '[Content_Types].xml'], ['ods', 'mimetype']]) {
    const b = Buffer.from(X.FORMATS[f].write(table(load(), true)));
    assert.equal(b.readUInt32LE(0), 0x04034b50);
    assert.equal(b.subarray(30, 30 + first.length).toString(), first);
  }
});

test('unknown times are exported as question marks', () => {
  const comp = load();
  comp.days[0].rows[2].competitors = null;
  const csv = X.FORMATS.csv.write(table(comp)).split('\r\n');
  assert.ok(csv[3].includes(',11:20,?,Square-1'));
  assert.ok(csv[4].includes(',?,?,Megaminx'));
});
