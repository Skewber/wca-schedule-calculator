/* The user interface. All calculations are in engine.js, all file formats in exporters.js. */
(function () {
  'use strict';
  const E = globalThis.Engine, X = globalThis.Exporters, ICONS = globalThis.EventIcons, S = globalThis.Share;
  const $ = (id) => document.getElementById(id);
  const DRAFT_KEY = 'wca-schedule-planner-draft';

  let comp = E.newCompetition();
  let result;
  let savedText = E.serialize(comp);    // content of the file on disk, to detect unsaved changes
  let fileName = null, fileHandle = null; // the handle allows saving in place (Chrome, Edge)
  let bindings = [];                    // functions that bring the visible fields up to date
  const unreadable = new Map();         // field key -> message, for text that is not a valid value
  const openDetails = new Set();
  let nextId = 1;
  let settingsOpen = false;

  // ---- small helpers ---------------------------------------------------------------

  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'data') Object.assign(el.dataset, v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...children.filter((c) => c !== null && c !== undefined));
    return el;
  }

  let toastTimer;
  function toast(message) {
    $('toast').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4000);
  }

  const trim = (n, digits = 2) => (n === null || n === undefined ? '' : String(+n.toFixed(digits)));
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // ---- undo ------------------------------------------------------------------------

  let history = [E.serialize(comp)], position = 0;

  function snapshot() {
    const text = E.serialize(comp);
    if (text === history[position]) return;
    history = history.slice(Math.max(0, position - 99), position + 1);
    history.push(text);
    position = history.length - 1;
  }
  function travel(step) {
    snapshot();
    if (!history[position + step]) return;
    position += step;
    comp = E.deserialize(history[position]);
    render();
  }

  // ---- reading what is typed ----------------------------------------------------------

  const number = (t) => (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t) ? +t.replace(',', '.') : NaN);
  const KINDS = {
    count: { parse: (t) => { const n = number(t); return Number.isInteger(n) && n >= 1 && n < 1e5 ? n : NaN; }, show: trim, error: 'must be a whole number of at least 1' },
    whole0: { parse: (t) => { const n = number(t); return Number.isInteger(n) && n >= 0 && n < 1e5 ? n : NaN; }, show: trim, error: 'must be a whole number' },
    minutes: { parse: (t) => { const n = number(t); return n > 0 && n < 1e4 ? n : NaN; }, show: (n) => trim(n, 4), error: 'must be a number of minutes' },
    signed: { parse: (t) => { const n = number(t); return Math.abs(n) < 1e4 ? n : NaN; }, show: trim, error: 'must be a number of minutes (may be negative)' },
    limit: { parse: E.parseLimit, show: E.formatLimit, error: 'must be a time such as 2:30 or 230 (2 min 30 s)' },
    cutoff: { parse: (t) => (/^(0+|none|no|-)$/i.test(t) ? 0 : E.parseLimit(t)), show: (v) => (v === 0 ? 'none' : E.formatLimit(v)), error: 'must be a time such as 1:30 or 130 (1 min 30 s), or 0 for none' },
    factor: { parse: (t) => { const n = number(t); return n >= 0 && n < 1e4 ? n : NaN; }, show: (n) => trim(n, 4), error: 'must be a number' },
    percent: { parse: (t) => { const n = number(t.replace(/\s*%$/, '')); return n >= 0 && n <= 1000 ? n / 100 : NaN; }, show: (n) => trim(n * 100), error: 'must be a percentage' },
    clock: { parse: (t) => { const c = t.replace(/^(\d{1,2})(\d\d)$/, '$1:$2'); return E.parseClock(c) === null ? NaN : c.padStart(5, '0'); }, show: (t) => t, error: 'must be a time of day such as 13:30' },
    text: { parse: (t) => t, show: (t) => t },
  };

  /**
   * A text field bound to target[field]. `placeholder` may be a function: it shows the
   * automatic value that is used while the field is empty.
   */
  function input(target, field, kind, { key, label, placeholder = '', fallback = null, title = '' } = {}) {
    const k = KINDS[kind];
    const el = h('input', { type: 'text', title, autocomplete: 'off', 'aria-label': label, data: { key } });
    if (!['text', 'limit', 'cutoff', 'clock'].includes(kind)) el.inputMode = 'decimal';
    const show = () => { el.value = target[field] === null ? '' : k.show(target[field]); };
    show();
    el.addEventListener('input', () => {
      const t = kind === 'text' ? el.value : el.value.trim();
      unreadable.delete(key);
      if (kind !== 'text' && t === '') {
        target[field] = fallback;
      } else {
        const v = k.parse(t);
        if (Number.isNaN(v)) {
          target[field] = fallback;
          unreadable.set(key, `${label}: “${t}” ${k.error}`);
        } else target[field] = v;
      }
      refresh();
    });
    // Leaving the field shows the value the way it was understood, e.g. 2,5 -> 2:30
    el.addEventListener('change', () => { if (!unreadable.has(key)) show(); snapshot(); refresh(); });
    bindings.push((marks) => {
      const p = typeof placeholder === 'function' ? placeholder() : placeholder;
      const mark = unreadable.has(key) ? 'error' : marks.get(key);
      el.placeholder = mark === 'error' && !p ? 'required' : p || '';
      el.classList.toggle('error', mark === 'error');
      el.classList.toggle('suspect', mark === 'warn');
      el.setAttribute('aria-invalid', mark === 'error');
    });
    return el;
  }

  function select(target, field, options, { key, label, title = '', onchange } = {}) {
    const el = h('select', { title, 'aria-label': label, data: { key } });
    for (const [value, text] of options) el.append(h('option', { value }, typeof text === 'function' ? '' : text));
    el.value = target[field];
    el.addEventListener('change', () => { target[field] = el.value; snapshot(); (onchange || refresh)(); });
    bindings.push((marks) => {
      options.forEach(([, text], i) => { if (typeof text === 'function') el.options[i].textContent = text(); });
      el.classList.toggle('error', marks.get(key) === 'error');
    });
    return el;
  }

  const field = (label, control, { required = false, title = '' } = {}) =>
    h('label', { class: 'field' + (required ? ' required' : ''), title }, h('span', {}, label), control);

  function output(text, cls = 'out') {
    const el = h('span', { class: cls });
    bindings.push(() => { el.textContent = text(); });
    return el;
  }

  // ---- sections ------------------------------------------------------------------------

  function renderGeneral() {
    const date = h('input', { type: 'date', value: comp.startDate, data: { key: 'startDate' }, onchange: () => { comp.startDate = date.value; snapshot(); refresh(); } });
    const fixed = { v: comp.fixedSeating ? 'yes' : 'no' };
    $('general').replaceChildren(
      field('Competition name', input(comp, 'name', 'text', { key: 'name', label: 'Competition name' }), { required: true }),
      field('First day', date, { title: 'Optional. Used to show the date of each day.' }),
      field('Fixed seating', select(fixed, 'v', [['no', 'No'], ['yes', 'Yes']], { key: 'fixedSeating', label: 'Fixed seating', onchange: () => { comp.fixedSeating = fixed.v === 'yes'; snapshot(); refresh(); } }),
        { title: 'Everybody keeps the same station for the whole group. Faster, but needs one judge per competitor.' }),
      field('Extra min. per round', input(comp, 'extraTime', 'signed', { key: 'extraTime', label: 'Extra minutes per round', placeholder: '0', fallback: 0 }),
        { title: 'Added to every round of every event. May be negative.' }),
      h('div', { class: 'rooms' }, ...comp.rooms.map(renderRoom),
        h('button', { id: 'add-room', title: 'For events that take place at the same time in another room', onclick: addRoom }, '+ Add room')),
    );
  }

  const several = () => comp.rooms.length > 1;

  function renderRoom(room, i) {
    const opt = (f, label) => input(room, f, 'count', { key: `rooms.${i}.${f}`, label: several() ? `${label} in room ${i + 1}` : label });
    return h('div', { class: 'room' },
      several() ? field('Room', input(room, 'name', 'text', { key: `rooms.${i}.name`, label: `Name of room ${i + 1}`, placeholder: `Room ${i + 1}` })) : null,
      field('Prepared timers', opt('timers', 'Prepared timers'),
        { required: true, title: 'How many timer stations are set up. If the efficiently used timers of your rounds are nearly always equal to this number, more timers would speed things up.' }),
      field('Stages', opt('stages', 'Stages'),
        { required: true, title: 'Number of stages / scrambling tables. Usually 1; more stages need more time between groups.' }),
      several() ? h('button', { class: 'icon', title: 'Remove this room and everything planned in it', 'aria-label': `Remove room ${i + 1}`, onclick: () => removeRoom(i) }, '✕') : null);
  }

  function addRoom() {
    comp.rooms.push({ name: several() ? '' : 'Side room', timers: null, stages: 1 });
    for (const day of comp.days) day.rooms.push({ start: day.rooms[0].start, rows: [] });
    structure();
    byKey(`rooms.${comp.rooms.length - 1}.timers`).focus();
  }

  function removeRoom(i) {
    const name = E.roomName(comp, i);
    comp.rooms.splice(i, 1);
    for (const day of comp.days) day.rooms.splice(i, 1);
    structure();
    toast(`${name} removed with everything planned in it. Use Undo to bring it back.`);
  }

  const HEADINGS = [['', ''], ['Time', ''], ['Event / activity', ''], ['Round', ''],
    ['Time limit', '230 or 2:30 for 2 min 30 s, 1500 for 15 min. Later rounds reuse the limit of the round before.'],
    ['Cumulative', 'Cumulative time limit over all attempts, 6000 or 60:00 for 60 min. For blindfolded events the duration is calculated from it, so it is always needed there.'],
    ['Cutoff', '130 or 1:30 for 1 min 30 s. Later rounds reuse the cutoff of the round before; enter 0 for a round without one.'],
    ['Competitors', 'Expected number. Later rounds suggest 75% of the round before.'],
    ['Minutes', 'Calculated duration. For activities you can enter it yourself.'], ['Groups', ''], ['', '']];

  function itemOptions(sel) {
    const group = (label, names) => h('optgroup', { label }, ...names.map((n) => h('option', { value: n }, n)));
    sel.append(group('Events', Object.keys(E.EVENTS)), group('Activities', [...Object.keys(E.ACTIVITIES), E.CUSTOM]));
    return sel;
  }

  function renderDay(day, di) {
    const planned = () => day.rooms.some((plan) => plan.rows.length);
    const title = h('h2');
    bindings.push(() => { title.textContent = X.dayTitle(comp.startDate, di); });
    return h('section', { class: 'day' },
      h('div', { class: 'day-head' }, title,
        several() ? null : startField(day.rooms[0], di, 0),
        output(() => (planned() ? `Ends at ${clock(result.days[di].end)}` : ''), 'muted'),
        h('span', { class: 'gap' }),
        comp.days.length > 1 ? h('button', { class: 'icon', onclick: () => { comp.days.splice(di, 1); structure(); toast(`Day ${di + 1} removed. Use Undo to bring it back.`); } }, 'Remove day') : null),
      several() ? renderOverview(di) : null,
      ...day.rooms.map((plan, pi) => renderPlan(plan, di, pi)));
  }

  function startField(plan, di, pi) {
    const key = `${di}.${pi}.start`;
    const start = h('input', { type: 'time', value: plan.start, data: { key }, onchange: () => { plan.start = start.value; snapshot(); refresh(); } });
    bindings.push((marks) => start.classList.toggle('error', marks.has(key)));
    return h('label', {}, 'Starts at', start);
  }

  /** What happens in one room on one day */
  function renderPlan(plan, di, pi) {
    const label = `Add to day ${di + 1}` + (several() ? `, ${E.roomName(comp, pi)}` : '');
    const add = itemOptions(h('select', { 'aria-label': label, data: { key: `${di}.${pi}.add` } }, h('option', { value: '' }, '+ Add event or activity…')));
    add.addEventListener('change', () => {
      const row = withId(E.newRow(add.value));
      plan.rows.push(row);
      structure();
      const first = document.querySelector(`[data-row="${row.id}"] input`);
      if (first) first.focus();
    });

    const el = h('div', { class: 'plan' },
      several() ? h('div', { class: 'day-head room-head' }, output(() => E.roomName(comp, pi), 'room-name'), startField(plan, di, pi),
        output(() => (plan.rows.length ? `Ends at ${clock(result.days[di].rooms[pi].end)}` : ''), 'muted')) : null,
      plan.rows.length ? h('div', { class: 'cols table-head' }, ...HEADINGS.map(([t, title], i) => h('span', { title, class: i === 8 || i === 9 ? 'num' : '' }, t)))
        : h('div', { class: 'empty' }, several() ? 'Nothing planned in this room on this day.' : 'Nothing planned yet. Add the first event or activity below; every further round of an event is added the same way.'),
      ...plan.rows.map((row, ri) => renderRow(row, di, pi, ri)),
      h('div', { class: 'add' }, add));

    el.addEventListener('dragover', (e) => { if (dragged && !e.target.closest('.row')) { e.preventDefault(); markDrop(el, 'drop-here'); } });
    el.addEventListener('drop', (e) => { if (dragged && !e.target.closest('.row')) { e.preventDefault(); moveRow(dragged, plan, plan.rows.length); } });
    return el;
  }

  /** The rooms of a day above each other on a common time axis, to see what overlaps */
  function renderOverview(di) {
    const el = h('div', { class: 'overview' });
    bindings.push(() => {
      const lanes = result.days[di].rooms.map((r) => r.rows.filter((x) => x.start !== null && x.end !== null));
      const all = lanes.flat();
      el.hidden = !all.length;
      if (!all.length) return;
      const from = Math.floor(Math.min(...all.map((x) => x.start)) / 60), to = Math.ceil(Math.max(...all.map((x) => x.end)) / 60);
      const percent = (minutes) => `${minutes / 60 / Math.max(1, to - from) * 100}%`;
      const step = Math.ceil((to - from) / 14), hours = [];
      for (let hour = from; hour < to; hour += step) hours.push(h('span', { style: `left: ${percent((hour - from) * 60)}` }, E.formatClock(hour * 60)));
      el.replaceChildren(
        ...lanes.flatMap((rows, i) => [h('span', { class: 'lane-name' }, E.roomName(comp, i)), h('div', { class: 'lane' }, ...rows.map((x) => {
          const text = [x.name, x.round].filter(Boolean).join(' ');
          return h('div', { class: 'block' + (x.isEvent ? '' : ' activity'), title: `${E.formatClock(x.start)} – ${E.formatClock(x.end)}  ${text}`,
            style: `left: ${percent(x.start - from * 60)}; width: ${percent(x.end - x.start)}` }, text);
        }))]),
        h('span'), h('div', { class: 'hours' }, ...hours));
    });
    return el;
  }

  const clock = (m) => E.formatClock(m) + (m >= 1440 ? ' (+1 day)' : '');

  function renderRow(row, di, pi, ri) {
    const event = E.EVENTS[row.item];
    const key = (f) => `${row.id}.${f}`;
    const out = () => result.days[di].rooms[pi].rows[ri];
    const def = (f, show = trim) => () => { const v = out().defaults[f]; return v === null || v === undefined ? '' : show(v); };
    const na = () => h('span', { class: 'na' }, '–');

    const item = itemOptions(h('select', { 'aria-label': 'Event or activity', data: { key: key('item') } }));
    item.value = row.item;
    item.addEventListener('change', () => {
      // Limits and cutoffs belong to the event, the number of people can be kept.
      Object.assign(row, E.newRow(item.value), { earliest: row.earliest, competitors: event && E.EVENTS[item.value] ? row.competitors : null });
      structure();
    });
    bindings.push((marks) => item.classList.toggle('error', marks.get(key('item')) === 'error'));

    const cells = [];
    if (!event) {
      cells.push(row.item === E.CUSTOM
        ? h('span', { class: 'wide-cell' }, input(row, 'title', 'text', { key: key('title'), label: 'Name of the activity', placeholder: 'What is it? (required)' }))
        : h('span', { class: 'wide-cell' }));
      cells.push(input(row, 'duration', 'minutes', { key: key('duration'), label: 'Duration in minutes', placeholder: def('duration') }), h('span'));
    } else {
      cells.push(output(() => out().round));
      if (event.kind === 'attempt') {
        cells.push(h('span', { class: 'muted', style: 'grid-column: span 4' }, `${event.limitText} – each row is one attempt`));
      } else {
        const blind = event.kind === 'blind';
        cells.push(blind ? na() : input(row, 'timeLimit', 'limit', { key: key('timeLimit'), label: 'Time limit', placeholder: def('timeLimit', E.formatLimit) }));
        cells.push(input(row, 'cumulative', 'limit', { key: key('cumulative'), label: 'Cumulative time limit', placeholder: def('cumulative', E.formatLimit) }));
        cells.push(blind ? na() : input(row, 'cutoff', 'cutoff', { key: key('cutoff'), label: 'Cutoff', placeholder: () => def('cutoff', E.formatLimit)() || 'none' }));
        cells.push(input(row, 'competitors', 'count', { key: key('competitors'), label: 'Competitors', placeholder: def('competitors') }));
      }
      cells.push(output(() => (out().duration === null ? '?' : trim(out().duration, 1)), 'out num'));
      cells.push(output(() => trim(out().groups), 'out num'));
    }

    // At the top or bottom of a list, the arrows go on to the next room or day.
    const plans = allPlans(), plan = comp.days[di].rooms[pi], at = plans.indexOf(plan);
    const first = at === 0 && ri === 0, last = at === plans.length - 1 && ri === plan.rows.length - 1;
    const detailsButton = h('button', { class: 'icon', title: 'Details and fine tuning', 'aria-label': 'Details', 'aria-expanded': openDetails.has(row.id), data: { key: key('details') }, onclick: () => toggleDetails(row.id) }, openDetails.has(row.id) ? '▴' : '▾');
    const buttons = h('span', { class: 'row-buttons' }, detailsButton,
      h('button', { class: 'icon', title: 'Move up', 'aria-label': 'Move up', disabled: first, data: { key: key('up') }, onclick: () => (ri ? moveRow(row, plan, ri - 1) : moveRow(row, plans[at - 1], plans[at - 1].rows.length)) }, '↑'),
      h('button', { class: 'icon', title: 'Move down', 'aria-label': 'Move down', disabled: last, data: { key: key('down') }, onclick: () => (ri < plan.rows.length - 1 ? moveRow(row, plan, ri + 2) : moveRow(row, plans[at + 1], 0)) }, '↓'),
      h('button', { class: 'icon', title: 'Remove', 'aria-label': 'Remove', onclick: () => { plan.rows.splice(ri, 1); structure(); toast(`${row.item} removed. Use Undo to bring it back.`); } }, '✕'));

    const grip = h('span', { class: 'grip', draggable: true, title: 'Drag to reorder' }, '⠿');
    const el = h('div', { class: 'row' + (event ? '' : ' activity'), data: { row: row.id } },
      h('div', { class: 'cols' }, grip, output(() => `${E.formatClock(out().start)} – ${E.formatClock(out().end)}`, 'time'), item, ...cells, buttons),
      openDetails.has(row.id) ? renderDetails(row, event, key, out, def) : null);

    grip.addEventListener('dragstart', (e) => {
      dragged = row;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.item);
      e.dataTransfer.setDragImage(el, 10, 10);
    });
    grip.addEventListener('dragend', () => { dragged = null; markDrop(null); });
    const below = (e) => { const r = el.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
    el.addEventListener('dragover', (e) => { if (dragged) { e.preventDefault(); markDrop(el, below(e) ? 'drop-after' : 'drop-before'); } });
    el.addEventListener('drop', (e) => { if (dragged) { e.preventDefault(); moveRow(dragged, plan, ri + (below(e) ? 1 : 0)); } });
    return el;
  }

  function renderDetails(row, event, key, out, def) {
    const opt = (f, kind, label, title) => field(label, input(row, f, kind, { key: key(f), label, placeholder: def(f) }), { title });
    const calc = (label, get, title = '') => {
      const o = h('output');
      bindings.push(() => { const v = get(out()); o.textContent = v === null || v === undefined || v === '' ? '–' : typeof v === 'number' ? trim(v) : v; });
      return h('div', { class: 'calc', title }, h('span', {}, label), o);
    };
    const earliest = opt('earliest', 'clock', 'Not before (time of day)', 'The earliest start, e.g. 13:30. If everything before it ends sooner, the room stays empty until then.');
    if (!event) return h('div', { class: 'details' }, earliest);
    const normal = event.kind === 'normal', seated = event.kind !== 'attempt';
    const makes = normal ? opt('makesCutoff', 'whole0', 'Make cutoff / cumulative', 'How many are expected to do all attempts. Suggested: 80% with a cutoff, 90% with a cumulative limit, everybody if the cutoff is only carried over from the previous round.') : null;
    if (makes) bindings.push(() => { makes.hidden = !out().limited; });
    return h('div', { class: 'details' },
      h('h3', {}, 'Fine tuning (empty = automatic value)'),
      earliest,
      opt('extra', 'signed', 'Extra minutes', 'Added to the calculated time, may be negative. For example when you expect a lack of scramblers.'),
      seated ? field('Format', select(row, 'format', [['', () => `Automatic (${event.format})`], ...E.FORMATS.map((f) => [f, f])], { key: key('format'), label: 'Format' })) : calc('Format', (o) => o.format),
      makes,
      opt('groups', 'count', 'Groups', 'Suggested from the number of competitors, timers and the attempt time.'),
      seated ? opt('stages', 'count', 'Stages') : null,
      seated ? opt('timers', 'count', 'Timers', 'To use fewer or more timers in this round only, e.g. for a head-to-head final.') : null,
      seated ? field('Fixed seating', select(row, 'fixed', [['', () => `Automatic (${comp.fixedSeating ? 'yes' : 'no'})`], ['yes', 'Yes'], ['no', 'No']], { key: key('fixed'), label: 'Fixed seating' })) : null,
      h('h3', {}, 'Calculated'),
      seated ? calc('Competitors per group', (o) => o.perGroup) : null,
      calc('Minutes per group', (o) => o.timePerGroup),
      seated ? calc('Efficiently used timers', (o) => o.efficientTimers, 'Small groups and short attempts cannot keep every timer busy.') : null,
      calc('Minutes per attempt', (o) => o.attemptTime, 'Includes scrambling, running and signing, not only solving.'),
      seated ? calc('Attempts (min. / max.)', (o) => `${o.minAttempts} / ${o.maxAttempts}`) : null,
      h('h3', {}, 'After the competition (optional)'),
      opt('actual', 'minutes', 'Actual duration (min.)', 'Has no effect on the schedule. Helps you to improve the attempt times for the next competition.'),
      calc('Suggested min. per attempt', (o) => o.suggestedAttempt, 'The attempt time that would have predicted the actual duration. Take it with a grain of salt.'));
  }

  function toggleDetails(id) {
    if (!openDetails.delete(id)) openDetails.add(id);
    render();
  }

  const FACTOR_FIELDS = [
    ['subsequentRound', 'percent', 'Attempt time in 2nd and 3rd rounds (% of first round)'],
    ['finalRound', 'percent', 'Attempt time in finals (% of first round)'],
    ['hardFinalRound', 'percent', 'Same, for events that are hard to scramble (5x5–7x7, Megaminx, Square-1, Clock)'],
    ['fixedSeating', 'percent', 'Attempt time with fixed seating (%)'],
    ['blind3x3', 'percent', '3x3 BLD: time needed (% of cumulative limit)'],
    ['longBlind', 'percent', '4x4 / 5x5 BLD: time needed (% of cumulative limit)'],
    ['makesCutoff', 'percent', 'Competitors who make a cutoff (%)'],
    ['makesCumulative', 'percent', 'Competitors who finish within a cumulative limit (%)'],
    ['advance', 'percent', 'Competitors who advance to the next round (%)'],
    ['standardTimers', 'count', 'Timers the attempt times are meant for (each timer more / less changes the time by 1%)'],
    ['groupChange', 'factor', 'Minutes to change between groups'],
    ['extraStageChange', 'factor', 'Extra minutes per group change for each further stage'],
  ];

  function renderSettings() {
    const s = comp.settings, d = E.defaultSettings();
    const make = (target, defaults, f, kind, label) => {
      const shown = KINDS[kind].show(defaults[f]);
      return field(label, input(target, f, kind, { key: `settings.${label}`, label, placeholder: shown, fallback: defaults[f], title: `Standard value: ${shown}` }));
    };
    const details = h('details', { open: settingsOpen, ontoggle: () => { settingsOpen = details.open; } },
      h('summary', {}, 'Calculation settings (advanced)'),
      h('div', { class: 'inner' },
        h('div', { class: 'muted' }, 'The experience values behind the calculation. They apply to the whole competition and are saved with it. Change them only if you know your events run faster or slower.'),
        h('h3', {}, 'Minutes per attempt, including scrambling and running'),
        h('div', { class: 'grid' }, ...Object.keys(s.attempt).map((k) => make(s.attempt, d.attempt, k, 'minutes', k))),
        h('h3', {}, 'Standard duration of activities in minutes'),
        h('div', { class: 'grid' }, ...Object.keys(s.activity).map((k) => make(s.activity, d.activity, k, 'minutes', k))),
        h('h3', {}, 'Factors'),
        h('div', { class: 'grid long' }, ...FACTOR_FIELDS.map(([f, kind, label]) => make(s, d, f, kind, label))),
        h('div', { class: 'buttons' }, h('button', { onclick: () => { comp.settings = E.defaultSettings(); structure(); toast('Standard values restored. Use Undo to go back.'); } }, 'Restore standard values'))));
    $('settings').replaceChildren(details);
  }

  // ---- moving rows -----------------------------------------------------------------------

  let dragged = null, dropMark = null;
  function markDrop(el, cls) {
    if (dropMark) dropMark.classList.remove('drop-before', 'drop-after', 'drop-here');
    dropMark = el;
    if (el) el.classList.add(cls);
  }
  const allPlans = () => comp.days.flatMap((d) => d.rooms);
  /** Put the row in front of what is now at position `ri` of `plan` (one room on one day) */
  function moveRow(row, plan, ri) {
    const from = allPlans().find((p) => p.rows.includes(row));
    const at = from.rows.indexOf(row);
    from.rows.splice(at, 1);
    plan.rows.splice(from === plan && at < ri ? ri - 1 : ri, 0, row);
    dragged = null;
    structure();
  }

  // ---- keeping the page up to date ---------------------------------------------------------

  const withId = (row) => { row.id = nextId++; return row; };

  /** Call after rows or days were added, moved or removed */
  function structure() {
    snapshot();
    render();
  }

  function render() {
    const focused = document.activeElement && document.activeElement.dataset.key;
    for (const plan of allPlans()) for (const row of plan.rows) if (!row.id) withId(row);
    bindings = [];
    unreadable.clear();
    result = E.compute(comp);
    renderGeneral();
    $('days').replaceChildren(...comp.days.map(renderDay));
    renderSettings();
    refresh();
    const el = focused && byKey(focused);
    if (el) el.focus();
  }

  const byKey = (key) => document.querySelector(`[data-key="${CSS.escape(key)}"]`);

  function issueKey(issue) {
    const { day, room, row, field } = issue;
    if (row !== null) return `${comp.days[day].rooms[room].rows[row].id}.${field}`;
    if (day !== null) return `${day}.${room || 0}.${field || 'add'}`;
    return room !== null ? `rooms.${room}.${field}` : field;
  }

  /** Recalculate and update everything in place, without touching the focus */
  function refresh() {
    result = E.compute(comp);
    const marks = new Map();
    for (const i of result.issues) {
      const k = issueKey(i);
      if (i.field && marks.get(k) !== 'error') marks.set(k, i.level);
    }
    for (const update of bindings) update(marks);
    renderIssues();
    renderEvents();
    const dirty = isDirty();
    $('file-state').textContent = (fileName || 'New competition') + (dirty ? ' – unsaved changes' : '');
    document.title = (dirty ? '• ' : '') + (comp.name.trim() || 'New competition') + ' – WCA Schedule Planner';
    $('save-as').hidden = !fileHandle;
    $('undo').disabled = position === 0 && E.serialize(comp) === history[0];
    $('redo').disabled = position >= history.length - 1;
    storeDraft();
  }

  /** Everything to show in the list, including text that could not be understood */
  function allIssues() {
    const list = result.issues.map((i) => ({ level: i.level, message: i.message, key: issueKey(i) }));
    for (const [key, message] of unreadable) {
      const at = list.findIndex((i) => i.key === key);
      if (at >= 0) list.splice(at, 1);
      list.push({ level: 'error', message, key });
    }
    return list.sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1));
  }

  /** The icons of all events in the schedule, in the header */
  function renderEvents() {
    const used = new Set(allPlans().flatMap((p) => p.rows.flatMap((r) => (E.EVENTS[r.item] ? E.EVENTS[r.item].ids : []))));
    const ids = [...used].join();
    if ($('events').dataset.ids === ids) return;
    $('events').dataset.ids = ids;
    $('events').hidden = !used.size;
    $('events').replaceChildren(...ICONS.filter(([id]) => used.has(id)).map(([, name, shapes]) => {
      const icon = h('span', { class: 'event', title: name, role: 'img', 'aria-label': name });
      icon.innerHTML = `<svg viewBox="0 0 500 500" aria-hidden="true">${shapes}</svg>`; // constant, from icons.js
      return icon;
    }));
  }

  function renderIssues() {
    const list = allIssues(), errors = list.filter((i) => i.level === 'error').length;
    const box = $('issues');
    box.className = 'issues' + (errors ? ' error' : list.length ? ' warn' : '');
    box.replaceChildren(
      h('strong', {}, errors ? `${plural(errors, 'field')} still to fill in or correct` : list.length ? 'Complete, but please check' : '✓ Everything is filled in'),
      ...(list.length ? [h('ul', {}, ...list.map((i) => h('li', { class: i.level }, h('button', { onclick: () => jumpTo(i.key) }, i.message))))] : []));
  }

  function jumpTo(key) {
    const id = +key.split('.')[0];
    if (!byKey(key) && allPlans().some((p) => p.rows.some((r) => r.id === id))) { openDetails.add(id); render(); }
    if (key.startsWith('settings.')) $('settings').firstChild.open = true;
    const el = byKey(key);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
  }

  // ---- files -----------------------------------------------------------------------------------

  const isDirty = () => E.serialize(comp) !== savedText || unreadable.size > 0;
  const safeName = () => (comp.name.trim() || 'competition').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+|[. ]+$/g, '') || 'competition';

  function storeDraft() {
    // Only a safety net (crash, closed tab), so a browser without storage is fine.
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ text: E.serialize(comp), savedText, fileName })); } catch { /* ignore */ }
  }

  function download(name, data, mime) {
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function load(text, name, handle) {
    comp = E.deserialize(text); // throws if it is not one of our files
    savedText = E.serialize(comp);
    fileName = name;
    fileHandle = handle;
    history = [savedText];
    position = 0;
    openDetails.clear();
    render();
  }

  const mayDiscard = () => !isDirty() || confirm('There are unsaved changes. Continue and lose them?');
  const PICKER = { types: [{ description: 'Competition schedule', accept: { 'application/json': ['.json'] } }] };

  async function open() {
    if (!mayDiscard()) return;
    if (!window.showOpenFilePicker) return $('file-input').click();
    try {
      const [handle] = await window.showOpenFilePicker(PICKER);
      const file = await handle.getFile();
      loadFile(file, handle);
    } catch (e) {
      if (e.name !== 'AbortError') $('file-input').click();
    }
  }

  async function loadFile(file, handle = null) {
    try {
      load(await file.text(), file.name, handle);
      toast(`${file.name} opened`);
    } catch (e) {
      alert(`“${file.name}” could not be opened.\n\n${e.message}`);
    }
  }

  const mayDropUnreadable = () => !unreadable.size || confirm(`Some entries cannot be understood and will be left empty:\n\n${[...unreadable.values()].join('\n')}\n\nContinue anyway?`);

  async function save(newFile) {
    if (!mayDropUnreadable()) return;
    const text = E.serialize(comp);
    const suggestedName = `${safeName()}.schedule.json`;
    if (window.showSaveFilePicker) {
      try {
        const handle = !newFile && fileHandle || await window.showSaveFilePicker({ ...PICKER, suggestedName });
        const stream = await handle.createWritable();
        await stream.write(text);
        await stream.close();
        fileHandle = handle;
        fileName = handle.name;
        savedText = text;
        refresh();
        return toast(`Saved as ${fileName}`);
      } catch (e) {
        if (e.name === 'AbortError') return;
        fileHandle = null; // no longer writable: fall back to a download
      }
    }
    download(suggestedName, text, 'application/json');
    fileName = suggestedName;
    savedText = text;
    refresh();
    toast(`${suggestedName} was saved by your browser (usually in the Downloads folder)`);
  }

  // ---- links ---------------------------------------------------------------------------------------

  // The schedule is in the part after "#", which browsers do not send to the server.
  const LINK = /^#s=(.+)$/;
  // A link to a file on this computer would be of no use to others.
  const SITE = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : 'https://skewber.github.io/wca-schedule-calculator/';

  async function share() {
    if (!S.supported()) return alert('This browser is too old to create links. Please update it, or save the schedule and send the file.');
    if (!mayDropUnreadable()) return;
    let link;
    try { link = `${SITE}#s=${await S.pack(comp)}`; } catch (e) { return alert(e.message); }
    $('share-link').value = link;
    $('share-long').hidden = link.length <= 1900;
    $('share-copy').textContent = 'Copy link';
    $('share-dialog').showModal();
    $('share-link').select();
  }

  // The link is ready before the click: Safari does not allow waiting between click and copying.
  async function copyLink() {
    let copied = true;
    try { await navigator.clipboard.writeText($('share-link').value); } catch {
      $('share-link').select();
      copied = document.execCommand('copy');
    }
    $('share-copy').textContent = copied ? 'Copied ✓' : 'Press Ctrl+C to copy';
  }

  /** Opens the schedule in the address, if there is one */
  async function openLink() {
    const m = LINK.exec(location.hash);
    if (!m) return;
    // Without it, reloading the page would bring the original back and drop later changes.
    window.history.replaceState(null, '', location.pathname + location.search);
    if (!S.supported()) return alert('This browser is too old to open this link. Please update it.');
    try {
      const text = E.serialize(E.deserialize(await S.unpack(m[1])));
      if (text === E.serialize(comp) && !unreadable.size) return;
      if (isDirty() && !confirm('The link contains a schedule, but you have unsaved changes in your own. Open the one from the link and lose your changes?')) return;
      load(text, 'Opened from a link', null);
      toast('Schedule opened from the link. This is your own copy; save it to keep it.');
    } catch (e) {
      alert(`The schedule in this link could not be opened.\n\n${e.message}`);
    }
  }

  // ---- export ------------------------------------------------------------------------------------

  for (const [id, f] of Object.entries(X.FORMATS)) {
    $('export-formats').append(h('label', {}, h('input', { type: 'radio', name: 'format', value: id, checked: id === 'xlsx' }), f.label));
  }

  function openExport() {
    const errors = allIssues().filter((i) => i.level === 'error').length;
    $('export-warning').hidden = !errors;
    $('export-warning').textContent = `${plural(errors, 'field')} still to fill in or correct. Times that cannot be calculated yet are exported as “?”.`;
    $('export-ok').textContent = errors ? 'Export anyway' : 'Export';
    $('export-dialog').returnValue = '';
    $('export-dialog').showModal();
  }

  const table = () => X.buildTable(comp, result, $('export-details').checked);

  function print() {
    $('print-area').innerHTML = X.htmlBody(table()); // escaped by htmlBody
    window.print();
  }

  $('export-dialog').addEventListener('close', () => {
    if ($('export-dialog').returnValue !== 'ok') return;
    const id = document.querySelector('[name=format]:checked').value, t = table();
    if (id === 'pdf' && !X.canPDF(t)) {
      alert('The schedule contains characters that the built-in PDF export does not support. The print dialog opens instead: choose “Save as PDF” there.');
      return print();
    }
    const name = `${safeName()} schedule.${id}`;
    download(name, X.FORMATS[id].write(t), X.FORMATS[id].mime);
    toast(`${name} exported`);
  });
  $('export-cancel').addEventListener('click', () => $('export-dialog').close());
  $('print').addEventListener('click', () => { $('export-dialog').close('print'); print(); });

  // ---- start ----------------------------------------------------------------------------------------

  $('new').addEventListener('click', () => { if (mayDiscard()) load(E.serialize(E.newCompetition()), null, null); });
  $('open').addEventListener('click', open);
  $('save').addEventListener('click', () => save(false));
  $('save-as').addEventListener('click', () => save(true));
  $('undo').addEventListener('click', () => travel(-1));
  $('redo').addEventListener('click', () => travel(1));
  $('export').addEventListener('click', openExport);
  $('share').addEventListener('click', share);
  $('share-copy').addEventListener('click', copyLink);
  $('add-day').addEventListener('click', () => { comp.days.push({ rooms: comp.days.at(-1).rooms.map((p) => ({ start: p.start || '09:00', rows: [] })) }); structure(); });
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadFile(f); });

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); save(false); }
    if (k === 'o') { e.preventDefault(); open(); }
    // Inside a text field the browser's own undo for typing is used.
    const typing = e.target.matches('input:not([type=checkbox])');
    if (k === 'z' && !typing) { e.preventDefault(); travel(e.shiftKey ? 1 : -1); }
    if (k === 'y' && !typing) { e.preventDefault(); travel(1); }
  });
  window.addEventListener('beforeunload', (e) => { if (isDirty()) e.preventDefault(); });

  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (draft) {
      load(draft.text, draft.fileName, null);
      savedText = E.serialize(E.deserialize(draft.savedText)); // may come from an older version
      if (isDirty()) toast('Your unsaved work from last time was restored');
    }
  } catch { /* no usable draft */ }
  render();
  openLink();
  window.addEventListener('hashchange', openLink); // a link pasted into a tab with the planner
})();
