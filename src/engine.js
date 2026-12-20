/*
 * Calculation engine: a port of the formulas in the
 * "Advanced WCA Competition Schedule Calculator" spreadsheet.
 *
 * No browser APIs are used here, so the same file runs in the app and in the
 * Node tests. Letters in comments (K, T, ...) are the spreadsheet's columns.
 * All times are in minutes unless stated otherwise.
 */
(function (root) {
  'use strict';

  // ids: the official WCA event ids, used for the icons
  // kind: 'normal'  = limited by a time limit (or a cumulative one)
  //       'blind'   = duration is derived from the cumulative time limit
  //       'attempt' = every row is one attempt (FMC, Multi-Blind)
  const EVENTS = {
    '2x2': { ids: ['222'], kind: 'normal', format: 'Avg of 5', attempt: 1.625 },
    '3x3': { ids: ['333'], kind: 'normal', format: 'Avg of 5', attempt: 2.375 },
    '4x4': { ids: ['444'], kind: 'normal', format: 'Avg of 5', attempt: 3.5 },
    '5x5': { ids: ['555'], kind: 'normal', format: 'Avg of 5', attempt: 5, hardFinal: true },
    '6x6': { ids: ['666'], kind: 'normal', format: 'Mean of 3', attempt: 7.5, hardFinal: true },
    '7x7': { ids: ['777'], kind: 'normal', format: 'Mean of 3', attempt: 10, hardFinal: true },
    '3x3 OH': { ids: ['333oh'], kind: 'normal', format: 'Avg of 5', attempt: 2.5 },
    '3x3 BLD': { ids: ['333bf'], kind: 'blind', format: 'Best of 3' },
    '3x3 FMC': { ids: ['333fm'], kind: 'attempt', format: 'Mean of 3', attempt: 70, limitText: '60:00' },
    'Megaminx': { ids: ['minx'], kind: 'normal', format: 'Avg of 5', attempt: 4.5, hardFinal: true },
    'Pyraminx': { ids: ['pyram'], kind: 'normal', format: 'Avg of 5', attempt: 2 },
    'Square-1': { ids: ['sq1'], kind: 'normal', format: 'Avg of 5', attempt: 3.25, hardFinal: true },
    'Clock': { ids: ['clock'], kind: 'normal', format: 'Avg of 5', attempt: 3.75, hardFinal: true },
    'Skewb': { ids: ['skewb'], kind: 'normal', format: 'Avg of 5', attempt: 2 },
    '4x4 BLD': { ids: ['444bf'], kind: 'blind', format: 'Best of 3', long: true },
    '5x5 BLD': { ids: ['555bf'], kind: 'blind', format: 'Best of 3', long: true },
    '3x3 MBLD': { ids: ['333mbf'], kind: 'attempt', format: 'Best of 3', attempt: 75, limitText: '10 min/cube, max 60 min' },
    // Official from 2027-01-02 and not in the spreadsheet: the attempt time is an estimate
    'FTO': { ids: ['fto'], kind: 'normal', format: 'Avg of 5', attempt: 4, hardFinal: true },
    '6x6 / 7x7': { ids: ['666', '777'], kind: 'normal', format: 'Mean of 3', attempt: 8.75, hardFinal: true, double: true },
    '4x4 / 5x5 BLD': { ids: ['444bf', '555bf'], kind: 'blind', format: 'Best of 3', long: true, double: true },
  };

  const ACTIVITIES = {
    'Check-in': 30, 'Registration': 30, 'Competitor tutorial': 15, 'Break': 15, 'Breakfast': 60,
    'Lunch': 60, 'Dinner': 60, 'Cleaning': 30, 'Awards': 15,
  };
  const CUSTOM = 'Other activity';

  const FORMATS = ['Avg of 5', 'Mean of 3', 'Best of 3', 'Best of 2', 'Best of 1'];
  const ATTEMPTS = { 'Avg of 5': 5, 'Mean of 3': 3, 'Best of 3': 3, 'Best of 2': 2, 'Best of 1': 1 };

  // The "Info" sheet, column H.
  const FACTORS = {
    subsequentRound: 0.95, finalRound: 0.9, hardFinalRound: 1, fixedSeating: 0.875,
    longBlind: 1.3, blind3x3: 1.2,
    makesCutoff: 0.8, makesCumulative: 0.9, advance: 0.75,
    standardTimers: 16, groupChange: 2.5, extraStageChange: 1.25,
  };

  const ROW_NUMBERS = ['duration', 'competitors', 'timeLimit', 'cumulative', 'cutoff',
    'makesCutoff', 'extra', 'groups', 'stages', 'timers', 'actual'];

  function defaultSettings() {
    const attempt = {};
    for (const [name, e] of Object.entries(EVENTS)) if (e.attempt) attempt[name] = e.attempt;
    return { attempt, activity: { ...ACTIVITIES }, ...FACTORS };
  }

  function newRow(item) {
    const row = { item, title: '', format: '', fixed: '', advance: '', earliest: null };
    for (const f of ROW_NUMBERS) row[f] = null;
    return row;
  }

  // Each day has one timetable per room: day.rooms[i] belongs to comp.rooms[i].
  function newCompetition() {
    return {
      name: '', startDate: '', rooms: [{ name: 'Main room', timers: null, stages: 1 }], fixedSeating: false, extraTime: 0,
      settings: defaultSettings(), days: [{ rooms: [{ start: '09:00', rows: [] }] }],
    };
  }

  const roomName = (comp, i) => comp.rooms[i].name.trim() || `Room ${i + 1}`;

  // ---- files -------------------------------------------------------------

  const FILE_FORMAT = 'wca-schedule-planner';
  const FILE_VERSION = 2; // version 1 had no rooms

  function serialize(comp) {
    // Passing through the sanitizer drops anything that is only used by the GUI.
    return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, ...sanitize(comp) }, null, 2);
  }

  /**
   * The same as serialize(), but as short as possible: without everything that has its standard
   * value, which deserialize() fills in again. Used for links. Keep in mind when changing a standard
   * value that existing links will then be read with the new one.
   */
  function compact(comp) {
    const c = sanitize(comp);
    c.settings = changedSettings(c.settings);
    for (const day of c.days) for (const plan of day.rooms) plan.rows = plan.rows.map((r) => ({ item: r.item, ...changed(r, newRow(r.item)) }));
    return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, ...c });
  }

  const changed = (values, from) => Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== from[k]));

  /** Only the settings that are not the standard ones */
  function changedSettings({ attempt, activity, ...factors }) {
    const standard = defaultSettings();
    const out = changed(factors, standard);
    for (const [group, values] of [['attempt', attempt], ['activity', activity]]) {
      const c = changed(values, standard[group]);
      if (Object.keys(c).length) out[group] = c;
    }
    return out;
  }

  function deserialize(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('It is damaged or is not a schedule.'); }
    if (!data || data.format !== FILE_FORMAT) throw new Error('It was not made with the WCA Schedule Planner.');
    if (!(data.version <= FILE_VERSION)) throw new Error('It was made with a newer version of the WCA Schedule Planner. Reload the page, or get the current version.');
    return sanitize(data);
  }

  const num = (v, min) => (typeof v === 'number' && isFinite(v) && v >= min ? v : null);
  const str = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  const count = (v) => (Number.isInteger(v) && v >= 1 ? v : null);

  function sanitize(d) {
    const comp = newCompetition();
    comp.name = str(d.name);
    comp.startDate = /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) ? d.startDate : '';
    const rooms = Array.isArray(d.rooms) && d.rooms.length ? d.rooms : [{ name: 'Main room', timers: d.timers, stages: d.stages }];
    comp.rooms = rooms.map((r) => ({ name: str(r && r.name), timers: count(r && r.timers), stages: count(r && r.stages) }));
    comp.days = [{ rooms: comp.rooms.map(() => ({ start: '09:00', rows: [] })) }];
    comp.fixedSeating = d.fixedSeating === true;
    comp.extraTime = num(d.extraTime, -Infinity) ?? 0;
    const s = d.settings || {};
    for (const key of Object.keys(FACTORS)) {
      const v = num(s[key], 0);
      if (v !== null) comp.settings[key] = v;
    }
    for (const group of ['attempt', 'activity']) {
      for (const key of Object.keys(comp.settings[group])) {
        const v = num(s[group] && s[group][key], 0);
        if (v) comp.settings[group][key] = v;
      }
    }
    if (Array.isArray(d.days) && d.days.length) {
      comp.days = d.days.map((day) => {
        const plans = Array.isArray(day && day.rooms) ? day.rooms : [day];
        return { rooms: comp.rooms.map((_, i) => sanitizePlan(plans[i])) };
      });
    }
    return comp;
  }

  function sanitizePlan(plan) {
    return {
      start: parseClock(plan && plan.start) === null ? '' : plan.start,
      rows: (Array.isArray(plan && plan.rows) ? plan.rows : []).filter((r) => r && isItem(r.item)).map((r) => {
        const row = newRow(r.item);
        row.title = str(r.title);
        row.format = FORMATS.includes(r.format) ? r.format : '';
        row.fixed = r.fixed === 'yes' || r.fixed === 'no' ? r.fixed : '';
        row.advance = typeof r.advance === 'string' && typeof parseAdvance(r.advance) === 'string' ? parseAdvance(r.advance) : '';
        row.earliest = parseClock(r.earliest) === null ? null : r.earliest;
        for (const f of ROW_NUMBERS) row[f] = num(r[f], f === 'extra' ? -Infinity : 0);
        for (const f of ['groups', 'stages', 'timers', 'competitors']) row[f] = count(row[f]);
        if (r.noCutoff === true) row.cutoff = null; // older files had a separate "none"
        return row;
      }),
    };
  }

  const isItem = (name) => name === CUSTOM || Object.hasOwn(EVENTS, name) || Object.hasOwn(ACTIVITIES, name);

  // ---- reading and writing times -------------------------------------------

  /** 'HH:MM' -> minutes since midnight, or null */
  function parseClock(text) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(text || '');
    return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
  }

  function formatClock(minutes) {
    if (minutes === null) return '?';
    const m = minutes % 1440;
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }

  /**
   * Reads a limit and returns minutes, or NaN if unreadable. Without a colon the last two digits
   * are seconds, as in other WCA tools: 15 -> 0:15, 230 -> 2:30, 1500 -> 15:00.
   * Also understood: 2:30, 1:00:00, '15 min', '2m 30s', '1h'.
   */
  function parseLimit(text) {
    const t = text.trim().toLowerCase();
    let m, v = NaN;
    if (/^\d{1,2}$/.test(t)) v = +t / 60;
    else if ((m = /^(\d+)([0-5]\d)$/.exec(t))) v = +m[1] + +m[2] / 60;
    else if ((m = /^(?:(\d+):(?=\d\d:))?(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(t)) && (!m[1] || +m[2] < 60)) v = +(m[1] || 0) * 60 + +m[2] + +m[3] / 60;
    else if ((m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+)\s*s(?:ec)?)?$/.exec(t))) v = +(m[1] || 0) * 60 + +(m[2] || 0) + +(m[3] || 0) / 60;
    return v > 0 ? v : NaN;
  }

  /**
   * Who goes on to the next round: '75%' (a share) or '16' (the best 16), as typed with or without
   * "top". Returns the short form, '' for empty, or NaN if unreadable.
   */
  function parseAdvance(text) {
    if (!text.trim()) return '';
    const t = text.trim().toLowerCase().replace(/^top\s*/, '');
    let m;
    if ((m = /^(\d+(?:[.,]\d+)?)\s*%$/.exec(t))) { const p = +m[1].replace(',', '.'); return p > 0 && p <= 100 ? `${+p.toFixed(2)}%` : NaN; }
    return /^\d{1,5}$/.test(t) && +t >= 1 ? String(+t) : NaN;
  }
  const formatAdvance = (v) => (!v ? '' : v.endsWith('%') ? v : `Top ${v}`);

  function formatLimit(minutes) {
    if (minutes === null || minutes === undefined) return '';
    const total = Math.round(minutes * 6000); // hundredths of a second
    const sec = (total % 6000) / 100;
    const s = Number.isInteger(sec) ? String(sec) : sec.toFixed(2);
    return Math.floor(total / 6000) + ':' + (sec < 10 ? '0' : '') + s;
  }

  // ---- calculation -------------------------------------------------------

  // The small nudge hides binary rounding noise such as 19.499999999999996.
  const round = (x) => Math.floor(x + 0.5 + 1e-9);
  const floor = (x) => Math.floor(x + 1e-9);
  const ceil = (x) => Math.ceil(x - 1e-9);

  /** Column D */
  function roundInfo(kind, n, total) {
    if (kind === 'attempt') {
      if (n > 12) return { tooMany: true, label: 'Too many attempts' };
      const r = Math.ceil(n / 3), a = ((n - 1) % 3) + 1;
      const final = r > 1 && total <= r * 3 || r === 4;
      return { first: r === 1, final, label: `${final ? 'Final' : 'Round ' + r} - Attempt ${a}` };
    }
    if (n > 4) return { tooMany: true, label: 'Too many rounds' };
    const final = n > 1 && n === total || n === 4;
    return { first: n === 1, final, label: final ? 'Final' : 'Round ' + n };
  }

  /** Column E for FMC / Multi-Blind: depends on how many attempts this round has */
  function attemptFormat(item, n, total) {
    const inRound = Math.min(3, total - Math.floor((n - 1) / 3) * 3);
    return inRound === 3 ? EVENTS[item].format : 'Best of ' + inRound;
  }

  /**
   * Returns { days, issues }. Each day has `rooms` (rows in the same places as in comp) and
   * `order`, the rows of all rooms in the order in which they start.
   */
  function compute(comp) {
    const issues = [];
    const totals = {};
    for (const day of comp.days) for (const plan of day.rooms) for (const r of plan.rows) totals[r.item] = (totals[r.item] || 0) + 1;
    const several = comp.rooms.length > 1;

    const issue = (level, field, message, { day = null, room = null, row = null } = {}) => issues.push({ level, day, room, row, field, message });
    if (!comp.name.trim()) issue('error', 'name', 'Competition name is missing');
    comp.rooms.forEach((r, room) => {
      const where = several ? `${roomName(comp, room)}: ` : '';
      const text = (t) => where + (several ? t : t[0].toUpperCase() + t.slice(1));
      if (!r.timers) issue('error', 'timers', text('number of prepared timers is missing'), { room });
      if (!r.stages) issue('error', 'stages', text('number of stages is missing'), { room });
    });

    const seen = {}, previous = {};
    const days = comp.days.map((day, di) => {
      const dayIssues = [];
      const plans = day.rooms.map((plan, room) => {
        const start = parseClock(plan.start);
        const label = `Day ${di + 1}` + (several ? `, ${roomName(comp, room)}` : '');
        if (start === null && (plan.rows.length || !several)) issue('error', 'start', `${label}: start time is missing`, { day: di, room });
        return {
          room, label, rows: plan.rows, out: [], start: clock(start === null ? null : start * 100),
          // Times are kept in whole hundredths of a minute so that sums are exact. `elapsed` is null
          // when unknown; `position` then goes on with what is known, to put the rooms in order.
          elapsed: start === null ? null : start * 100, position: (start ?? 0) * 100,
        };
      });

      if (day.rooms.every((plan) => !plan.rows.length)) issue('warn', null, `Day ${di + 1} is empty`, { day: di });

      // The rooms run in parallel. Rounds are numbered in the order in which they start, so
      // the next row is always taken from the room that gets to it first.
      const order = [];
      const next = (p) => Math.max(p.position, (parseClock(p.rows[p.out.length].earliest) ?? 0) * 100);
      for (;;) {
        const open = plans.filter((p) => p.out.length < p.rows.length);
        if (!open.length) break;
        const plan = open.reduce((a, b) => (next(b) < next(a) ? b : a));
        plan.position = next(plan);
        if (plan.elapsed !== null) plan.elapsed = plan.position;
        order.push(computeRow(plan));
      }

      function computeRow(plan) {
        const ri = plan.out.length, row = plan.rows[ri];
        const n = (seen[row.item] = (seen[row.item] || 0) + 1);
        const prev = previous[row.item];
        const add = (level, field, what) => dayIssues.push([plan.room, ri, level, field, `${plan.label}, ${what}`]);
        const missing = [];
        const ctx = {
          comp, row, n, total: totals[row.item], prev, room: comp.rooms[plan.room],
          need: (field, what) => missing.push({ field, what }),
          warn: (field, what) => add('warn', field, `${name}: ${what}`),
        };
        const event = EVENTS[row.item];
        let name = row.item === CUSTOM ? row.title.trim() || CUSTOM : row.item;
        let out;
        if (event) {
          const info = roundInfo(event.kind, n, ctx.total);
          name += ' ' + info.label;
          if (info.tooMany) add('error', 'item', `${row.item}: ${info.label.toLowerCase()} (at most ${event.kind === 'attempt' ? '4 rounds of 3 attempts' : '4 rounds'})`);
          if (prev && prev.day === di && prev.endsAt !== null && plan.elapsed !== null && plan.elapsed < prev.endsAt) {
            ctx.warn('item', `starts before ${prev.round} has ended in ${prev.room}`);
          }
          out = event.kind === 'attempt' ? calcAttemptRow(ctx, event) : calcEvent(ctx, event, info);
          out.round = info.label;
          previous[row.item] = out;
        } else {
          out = calcActivity(ctx);
        }
        for (const m of missing) add('error', m.field, `${name}: ${m.what}`);

        out.name = row.item === CUSTOM ? row.title.trim() : row.item;
        out.isEvent = !!event;
        out.source = row;
        out.day = di;
        out.room = roomName(comp, plan.room);
        out.start = clock(plan.elapsed);
        const length = Math.round((out.duration ?? 0) * 100);
        plan.position += length;
        plan.elapsed = plan.elapsed === null || out.duration === null ? null : plan.elapsed + length;
        out.endsAt = plan.elapsed;
        out.end = clock(plan.elapsed);
        plan.out.push(out);
        return out;
      }

      // List them in the order in which they are shown on the page, not in that of the calculation.
      dayIssues.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [room, row, level, field, message] of dayIssues) issue(level, field, message, { day: di, room, row });

      const rooms = plans.map((p) => ({ start: p.start, end: clock(p.elapsed), rows: p.out }));
      const used = rooms.filter((r) => r.rows.length);
      const end = !used.length ? rooms[0].end : used.some((r) => r.end === null) ? null : Math.max(...used.map((r) => r.end));
      if (end !== null && end >= 1440) issue('warn', null, `Day ${di + 1} runs past midnight`, { day: di });
      return { end, rooms, order };
    });
    return { days, issues };
  }

  /** Column B: hundredths of a minute -> minutes, rounded up to the next 5 */
  const clock = (hundredths) => (hundredths === null ? null : Math.ceil(hundredths / 500) * 5);

  /**
   * Removes a row. If it was the first round of an event, the next round becomes the first one. It
   * has no previous round any more to take limits and competitors from, so it gets those of the
   * removed one wherever it has none of its own.
   */
  function removeRow(comp, day, room, index) {
    const rows = comp.days[day].rooms[room].rows, row = rows[index];
    const event = EVENTS[row.item];
    if (event && event.kind !== 'attempt') {
      const rounds = compute(comp).days.flatMap((d) => d.order).filter((r) => r.source.item === row.item).map((r) => r.source);
      const next = rounds[0] === row ? rounds[1] : null;
      if (next) {
        if (next.timeLimit === null && next.cumulative === null) Object.assign(next, { timeLimit: row.timeLimit, cumulative: row.cumulative });
        next.cutoff ??= row.cutoff;
        next.competitors ??= row.competitors;
      }
    }
    rows.splice(index, 1);
  }

  function calcActivity({ comp, row, need }) {
    const fallback = row.item === CUSTOM ? null : comp.settings.activity[row.item];
    if (row.item === CUSTOM && !row.title.trim()) need('title', 'name of the activity is missing');
    const duration = row.duration ?? fallback;
    if (duration === null) need('duration', 'duration is missing');
    return { duration, defaults: { duration: fallback } };
  }

  function calcAttemptRow({ comp, row, n, total }, event) {
    const attemptTime = comp.settings.attempt[row.item];
    const groups = row.groups ?? 1;
    const extra = row.extra ?? comp.extraTime;
    const format = attemptFormat(row.item, n, total);
    const duration = Math.max(0, attemptTime * groups + extra);
    return {
      format, limitText: event.limitText, groups, extra, attemptTime, duration,
      minAttempts: ATTEMPTS[format], maxAttempts: ATTEMPTS[format], timePerGroup: duration / groups,
      suggestedAttempt: suggested(row, attemptTime, duration),
      defaults: { groups: 1, extra: comp.extraTime },
    };
  }

  function calcEvent({ comp, room, row, n, total, prev, need, warn }, event, info) {
    const s = comp.settings;
    const blind = event.kind === 'blind';
    const defaults = { format: event.format, extra: comp.extraTime, stages: room.stages, timers: room.timers, fixed: comp.fixedSeating };

    // F, G: later rounds reuse the limits of the previous round unless new ones are entered
    let timeLimit = blind ? null : row.timeLimit;
    let cumulative = row.cumulative;
    if (timeLimit === null && cumulative === null && prev) {
      timeLimit = defaults.timeLimit = prev.timeLimit;
      cumulative = defaults.cumulative = prev.cumulative;
    }
    if (blind && cumulative === null) need('cumulative', 'cumulative time limit is missing');
    if (!blind && timeLimit === null && cumulative === null) need('timeLimit', 'time limit (or cumulative time limit) is missing');

    // H: also taken from the previous round; 0 stands for "none"
    if (!blind && prev && prev.cutoff !== null) defaults.cutoff = prev.cutoff;
    const ownCutoff = !blind && row.cutoff !== null;
    const cutoff = (ownCutoff ? row.cutoff : defaults.cutoff) || null;

    // I: as many as advance from the previous round. Of a share, the unrounded number is passed on,
    // so round 3 is based on 75% of 75% as in the sheet.
    let fromPrev = null;
    if (prev && prev.top) fromPrev = prev.top;
    else if (prev && prev.competitorsExact) fromPrev = prev.competitorsExact * prev.share;
    if (fromPrev !== null) defaults.competitors = floor(fromPrev);
    const competitors = row.competitors ?? defaults.competitors ?? null;
    const competitorsExact = row.competitors ?? fromPrev;
    if (n === 1 && competitors === null) need('competitors', 'number of competitors is missing');
    if (n > 1 && competitors === 0) need('competitors', 'nobody is left for this round');
    if (prev && prev.competitors && competitors > prev.competitors) warn('competitors', 'more competitors than in the previous round');
    else if (prev && prev.top && row.competitors !== null && row.competitors !== prev.top) warn('competitors', `${prev.round} sends the top ${prev.top} to this round`);
    else if (prev && prev.competitors && row.competitors !== null && row.competitors > floor(prev.competitors * 0.75)) {
      warn('competitors', `more than 75% of ${prev.round} (at most ${floor(prev.competitors * 0.75)}), which the WCA Regulations do not allow (9p1)`);
    }

    // Who goes on from here. Nobody does after the last round.
    const last = info.final || n >= total, own = typeof row.advance === 'string' ? parseAdvance(row.advance) || '' : '';
    const advance = last ? '' : own || `${+(s.advance * 100).toFixed(2)}%`;
    const top = advance && !advance.endsWith('%') ? +advance : null, share = advance.endsWith('%') ? parseFloat(advance) / 100 : null;
    if (!last) defaults.advance = `${+(s.advance * 100).toFixed(2)}%`;
    // Regulation 9p1: at least 25% of the competitors of a round are eliminated.
    if (!last && own && (share > 0.75 || top && competitors !== null && top > floor(competitors * 0.75))) {
      warn('advance', `more than 75% advance, which the WCA Regulations do not allow (9p1)`);
    }

    const stages = row.stages ?? room.stages;                                        // N
    const timers = row.timers ?? room.timers;                                        // O
    const fixed = row.fixed ? row.fixed === 'yes' : comp.fixedSeating;               // P
    const extra = row.extra ?? comp.extraTime;                                       // L
    const format = row.format || event.format;                                       // E
    const maxAttempts = ATTEMPTS[format] * (event.double && format === event.format ? 2 : 1); // V

    // J
    const limited = !blind && (cutoff !== null || cumulative !== null);
    let makesCutoff = competitors;
    if (limited && competitors !== null) {
      // People who advanced have shown that they can make the cutoff of the previous round, so a
      // cutoff that is only carried over does not change the calculation.
      const share = ownCutoff && cutoff !== null ? s.makesCutoff : cumulative !== null ? s.makesCumulative : 1;
      defaults.makesCutoff = round(competitors * share);
      makesCutoff = row.makesCutoff ?? defaults.makesCutoff;
      if (makesCutoff > competitors) {
        warn('makesCutoff', 'more people make the cutoff than there are competitors');
        makesCutoff = competitors;
      }
    }

    // U
    let minAttempts = maxAttempts;
    if (makesCutoff !== competitors) {
      if (format === 'Avg of 5') minAttempts = 2;
      else if (format === 'Mean of 3') minAttempts = event.double ? 2 : 1;
    }

    // T
    let attemptTime = null;
    if (blind) {
      attemptTime = cumulative === null ? null : cumulative / maxAttempts;
    } else {
      const base = s.attempt[row.item] * (fixed ? s.fixedSeating : 1);
      attemptTime = base;
      if (info.first && !limited && timeLimit > base * 1.5) {
        attemptTime = Math.min(base * 1.1, base * (1.15 - 0.15 * base * 1.5 / timeLimit));
      }
    }

    const out = {
      format, timeLimit, cumulative, cutoff, competitors, competitorsExact, limited, makesCutoff, last, top, share,
      advanceText: formatAdvance(advance),
      stages, timers, fixed, extra, attemptTime, minAttempts, maxAttempts, defaults, duration: null,
    };
    if (competitors === null || !timers || !stages || attemptTime === null) {
      out.groups = row.groups;
      return out;
    }

    // M
    if (event.long || info.final || competitors === 0) {
      defaults.groups = 1;
    } else {
      // Long attempts on very few timers make the sheet's divisor negative; use one round of seats then.
      const perGroup = fixed ? timers : timers * 2 + 2.625 - attemptTime * 1.5;
      defaults.groups = Math.max(2, ceil(competitors / (perGroup > 0 ? perGroup : timers)));
    }
    const groups = out.groups = row.groups ?? defaults.groups;
    const perGroup = out.perGroup = Math.max(1, round(competitors / groups));        // Q

    // S
    const efficient = out.efficientTimers = blind
      ? Math.min(perGroup, timers)
      : Math.max(1, Math.min(timers, perGroup, round(perGroup * 2 / 3 + (attemptTime - 1.625) / 2)));

    if (competitors === 0 || (!blind && timeLimit === null && cumulative === null)) return out;

    // K
    const changes = groups * s.groupChange + groups * s.extraStageChange * (stages - 1);
    const crowd = 1 + (efficient - s.standardTimers) / 100;
    const attempts = competitors * minAttempts + makesCutoff * (maxAttempts - minAttempts);
    let time;
    if (blind) {
      const factor = event.long ? s.longBlind : s.blind3x3;
      if (perGroup <= timers) {
        time = cumulative * (factor - (factor - 1) / 2 * (1 - perGroup / timers)) * groups + s.groupChange / 2;
      } else {
        // For 3x3 BLD the sheet adds the slow start of the first group twice here; kept as is.
        time = attempts * attemptTime * factor / efficient * crowd + s.groupChange / 2 * (event.long ? 1 : 2);
      }
    } else {
      let speed = s.subsequentRound;
      if (info.first) speed = 1;
      else if (info.final) speed = event.hardFinal && groups === 1 ? s.hardFinalRound : s.finalRound;
      time = attempts * attemptTime * speed / efficient * crowd;
    }
    out.duration = Math.max(0, round((time + changes) * 100) / 100 + extra);
    out.timePerGroup = out.duration / groups;                                        // R
    out.suggestedAttempt = suggested(row, attemptTime, out.duration);
    return out;
  }

  /** Column X */
  function suggested(row, attemptTime, duration) {
    return row.actual && duration ? attemptTime * row.actual / duration : null;
  }

  root.Engine = {
    EVENTS, ACTIVITIES, CUSTOM, FORMATS, FACTORS, defaultSettings, newRow, newCompetition, roomName,
    serialize, compact, deserialize, parseAdvance, formatAdvance, sanitize, isItem, changedSettings, compute, removeRow, parseClock, formatClock, parseLimit, formatLimit,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
