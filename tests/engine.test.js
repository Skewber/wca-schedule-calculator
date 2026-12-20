// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../src/engine.js');
const E = globalThis.Engine;

const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');

/** One-day competition from [item, fields] pairs, with everything required filled in */
function comp(rows, extra = {}) {
  const c = E.newCompetition();
  Object.assign(c, { name: 'Test', rooms: [{ name: 'Main room', timers: 16, stages: 1 }] }, extra);
  c.days[0].rooms[0].rows = rows.map(([item, f]) => Object.assign(E.newRow(item), f));
  return c;
}
const run = (rows, extra) => {
  const r = E.compute(comp(rows, extra));
  return { rows: r.days[0].rooms[0].rows, issues: r.issues, day: r.days[0] };
};

test('reproduces every calculated cell of the Kubkvarna 2022 sheet', () => {
  const result = E.compute(E.deserialize(read('../examples/Kubkvarna 2022.schedule.json')));
  const rows = result.days.flatMap((d) => d.order);
  const expected = JSON.parse(read('kubkvarna-expected.json'));
  assert.equal(rows.length, expected.length);
  assert.deepEqual(result.issues, []);
  rows.forEach((row, i) => {
    const want = expected[i], at = `${want.item} (row ${i})`;
    assert.equal(E.formatClock(row.start), want.start, at);
    assert.equal(E.formatClock(row.end), want.end, at);
    for (const key of ['competitors', 'makesCutoff', 'duration', 'groups', 'perGroup', 'timePerGroup', 'efficientTimers', 'attemptTime', 'minAttempts', 'maxAttempts']) {
      if (typeof want[key] !== 'number') continue;
      // openpyxl gives full precision, so these must agree to well below a second
      assert.ok(Math.abs(row[key] - want[key]) < 1e-6, `${at} ${key}: ${row[key]} instead of ${want[key]}`);
    }
    if (want.format) assert.equal(row.format, want.format, at);
  });
});

test('missing required fields are reported and make the following times unknown', () => {
  const { rows, issues } = run([['4x4', {}], ['Lunch', {}]]);
  assert.deepEqual(issues.map((i) => i.field), ['timeLimit', 'competitors']);
  assert.ok(issues.every((i) => i.level === 'error' && i.row === 0));
  assert.equal(rows[0].start, 540);
  assert.equal(rows[0].end, null);
  assert.equal(rows[1].start, null);
});

test('general required fields are reported', () => {
  const c = E.newCompetition();
  c.days[0].rooms[0].start = '';
  assert.deepEqual(E.compute(c).issues.map((i) => i.field), ['name', 'timers', 'start', null]);
});

test('an empty cutoff means that there is none, for every event', () => {
  const { rows, issues } = run([['4x4', { timeLimit: 5, competitors: 30 }]]);
  assert.deepEqual(issues, []);
  assert.equal(rows[0].minAttempts, 5);
});

test('rounds are numbered across days and the last one is the final', () => {
  const c = comp([['3x3', { timeLimit: 10, competitors: 100 }], ['3x3', {}]]);
  c.days.push({ rooms: [{ start: '09:00', rows: [E.newRow('3x3')] }] });
  const r = E.compute(c);
  assert.deepEqual(r.days.flatMap((d) => d.order.map((x) => x.round)), ['Round 1', 'Round 2', 'Final']);
  assert.deepEqual(r.days.flatMap((d) => d.order.map((x) => x.competitors)), [100, 75, 56]);
  assert.equal(r.days[1].order[0].timeLimit, 10);
});

test('a changed round 2 size carries on to round 3', () => {
  const { rows } = run([['3x3', { timeLimit: 10, competitors: 100 }], ['3x3', { competitors: 40 }], ['3x3', {}]]);
  assert.equal(rows[2].competitors, 30);
});

test('a fifth round is refused', () => {
  const { issues } = run([['3x3', { timeLimit: 10, competitors: 200 }], ['3x3', {}], ['3x3', {}], ['3x3', {}], ['3x3', {}]]);
  assert.ok(issues.some((i) => i.level === 'error' && /too many rounds/.test(i.message)));
});

