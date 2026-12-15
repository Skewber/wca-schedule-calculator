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

  // kind: 'normal'  = limited by a time limit (or a cumulative one)
  //       'blind'   = duration is derived from the cumulative time limit
  //       'attempt' = every row is one attempt (FMC, Multi-Blind)
  const EVENTS = {
    '2x2': { kind: 'normal', format: 'Avg of 5', attempt: 1.625 },
    '3x3': { kind: 'normal', format: 'Avg of 5', attempt: 2.375 },
    '4x4': { kind: 'normal', format: 'Avg of 5', attempt: 3.5, cutoff: true },
    '5x5': { kind: 'normal', format: 'Avg of 5', attempt: 5, cutoff: true, hardFinal: true },
    '6x6': { kind: 'normal', format: 'Mean of 3', attempt: 7.5, cutoff: true, hardFinal: true },
    '7x7': { kind: 'normal', format: 'Mean of 3', attempt: 10, cutoff: true, hardFinal: true },
    '3x3 OH': { kind: 'normal', format: 'Avg of 5', attempt: 2.5, cutoff: true },
    '3x3 BLD': { kind: 'blind', format: 'Best of 3' },
    '3x3 FMC': { kind: 'attempt', format: 'Mean of 3', attempt: 70, limitText: '60:00' },
    'Megaminx': { kind: 'normal', format: 'Avg of 5', attempt: 4.5, cutoff: true, hardFinal: true },
    'Pyraminx': { kind: 'normal', format: 'Avg of 5', attempt: 2 },
    'Square-1': { kind: 'normal', format: 'Avg of 5', attempt: 3.25, cutoff: true, hardFinal: true },
    'Clock': { kind: 'normal', format: 'Avg of 5', attempt: 3.75, cutoff: true, hardFinal: true },
    'Skewb': { kind: 'normal', format: 'Avg of 5', attempt: 2 },
    '4x4 BLD': { kind: 'blind', format: 'Best of 3', long: true },
    '5x5 BLD': { kind: 'blind', format: 'Best of 3', long: true },
    '3x3 MBLD': { kind: 'attempt', format: 'Best of 3', attempt: 75, limitText: '10 min/cube, max 60 min' },
    '6x6 / 7x7': { kind: 'normal', format: 'Mean of 3', attempt: 8.75, cutoff: true, hardFinal: true, double: true },
    '4x4 / 5x5 BLD': { kind: 'blind', format: 'Best of 3', long: true, double: true },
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
    const row = { item, title: '', noCutoff: false, format: '', fixed: '' };
    for (const f of ROW_NUMBERS) row[f] = null;
    return row;
  }

  function newCompetition() {
    return {
      name: '', startDate: '', timers: null, stages: 1, fixedSeating: false, extraTime: 0,
      settings: defaultSettings(), days: [{ start: '09:00', rows: [] }],
    };
  }

  // ---- files -------------------------------------------------------------

  const FILE_FORMAT = 'wca-schedule-planner';
  const FILE_VERSION = 1;

  function serialize(comp) {
    // Passing through the sanitizer drops anything that is only used by the GUI.
    return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, ...sanitize(comp) }, null, 2);
  }

  function deserialize(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('This file is damaged or is not a schedule file.'); }
    if (!data || data.format !== FILE_FORMAT) throw new Error('This is not a file saved by the WCA Schedule Planner.');
    if (!(data.version <= FILE_VERSION)) throw new Error('This file was saved by a newer version of the WCA Schedule Planner.');
    return sanitize(data);
  }

  const num = (v, min) => (typeof v === 'number' && isFinite(v) && v >= min ? v : null);
  const str = (v) => (typeof v === 'string' ? v : '');
  const count = (v) => (Number.isInteger(v) && v >= 1 ? v : null);

  function sanitize(d) {
    const comp = newCompetition();
    comp.name = str(d.name);
    comp.startDate = /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) ? d.startDate : '';
    comp.timers = count(d.timers);
    comp.stages = count(d.stages);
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
      comp.days = d.days.map((day) => ({
        start: parseClock(day && day.start) === null ? '' : day.start,
        rows: (Array.isArray(day && day.rows) ? day.rows : []).filter((r) => r && isItem(r.item)).map((r) => {
          const row = newRow(r.item);
          row.title = str(r.title);
          row.noCutoff = r.noCutoff === true;
          row.format = FORMATS.includes(r.format) ? r.format : '';
          row.fixed = r.fixed === 'yes' || r.fixed === 'no' ? r.fixed : '';
          for (const f of ROW_NUMBERS) row[f] = num(r[f], f === 'extra' ? -Infinity : 0);
          for (const f of ['groups', 'stages', 'timers', 'competitors']) row[f] = count(row[f]);
          return row;
        }),
      }));
    }
    return comp;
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

  /** '2:30', '2.5' and '2,5' all mean two and a half minutes. NaN if unreadable. */
  function parseLimit(text) {
    const t = text.trim().replace(',', '.');
    const m = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(t);
    const v = m ? +m[1] + +m[2] / 60 : /^(\d+\.?\d*|\.\d+)$/.test(t) ? +t : NaN;
    return v > 0 ? v : NaN;
  }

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

  function compute(comp) {
    const issues = [];
    const totals = {};
    for (const day of comp.days) for (const r of day.rows) totals[r.item] = (totals[r.item] || 0) + 1;

    const general = (field, message, level = 'error') => issues.push({ level, day: null, row: null, field, message });
    if (!comp.name.trim()) general('name', 'Competition name is missing');
    if (!comp.timers) general('timers', 'Number of prepared timers is missing');
    if (!comp.stages) general('stages', 'Number of stages is missing');

    const seen = {}, previous = {};
    const days = comp.days.map((day, di) => {
      const startMin = parseClock(day.start);
      const add = (level, field, message, ri = null) => issues.push({ level, day: di, row: ri, field, message });
      if (startMin === null) add('error', 'start', `Day ${di + 1}: start time is missing`);
      if (!day.rows.length) add('warn', null, `Day ${di + 1} is empty`);

      // Elapsed time is kept in whole hundredths of a minute so that sums are exact.
      let elapsed = startMin === null ? null : startMin * 100;
      const clock = () => (elapsed === null ? null : Math.ceil(elapsed / 500) * 5); // column B
      const firstStart = clock();

      const rows = day.rows.map((row, ri) => {
        const n = (seen[row.item] = (seen[row.item] || 0) + 1);
        const missing = [];
        const ctx = {
          comp, row, n, total: totals[row.item], prev: previous[row.item],
          need: (field, what) => missing.push({ field, what }),
          warn: (field, what) => add('warn', field, `Day ${di + 1}, ${name}: ${what}`, ri),
        };
        const event = EVENTS[row.item];
        let name = row.item === CUSTOM ? row.title.trim() || CUSTOM : row.item;
        let out;
        if (event) {
          const info = roundInfo(event.kind, n, ctx.total);
          name += ' ' + info.label;
          if (info.tooMany) add('error', 'item', `Day ${di + 1}, ${row.item}: ${info.label.toLowerCase()} (at most ${event.kind === 'attempt' ? '4 rounds of 3 attempts' : '4 rounds'})`, ri);
          out = event.kind === 'attempt' ? calcAttemptRow(ctx, event) : calcEvent(ctx, event, info);
          out.round = info.label;
          previous[row.item] = out;
        } else {
          out = calcActivity(ctx);
        }
        for (const m of missing) add('error', m.field, `Day ${di + 1}, ${name}: ${m.what}`, ri);

        out.name = row.item === CUSTOM ? row.title.trim() : row.item;
        out.isEvent = !!event;
        out.start = clock();
        elapsed = elapsed === null || out.duration === null ? null : elapsed + Math.round(out.duration * 100);
        out.end = clock();
        return out;
      });

      const end = clock();
      if (end !== null && end >= 1440) add('warn', null, `Day ${di + 1} runs past midnight`);
      return { start: firstStart, end, rows };
    });
    return { days, issues };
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

  function calcEvent({ comp, row, n, prev, need, warn }, event, info) {
    const s = comp.settings;
    const blind = event.kind === 'blind';
    const defaults = { format: event.format, extra: comp.extraTime, stages: comp.stages, timers: comp.timers, fixed: comp.fixedSeating };

    // F, G: later rounds reuse the limits of the previous round unless new ones are entered
    let timeLimit = blind ? null : row.timeLimit;
    let cumulative = row.cumulative;
    if (timeLimit === null && cumulative === null && prev) {
      timeLimit = defaults.timeLimit = prev.timeLimit;
      cumulative = defaults.cumulative = prev.cumulative;
    }
    if (blind && cumulative === null) need('cumulative', 'cumulative time limit is missing');
    if (!blind && timeLimit === null && cumulative === null) need('timeLimit', 'time limit (or cumulative time limit) is missing');

    // H
    const cutoff = blind || row.noCutoff ? null : row.cutoff;
    const cutoffRequired = !!event.cutoff && n === 1 && cumulative === null && !row.noCutoff;
    if (cutoffRequired && cutoff === null) need('cutoff', 'cutoff is missing (or tick "none")');

    // I: the unrounded number is passed on, so round 3 is based on 75% of 75% as in the sheet
    if (prev && prev.competitorsExact) defaults.competitors = floor(prev.competitorsExact * s.advance);
    const competitors = row.competitors ?? defaults.competitors ?? null;
    const competitorsExact = row.competitors ?? (prev && prev.competitorsExact ? prev.competitorsExact * s.advance : null);
    if (n === 1 && competitors === null) need('competitors', 'number of competitors is missing');
    if (n > 1 && competitors === 0) need('competitors', 'nobody is left for this round');
    if (prev && prev.competitors && competitors > prev.competitors) warn('competitors', 'more competitors than in the previous round');

    const stages = row.stages ?? comp.stages;                                        // N
    const timers = row.timers ?? comp.timers;                                        // O
    const fixed = row.fixed ? row.fixed === 'yes' : comp.fixedSeating;               // P
    const extra = row.extra ?? comp.extraTime;                                       // L
    const format = row.format || event.format;                                       // E
    const maxAttempts = ATTEMPTS[format] * (event.double && format === event.format ? 2 : 1); // V

    // J
    const limited = !blind && (cutoff !== null || cumulative !== null);
    let makesCutoff = competitors;
    if (limited && competitors !== null) {
      defaults.makesCutoff = round(competitors * (cutoff !== null ? s.makesCutoff : s.makesCumulative));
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
      format, timeLimit, cumulative, cutoff, cutoffRequired, competitors, competitorsExact, limited, makesCutoff,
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

    if (competitors === 0 || (!blind && timeLimit === null && cumulative === null) || (cutoffRequired && cutoff === null)) return out;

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
    EVENTS, ACTIVITIES, CUSTOM, FORMATS, FACTORS, defaultSettings, newRow, newCompetition,
    serialize, deserialize, compute, parseClock, formatClock, parseLimit, formatLimit,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