test('FMC and Multi-Blind rows are single attempts', () => {
  const labels = (k) => run(Array.from({ length: k }, () => ['3x3 FMC', {}])).rows.map((r) => [r.round, r.format]);
  assert.deepEqual(labels(2), [['Round 1 - Attempt 1', 'Best of 2'], ['Round 1 - Attempt 2', 'Best of 2']]);
  assert.deepEqual(labels(4)[0], ['Round 1 - Attempt 1', 'Mean of 3']);
  assert.deepEqual(labels(4)[3], ['Final - Attempt 1', 'Best of 1']);
  assert.equal(run([['3x3 MBLD', { extra: 5 }]]).rows[0].duration, 80);
});

test('activities use their default duration unless another is given', () => {
  const { rows, issues } = run([['Lunch', {}], ['Lunch', { duration: 90 }], [E.CUSTOM, { title: 'Speech', duration: 7 }], [E.CUSTOM, {}]], { extraTime: 10 });
  assert.deepEqual(rows.map((r) => r.duration), [60, 90, 7, null]);
  assert.equal(rows[2].end, 700); // 9:00 + 157 min, rounded up to the next 5
  assert.deepEqual(issues.map((i) => i.field), ['title', 'duration']);
});

test('a day running past midnight is flagged', () => {
  const { issues, day } = run([['Lunch', { duration: 1000 }]]);
  assert.ok(issues.some((i) => /past midnight/.test(i.message)));
  assert.equal(E.formatClock(day.end), '01:40');
});

test('limits can be written with or without a colon, or with units', () => {
  for (const t of ['2:30', '230', '0230', ' 2:30.00 ', '2m30s', '2 min 30 sec', '150 s']) assert.equal(E.parseLimit(t), 2.5, t);
  for (const [t, shown] of [['15', '0:15'], ['5', '0:05'], ['90', '1:30'], ['100', '1:00'], ['1500', '15:00'], ['6000', '60:00'], ['1:00:00', '60:00'], ['15 min', '15:00'], ['1h', '60:00']]) {
    assert.equal(E.formatLimit(E.parseLimit(t)), shown, t);
  }
  // 2.5 could be minutes or seconds, so it is refused rather than guessed
  for (const t of ['', 'abc', '2:75', '275', '0', '000', '-1', '1:2:3', '1:75:00', '2.5', '2,5']) assert.ok(Number.isNaN(E.parseLimit(t)), t);
  assert.equal(E.formatLimit(2.5), '2:30');
  assert.equal(E.formatLimit(60), '60:00');
  assert.equal(E.formatLimit(E.parseLimit('0:20')), '0:20');
});

test('saving and loading keeps everything, and foreign files are refused', () => {
  const c = comp([['4x4', { timeLimit: 5, cutoff: 1.5, competitors: 30, extra: -5, fixed: 'yes', format: 'Best of 3', actual: 44, earliest: '10:15' }]], { startDate: '2027-05-01' });
  c.settings.attempt['4x4'] = 3.1;
  assert.deepEqual(E.deserialize(E.serialize(c)), c);
  assert.throws(() => E.deserialize('{"a":1}'), /not made with/);
  assert.throws(() => E.deserialize('PK..'), /damaged/);
});

test('broken values in a file are dropped, not trusted', () => {
  const c = E.deserialize(JSON.stringify({
    format: 'wca-schedule-planner', version: 1, name: 5, timers: 'x', settings: { attempt: { '3x3': -4 }, advance: 'a' },
    days: [{ start: '99:99', rows: [{ item: 'constructor' }, null, { item: '3x3', competitors: 1.5, format: 'x' }] }],
  }));
  assert.equal(c.name, '');
  assert.deepEqual(c.rooms, [{ name: 'Main room', timers: null, stages: null }]);
  assert.equal(c.settings.attempt['3x3'], 2.375);
  assert.equal(c.settings.advance, 0.75);
  assert.deepEqual(c.days, [{ rooms: [{ start: '', rows: [E.newRow('3x3')] }] }]);
});

/** Two rooms on one day. Every list is [item, fields] pairs. */
function twoRooms(main, side, start = '09:00') {
  const c = comp(main);
  c.rooms.push({ name: 'Side room', timers: 8, stages: 2 });
  c.days[0].rooms.push({ start, rows: side.map(([item, f]) => Object.assign(E.newRow(item), f)) });
  return c;
}

test('rooms run at the same time, with their own start, timers and stages', () => {
  const r = E.compute(twoRooms([['Lunch', {}], ['Awards', {}]], [['3x3 BLD', { cumulative: 10, competitors: 16 }]], '09:30'));
  const [main, side] = r.days[0].rooms;
  assert.deepEqual(r.issues, []);
  assert.deepEqual([main.start, main.end, side.start], [540, 615, 570]);
  assert.deepEqual([side.rows[0].timers, side.rows[0].stages, side.rows[0].room], [8, 2, 'Side room']);
  assert.equal(r.days[0].end, Math.max(main.end, side.end));
  assert.deepEqual(r.days[0].order.map((x) => x.name), ['Lunch', '3x3 BLD', 'Awards']);
});

test('a room does not change what is calculated for the other one', () => {
  const rows = [['3x3', { timeLimit: 10, competitors: 100 }], ['Lunch', {}], ['3x3', {}]];
  const strip = (list) => list.map(({ ...r }) => r);
  assert.deepEqual(strip(E.compute(twoRooms(rows, [['4x4 BLD', { cumulative: 60, competitors: 9 }]])).days[0].rooms[0].rows), strip(run(rows).rows));
});

test('rounds are numbered by their start, whichever room they are in', () => {
  const first = ['3x3', { timeLimit: 10, competitors: 40 }];
  const r = E.compute(twoRooms([['Lunch', { duration: 300 }], ['3x3', {}]], [first]));
  assert.deepEqual(r.issues, []);
  assert.equal(r.days[0].rooms[1].rows[0].round, 'Round 1');
  assert.deepEqual([r.days[0].rooms[0].rows[1].round, r.days[0].rooms[0].rows[1].competitors], ['Final', 30]);
});

test('a round that starts before the previous one has ended is flagged', () => {
  const { issues } = E.compute(twoRooms([['3x3', { timeLimit: 10, competitors: 100 }]], [['3x3', {}]], '09:10'));
  assert.deepEqual(issues.map((i) => [i.level, i.room, i.message]), [['warn', 1, 'Day 1, Side room, 3x3 Final: starts before Round 1 has ended in Main room']]);
});

test('"not before" leaves the room empty until then, but never moves a start forward', () => {
  const { rows, day } = run([['Lunch', {}], ['Awards', { earliest: '13:30' }], ['Break', { earliest: '09:00' }]]);
  assert.deepEqual(rows.map((r) => [r.start, r.end]), [[540, 600], [810, 825], [825, 840]]);
  assert.equal(day.end, 840);
});

test('missing fields are reported for the room they belong to; unused rooms need no start time', () => {
  const c = twoRooms([['Lunch', {}]], []);
  c.rooms[1].timers = null;
  c.days[0].rooms[1].start = '';
  assert.deepEqual(E.compute(c).issues.map((i) => [i.room, i.field, i.message]), [[1, 'timers', 'Side room: number of prepared timers is missing']]);
  c.days[0].rooms[1].rows.push(E.newRow('Lunch'));
  assert.ok(E.compute(c).issues.some((i) => i.room === 1 && i.field === 'start'));
});

test('several rooms survive saving, and files from before rooms existed can be opened', () => {
  const c = twoRooms([['Lunch', {}]], [['3x3 BLD', { cumulative: 10, competitors: 16 }]], '09:30');
  assert.deepEqual(E.deserialize(E.serialize(c)), c);
  const old = E.deserialize(JSON.stringify({ format: 'wca-schedule-planner', version: 1, timers: 12, stages: 2, days: [{ start: '08:00', rows: [{ item: 'Lunch' }] }] }));
  assert.deepEqual(old.rooms, [{ name: 'Main room', timers: 12, stages: 2 }]);
  assert.deepEqual(old.days, [{ rooms: [{ start: '08:00', rows: [E.newRow('Lunch')] }] }]);
});

test('every event has an icon and every icon an event', () => {
  require('../src/icons.js');
  const used = new Set(Object.values(E.EVENTS).flatMap((e) => e.ids));
  assert.deepEqual([...used].sort(), globalThis.EventIcons.map(([id]) => id).sort());
});

test('a cutoff carries on to later rounds without changing their duration; 0 means none', () => {
  const first = ['4x4', { timeLimit: 5, cutoff: 1.5, competitors: 80 }];
  const { rows } = run([first, ['4x4', {}], ['4x4', { cutoff: 1.25 }], ['4x4', {}]]);
  assert.deepEqual(rows.map((r) => r.cutoff), [1.5, 1.5, 1.25, 1.25]);
  assert.deepEqual(rows.map((r) => [r.competitors, r.makesCutoff]), [[80, 64], [60, 60], [45, 36], [33, 33]]);
  const without = run([first, ['4x4', { cutoff: 0 }], ['4x4', {}]]).rows;
  assert.deepEqual(without.map((r) => r.cutoff), [1.5, null, null]);
  assert.equal(without[1].duration, rows[1].duration);
});

test('when the first round is removed, the next one takes over its limits and competitors', () => {
  const c = comp([['4x4', { timeLimit: 5, cutoff: 1.5, competitors: 80 }], ['4x4', {}], ['Lunch', {}], ['4x4', { competitors: 12 }]]);
  E.removeRow(c, 0, 0, 0);
  const { days, issues } = E.compute(c), rows = days[0].rooms[0].rows;
  assert.deepEqual(issues, []);
  assert.deepEqual([rows[0].round, rows[0].timeLimit, rows[0].cutoff, rows[0].competitors], ['Round 1', 5, 1.5, 80]);
  assert.deepEqual([rows[2].round, rows[2].competitors], ['Final', 12]);
  E.removeRow(c, 0, 0, 2); // not the first round: nothing is handed on
  assert.equal(c.days[0].rooms[0].rows.length, 2);
  assert.equal(c.days[0].rooms[0].rows[0].competitors, 80);
});

test('what the next round has of its own is kept', () => {
  const c = comp([['3x3', { timeLimit: 10, competitors: 100 }], ['3x3', { timeLimit: 5, competitors: 20, cutoff: 0 }]]);
  E.removeRow(c, 0, 0, 0);
  const [row] = c.days[0].rooms[0].rows;
  assert.deepEqual([row.timeLimit, row.competitors, row.cutoff], [5, 20, 0]);
});

test('each round can say who advances: a share or the top n', () => {
  const { rows, issues } = run([['3x3', { timeLimit: 10, competitors: 80, advance: '50%' }], ['3x3', { advance: 'top 16' }], ['3x3', {}], ['3x3', { advance: '5' }]]);
  assert.deepEqual(rows.map((r) => r.competitors), [80, 40, 16, 12]); // 12: the standard 75% of 16
  assert.deepEqual(rows.map((r) => r.advanceText), ['50%', 'Top 16', '75%', '']); // nobody advances from the final
  assert.deepEqual(issues, []);
  const one = run([['Skewb', { timeLimit: 1, competitors: 30, advance: '10' }]]).rows[0];
  assert.equal(one.advanceText, ''); // the only round
});

test('more than 75% advancing is pointed out, and so is a number that does not fit', () => {
  for (const advance of ['80%', '61']) {
    const { issues } = run([['3x3', { timeLimit: 10, competitors: 80, advance }], ['3x3', {}]]);
    assert.deepEqual(issues.map((i) => [i.field, i.level]), [['advance', 'warn']], advance);
  }
  assert.deepEqual(run([['3x3', { timeLimit: 10, competitors: 80, advance: '60' }], ['3x3', {}]]).issues, []);
  const { issues } = run([['3x3', { timeLimit: 10, competitors: 80, advance: '16' }], ['3x3', { competitors: 20 }]]);
  assert.deepEqual(issues.map((i) => [i.field, i.message]), [['competitors', 'Day 1, 3x3 Final: Round 1 sends the top 16 to this round']]);
});

test('what can be typed as advancement', () => {
  const ok = { '75%': '75%', ' 75 % ': '75%', '12,5%': '12.5%', 'Top 16': '16', '016': '16', '': '' };
  for (const [t, v] of Object.entries(ok)) assert.equal(E.parseAdvance(t), v, t);
  for (const t of ['0', '0%', '101%', 'top', '-5', '1.5', 'x']) assert.ok(Number.isNaN(E.parseAdvance(t)), t);
  const c = comp([['3x3', { advance: 'top 8' }], ['3x3', { advance: 'nonsense' }]]);
  assert.deepEqual(E.deserialize(E.serialize(c)).days[0].rooms[0].rows.map((r) => r.advance), ['8', '']);
});

test('more than 75% is also pointed out when the number of competitors is typed in', () => {
  const issues = (n) => run([['3x3 BLD', { cumulative: 15, competitors: 20 }], ['3x3 BLD', { competitors: n }]]).issues.map((i) => i.message);
  assert.deepEqual(issues(16), ['Day 1, 3x3 BLD Final: more than 75% of Round 1 (at most 15), which the WCA Regulations do not allow (9p1)']);
  assert.deepEqual(issues(15), []);
});
