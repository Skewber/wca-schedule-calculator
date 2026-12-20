/* The user interface. All calculations are in engine.js, all file formats in exporters.js. */
(function () {
  'use strict';
  const E = globalThis.Engine, X = globalThis.Exporters, ICONS = globalThis.EventIcons, S = globalThis.Share,
    F = globalThis.Flat, L = globalThis.Live, H = globalThis.History;
  const $ = (id) => document.getElementById(id);
  const DRAFT_KEY = 'wca-schedule-planner-draft';

  let comp = E.newCompetition();
  let result;
  let savedText = E.serialize(comp);    // content of the file on disk, to detect unsaved changes
  let fileName = null, fileHandle = null; // the handle allows saving in place (Chrome, Edge)
  let bindings = [];                    // functions that bring the visible fields up to date
  const unreadable = new Map();         // field key -> message, for text that is not a valid value
  const openDetails = new Set();
  let editing = null;                   // key of the text field in which something is being typed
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

  let base = F.flatten(comp);           // the competition after the last finished change
  let undone = [], done = [];           // changes as made by Flat.diff

  function forgetChanges() {
    base = F.flatten(comp);
    undone = [];
    done = [];
  }

  /** Call when a change is finished, not for every key that is pressed */
  function snapshot() {
    const change = moveOn();
    if (!change) return;
    done = [...done.slice(-99), change];
    undone = [];
  }

  function moveOn(about) {
    const now = F.flatten(comp), change = F.diff(base, now);
    base = now;
    if (change && session) session.send(F.values(change), { by: myName(), ...about });
    return change;
  }

  /** Only touches what is still as the change left it, so nobody else's later changes are lost */
  function travel(step) {
    if (viewOnly()) return;
    snapshot();
    const [from, to] = step < 0 ? [done, undone] : [undone, done];
    if (!from.length) return;
    comp = F.unflatten(F.applyWhereUnchanged(base, F.invert(from.pop())));
    const change = moveOn();
    if (change) to.push(change);
    else toast('Nothing changed: somebody else has edited this since.');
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
    advance: { parse: E.parseAdvance, show: E.formatAdvance, error: 'must be a share such as 75% or a number such as 16 (top 16)' },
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
    if (!['text', 'limit', 'cutoff', 'clock', 'advance'].includes(kind)) el.inputMode = 'decimal';
    const show = () => { el.value = target[field] === null ? '' : k.show(target[field]); };
    show();
    if (kind === 'text') el.maxLength = 200;
    el.addEventListener('input', () => {
      editing = key;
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
    const finish = () => {
      if (rendering) return;
      editing = null;
      snapshot();
      refresh();
    };
    el.addEventListener('change', finish);
    el.addEventListener('blur', () => { if (editing === key) finish(); }); // after render() there is no "change"
    bindings.push((marks) => {
      if (editing !== key && !unreadable.has(key)) show();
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
      if (el.value !== target[field]) el.value = target[field];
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
    bindings.push(() => { if (date !== document.activeElement) date.value = comp.startDate; });
    const fixed = { get v() { return comp.fixedSeating ? 'yes' : 'no'; }, set v(value) { comp.fixedSeating = value === 'yes'; } };
    $('general').replaceChildren(
      field('Competition name', input(comp, 'name', 'text', { key: 'name', label: 'Competition name' }), { required: true }),
      field('First day', date, { title: 'Optional. Used to show the date of each day.' }),
      field('Fixed seating', select(fixed, 'v', [['no', 'No'], ['yes', 'Yes']], { key: 'fixedSeating', label: 'Fixed seating' }),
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
    ['Competitors', 'Expected number. Later rounds take it from the advancement of the round before.'],
    ['Advance', 'Who goes on to the next round: 75% or 16 (the top 16). Empty: the share under “Calculation settings”. At most 75% may advance.'],
    ['Minutes', 'Calculated duration. For activities you can enter it yourself.'], ['Groups', ''], ['', '']];
  const NUMBER_COLUMNS = [9, 10];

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
    bindings.push((marks) => {
      if (start !== document.activeElement) start.value = plan.start;
      start.classList.toggle('error', marks.has(key));
    });
    return h('label', {}, 'Starts at', start);
  }

  /** What happens in one room on one day */
  function renderPlan(plan, di, pi) {
    const label = `Add to day ${di + 1}` + (several() ? `, ${E.roomName(comp, pi)}` : '');
    const add = itemOptions(h('select', { 'aria-label': label, data: { key: `${di}.${pi}.add` } }, h('option', { value: '' }, '+ Add event or activity…')));
    add.addEventListener('change', () => {
      const row = E.newRow(add.value);
      plan.rows.push(row);
      structure();
      const first = document.querySelector(`[data-row="${row.id}"] input`);
      if (first) first.focus();
    });

    const el = h('div', { class: 'plan' },
      several() ? h('div', { class: 'day-head room-head' }, output(() => E.roomName(comp, pi), 'room-name'), startField(plan, di, pi),
        output(() => (plan.rows.length ? `Ends at ${clock(result.days[di].rooms[pi].end)}` : ''), 'muted')) : null,
      plan.rows.length ? h('div', { class: 'cols table-head' }, ...HEADINGS.map(([t, title], i) => h('span', { title, class: NUMBER_COLUMNS.includes(i) ? 'num' : '' }, t)))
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
        cells.push(h('span', { class: 'muted', style: 'grid-column: span 5' }, `${event.limitText} – each row is one attempt`));
      } else {
        const blind = event.kind === 'blind';
        cells.push(blind ? na() : input(row, 'timeLimit', 'limit', { key: key('timeLimit'), label: 'Time limit', placeholder: def('timeLimit', E.formatLimit) }));
        cells.push(input(row, 'cumulative', 'limit', { key: key('cumulative'), label: 'Cumulative time limit', placeholder: def('cumulative', E.formatLimit) }));
        cells.push(blind ? na() : input(row, 'cutoff', 'cutoff', { key: key('cutoff'), label: 'Cutoff', placeholder: () => def('cutoff', E.formatLimit)() || 'none' }));
        cells.push(input(row, 'competitors', 'count', { key: key('competitors'), label: 'Competitors', placeholder: def('competitors') }));
        cells.push(out().last ? na() : input(row, 'advance', 'advance', { key: key('advance'), label: 'Advance to the next round', placeholder: def('advance', String) }));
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
      h('button', { class: 'icon', title: 'Remove', 'aria-label': 'Remove', onclick: () => { E.removeRow(comp, di, pi, ri); structure(); toast(`${row.item} removed. Use Undo to bring it back.`); } }, '✕'));

    const grip = h('span', { class: 'grip', draggable: !viewOnly(), title: 'Drag to reorder' }, '⠿');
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
    ['advance', 'percent', 'Competitors who advance to the next round (%), unless a round says otherwise'],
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
    if (!from) return; // the schedule was replaced while dragging
    const at = from.rows.indexOf(row);
    from.rows.splice(at, 1);
    plan.rows.splice(from === plan && at < ri ? ri - 1 : ri, 0, row);
    dragged = null;
    structure();
    setTimeout(release); // the row that was dragged is gone, so there is no "dragend"
  }

  // ---- keeping the page up to date ---------------------------------------------------------

  /** Call after rows or days were added, moved or removed */
  function structure() {
    snapshot();
    render();
  }

  let rendering = false;
  function render() {
    const active = document.activeElement, focused = active && active.dataset.key;
    // Somebody else's change must not throw away what is being typed.
    const typed = focused && editing === focused ? { text: active.value, from: active.selectionStart, to: active.selectionEnd } : null;
    editing = null;
    rendering = true;
    bindings = [];
    unreadable.clear();
    result = E.compute(comp);
    renderGeneral();
    $('days').replaceChildren(...comp.days.map(renderDay));
    renderSettings();
    rendering = false;
    refresh();
    if (viewOnly()) for (const x of $('app').querySelectorAll(':is(#general, #days, #settings) :is(input, select, button):not([data-key$=".details"])')) x.disabled = true;
    const el = focused && byKey(focused);
    if (el) el.focus();
    if (el && typed) {
      el.value = typed.text;
      el.setSelectionRange(typed.from, typed.to);
      el.dispatchEvent(new Event('input'));
    }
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
    renderStatus();
    $('save-as').hidden = !fileHandle;
    $('history').hidden = !session;
    $('view-only').hidden = !viewOnly();
    $('add-day').disabled = viewOnly();
    $('undo').disabled = !done.length && !F.diff(base, F.flatten(comp));
    $('redo').disabled = !undone.length;
    if (session) rememberLive(); else storeDraft();
  }

  /** Separate from refresh(), because it changes while rows are being added or removed */
  function renderStatus() {
    const dirty = !session && isDirty();
    $('file-state').textContent = session ? (viewOnly() && liveState === 'live' ? '● Live – view only' : LIVE_STATES[liveState]) : (fileName || 'New competition') + (dirty ? ' – unsaved changes' : '');
    $('file-state').className = session ? `live ${liveState}` : '';
    document.title = (dirty ? '• ' : '') + (comp.name.trim() || 'New competition') + ' – WCA Schedule Planner';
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
    const id = key.split('.')[0];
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

  const readDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY));
  function loadDraft(draft) {
    load(draft.text, draft.fileName, null);
    savedText = E.serialize(E.deserialize(draft.savedText)); // may come from an older version
  }

  /** The own schedule that is put aside while editing live, if it is not saved to a file */
  function unsavedDraft() {
    try {
      const draft = readDraft(), own = E.deserialize(draft.text), text = E.serialize(own);
      if (text === E.serialize(E.deserialize(draft.savedText)) || text === E.serialize(comp)) return null;
      return { draft, name: own.name.trim() || 'without a name' };
    } catch { return null; }
  }

  function download(name, data, mime) {
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function load(text, name, handle) {
    const loaded = E.deserialize(text); // throws if it is not one of our files
    closeLive();
    comp = loaded;
    savedText = E.serialize(comp);
    fileName = name;
    fileHandle = handle;
    forgetChanges();
    openDetails.clear();
    render();
  }

  function mayDiscard() {
    if (!session) return !isDirty() || confirm('There are unsaved changes. Continue and lose them?');
    const own = unsavedDraft(); // the live schedule itself stays in the database
    return !own || confirm(`You still have an unsaved schedule of your own, “${own.name}”. Continue and lose it?`);
  }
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
    let copy;
    try { copy = `${SITE}#s=${await S.pack(comp)}`; } catch (e) { return alert(e.message); }
    const recent = session ? [] : readLive().recent;
    $('share-live').replaceChildren(...liveSection());
    $('share-recent').replaceChildren(...(recent.length ? [h('h3', {}, 'Your live schedules'),
      h('ul', {}, ...recent.map((r) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => { $('share-dialog').close(); joinLive(r); } }, r.name || 'Without a name'))))] : []));
    $('share-copy-link').replaceChildren(linkField('share', copy));
    $('share-long').hidden = copy.length <= 1900;
    if (!$('share-dialog').open) $('share-dialog').showModal();
  }

  function copyButton(id, text, get, label = 'Copy') {
    const button = h('button', { type: 'button', id }, label);
    // What is copied has to be ready before the click: Safari does not allow waiting in between.
    button.addEventListener('click', async () => {
      let copied = true;
      try { await navigator.clipboard.writeText(get()); } catch {
        if (text) text.select();
        copied = !!text && document.execCommand('copy');
      }
      button.textContent = copied ? 'Copied ✓' : 'Press Ctrl+C to copy';
    });
    return button;
  }

  function linkField(id, url) {
    const text = h('input', { type: 'text', id: `${id}-link`, value: url, readOnly: true, 'aria-label': 'Link' });
    text.addEventListener('focus', () => text.select());
    return h('div', { class: 'copy' }, text, copyButton(`${id}-copy`, text, () => url, 'Copy link'));
  }

  /** Opens the schedule in the address, if there is one */
  async function openLink() {
    if (location.hash.startsWith('#live=')) return openLive();
    const m = LINK.exec(location.hash);
    if (!m) return;
    // Without it, reloading the page would bring the original back and drop later changes.
    window.history.replaceState(null, '', location.pathname + location.search);
    if (!S.supported()) return alert('This browser is too old to open this link. Please update it.');
    try {
      const text = E.serialize(E.deserialize(await S.unpack(m[1])));
      if (!session && text === E.serialize(comp) && !unreadable.size) return;
      if (!mayDiscard()) return;
      load(text, 'Opened from a link', null);
      toast('Schedule opened from the link. This is your own copy; save it to keep it.');
    } catch (e) {
      alert(`The schedule in this link could not be opened.\n\n${e.message}`);
    }
  }

  // ---- live editing --------------------------------------------------------------------------------

  const LIVE_KEY = 'wca-schedule-planner-live';
  const LIVE_STATES = {
    connecting: '● Live – connecting…', live: '● Live – everything is saved online', sending: '● Live – saving…',
    offline: '○ Live – no connection. Your changes are sent as soon as it is back.',
  };
  // While a live schedule is open, `session` is the connection to it. The own schedule waits in the draft.
  let session = null, opening = null, liveState = 'connecting', refusedBefore = false;

  /** { name, setup: { db, code, shared } or null, recent: [{ db, id, name }] }, kept in this browser only */
  function readLive() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LIVE_KEY)) || {}; } catch { /* nothing usable */ }
    return { name: typeof saved.name === 'string' ? saved.name : '', setup: saved.setup || null, recent: Array.isArray(saved.recent) ? saved.recent : [] };
  }
  function writeLive(changes) {
    try { localStorage.setItem(LIVE_KEY, JSON.stringify({ ...readLive(), ...changes })); } catch { /* not allowed here */ }
  }

  // There are no accounts: everyone says who they are, so that the history shows who did what.
  const cleanName = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 40);
  const myName = () => readLive().name;
  const viewOnly = () => !!session && !myName();

  function nameField() {
    const el = h('input', { type: 'text', id: 'live-name', value: myName(), maxLength: 40, autocomplete: 'name' });
    el.addEventListener('change', () => {
      const name = cleanName(el.value);
      if (!name) return void (el.value = myName());
      const first = viewOnly();
      writeLive({ name });
      if (first) render();
    });
    return field('Your name, shown in the history', el);
  }

  $('view-only').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = cleanName($('view-only-name').value);
    if (!name) return $('view-only-name').focus();
    writeLive({ name });
    render();
    toast(`You can edit the schedule now, as ${name}.`);
  });

  const same = (a, b) => a.db === b.db && a.id === b.id;
  function rememberLive() {
    const { db, id } = session.target, name = comp.name.trim(), { recent } = readLive();
    if (recent[0] && same(recent[0], session.target) && recent[0].name === name) return;
    writeLive({ recent: [{ db, id, name }, ...recent.filter((r) => !same(r, session.target))].slice(0, 20) });
  }
  const forgetLive = (target) => writeLive({ recent: readLive().recent.filter((r) => !same(r, target)) });

  function liveSection() {
    const { setup } = readLive();
    const button = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, label);
    if (session) {
      return [h('p', {}, 'You are editing this schedule live. Everyone with this link can change it, and everyone sees the changes.'),
        linkField('live', SITE + L.link(session.target)), nameField(),
        h('div', { class: 'buttons' }, button('Leave', leaveLive), ...(setup && setup.db === session.target.db ? [button('End for everyone…', endLive), button('Setup…', openSetup)] : []))];
    }
    if (!setup) {
      return [h('p', {}, 'Several people can change the schedule at the same time. Whoever starts this needs a free Firebase database, which is set up once. Everyone else only needs the link.'),
        h('div', { class: 'buttons' }, button('Set up live editing…', openSetup))];
    }
    return [h('p', {}, 'Everyone with the link can change the schedule, and everyone sees the changes.'), nameField(),
      h('div', { class: 'buttons' }, button('Start live editing', startLive, 'primary'), button('Setup…', openSetup))];
  }

  async function startLive(e) {
    if (!myName()) {
      toast('Please enter your name first');
      return $('live-name').focus();
    }
    const button = e.target;
    button.disabled = true;
    button.textContent = 'Starting…';
    try {
      const target = await L.start(readLive().setup, F.flatten(comp), myName());
      const text = E.serialize(comp), file = [fileName, fileHandle];
      savedText = text; // it is online now, so the draft no longer counts as unsaved work
      storeDraft();
      await joinLive(target);
      [fileName, fileHandle] = file;
      refresh();
      share();
    } catch (error) {
      alert(error.message);
      share();
    }
  }

  function openLive() {
    const target = L.parseLink(location.hash);
    if (target) joinLive(target);
    else {
      window.history.replaceState(null, '', location.pathname + location.search);
      alert('This link to a live schedule is incomplete or damaged. Please ask for it again and make sure that it is copied completely.');
    }
  }

  /** Resolves as soon as the schedule is shown */
  function joinLive(target) {
    if (session && same(session.target, target)) return Promise.resolve();
    closeLive();
    // The link stays in the address bar, so reloading or a bookmark lead back to the same schedule.
    window.history.replaceState(null, '', L.link(target));
    liveState = 'connecting';
    toast('Opening the live schedule…');
    return new Promise((resolve, reject) => {
      let s = null;
      s = opening = L.join(target, {
        state: (state) => {
          if (s && s !== session && s !== opening) return;
          liveState = state;
          if (s && s === session) renderStatus();
        },
        data: (flat) => {
          if (s === session) {
            receive(flat);
            clearTimeout(historyTimer);
            if ($('history-dialog').open) historyTimer = setTimeout(showHistory, 1000);
            return;
          }
          opening = null;
          session = s;
          comp = F.unflatten(flat);
          forgetChanges();
          fileName = fileHandle = null;
          openDetails.clear();
          render();
          toast(myName() ? `You are editing live as ${myName()}. Everyone with the link sees your changes.` : 'You are viewing a live schedule. Enter your name to edit it.');
          resolve();
        },
        refused: (message) => {
          if (!/permission/i.test(message)) return toast(`A change could not be saved online and was undone: ${message}`);
          toast('The database refused a change, so it was undone.');
          if (!refusedBefore) alert('The database refused your change, so it was undone.\n\nIf this happens with every change, its access rules are from an older version of the planner. Whoever set up the database has to copy the rules again (“Share…”, “Setup…”) and publish them in Firebase.');
          refusedBefore = true;
        },
        gone: (message) => {
          forgetLive(target);
          if (s === session) {
            $('share-dialog').close();
            $('history-dialog').close();
            keepCopy();
            alert(`${message}\n\nYou still have a copy of it here. Save it if you want to keep it.`);
          } else {
            closeLive();
            alert(message);
            reject(new Error(message));
          }
        },
      });
    }).catch(() => {});
  }

  // Rebuilding the page between pressing and releasing the mouse button, or while a row is being
  // dragged, would make the click or the row get lost. What comes in then is shown right afterwards.
  let pressed = null, waiting = false;
  document.addEventListener('pointerdown', () => {
    clearTimeout(pressed);
    pressed = setTimeout(release, 1000); // an opened list does not tell when the button is released
  }, true);
  for (const type of ['pointerup', 'pointercancel', 'dragend']) document.addEventListener(type, () => setTimeout(release), true);
  function release() {
    clearTimeout(pressed);
    pressed = null;
    if (waiting && session && !dragged) receive(session.view());
  }

  /** Something came in from the others: show it, but keep what is being typed here */
  function receive(flat) {
    waiting = pressed !== null || dragged !== null;
    if (waiting) return;
    const typing = F.diff(base, F.flatten(comp));
    const next = F.unflatten(flat);
    const received = Object.fromEntries(Object.entries(F.flatten(next)).filter(([path]) => path in flat));
    if (!F.diff(base, received)) return;
    base = received;
    const merged = typing ? F.unflatten(F.apply(F.flatten(next), F.values(typing))) : next;

    // If only values have changed, the page can stay as it is. That does not disturb anybody
    // who has just opened a list or is about to click something.
    const shape = (c) => JSON.stringify([c.rooms.map((r) => r.id), c.days.map((d) => [d.id, d.rooms.map((p) => p.rows.map((r) => [r.id, r.item]))])]);
    if (shape(merged) !== shape(comp)) {
      comp = merged;
      render();
      return;
    }
    const { rooms, days, settings, ...general } = merged;
    Object.assign(comp, general);
    for (const [key, v] of Object.entries(settings)) {
      if (typeof v === 'object') Object.assign(comp.settings[key], v);
      else comp.settings[key] = v;
    }
    rooms.forEach((r, i) => Object.assign(comp.rooms[i], r));
    days.forEach((d, i) => {
      comp.days[i].pos = d.pos;
      d.rooms.forEach((p, j) => {
        comp.days[i].rooms[j].start = p.start;
        p.rows.forEach((r, n) => Object.assign(comp.days[i].rooms[j].rows[n], r));
      });
    });
    refresh();
  }

  function closeLive() {
    if (!session && !opening) return;
    for (const s of [session, opening]) if (s) s.close();
    session = opening = null;
    if (location.hash.startsWith('#live=')) window.history.replaceState(null, '', location.pathname + location.search);
  }

  /** Go on with the schedule on this computer only */
  function keepCopy() {
    const own = unsavedDraft(), text = E.serialize(comp);
    closeLive();
    if (own && !confirm(`Keep a copy of the live schedule here? It would replace your own unsaved schedule, “${own.name}”.\n\nOK: keep the copy\nCancel: go back to your own schedule`)) return loadDraft(own.draft), render();
    load(text, 'Copy of a live schedule', null);
    savedText = '';
    refresh();
  }

  function leaveLive() {
    snapshot();
    if (session.unsent() && !confirm('Some of your changes have not been sent yet, the others would not get them. Leave anyway?')) return;
    $('share-dialog').close();
    keepCopy();
  }

  async function endLive() {
    if (!confirm('End live editing for everyone? The schedule is removed from the database and the link stops working. Everyone who has it open keeps a copy.')) return;
    const { target } = session;
    try { await L.end(readLive().setup, target); } catch (e) { alert(e.message); } // session.gone does the rest
  }

  // The history: the database keeps the last changes, with the name and the time.
  const PAGE = 50;
  let historyTimer, shownVersions = PAGE;

  function openHistory() {
    shownVersions = PAGE;
    $('history-list').replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    $('history-dialog').showModal();
    showHistory();
  }

  async function showHistory() {
    const from = session, box = $('history-list');
    let versions;
    try {
      const { log, now } = await from.history();
      versions = H.versions(log, now).reverse();
    } catch (e) {
      box.replaceChildren(h('p', { class: 'warning' }, `The history could not be loaded. ${e.message}`));
      return;
    }
    if (from !== session || !$('history-dialog').open) return;
    const day = (v) => new Date(v.time).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const list = [];
    versions.slice(0, shownVersions).forEach((v, i) => {
      if (!i || day(v) !== day(versions[i - 1])) list.push(h('h3', {}, day(v)));
      list.push(renderVersion(v, i === 0));
    });
    if (!versions.length) list.push(h('p', { class: 'muted' }, 'No changes yet.'));
    if (versions.length > shownVersions) list.push(h('button', { type: 'button', onclick: () => { shownVersions += PAGE; showHistory(); } }, 'Show older changes'));
    const top = box.scrollTop;
    box.replaceChildren(...list);
    box.scrollTop = top;
  }

  const clockTime = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const fullTime = (t) => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${clockTime(t)}`;

  function renderVersion(v, newest) {
    const lines = H.describe(v.before, v.after), MAX = 8;
    if (lines.length > MAX + 1) lines.splice(MAX, Infinity, `and ${lines.length - MAX} more changes`);
    if (!lines.length) lines.push(F.diff(v.before, v.after) ? 'Order changed' : 'Live editing started');
    if (v.to) lines.unshift(`Restored the version of ${fullTime(v.to)}`);
    return h('div', { class: 'version' }, h('span', { class: 'time' }, clockTime(v.time)),
      h('div', {}, h('strong', {}, v.by), h('ul', {}, ...lines.map((l) => h('li', {}, l)))),
      newest ? h('span', { class: 'muted' }, 'Current') : viewOnly() ? null
        : h('button', { type: 'button', title: 'Go back to the schedule as it was right after this change', onclick: () => restore(v) }, 'Restore'));
  }

  function restore(v) {
    if (!confirm(`Go back to the schedule as it was on ${fullTime(v.time)}, after the change by ${v.by}?\n\nAll later changes are taken back, for everyone. They stay in the history, so you can return to them.`)) return;
    $('history-dialog').close();
    snapshot();
    comp = F.unflatten(v.after);
    const change = moveOn({ to: v.time });
    if (change) {
      done = [...done.slice(-99), change];
      undone = [];
    }
    render();
    toast(change ? `The version of ${fullTime(v.time)} is back. Use Undo to return.` : 'The schedule is already the same as this version.');
  }

  // The setup: everything is stored as soon as it is understood, there is no separate "Save".
  function openSetup() {
    $('share-dialog').close();
    $('setup-text').value = '';
    $('setup-error').hidden = true;
    renderSetup();
    $('setup-dialog').showModal();
  }

  function renderSetup() {
    const { setup } = readLive();
    $('setup-steps').hidden = $('setup-remove').hidden = !setup;
    $('setup-result').textContent = '';
    if (!setup) return;
    $('setup-db').textContent = setup.db;
    $('setup-own').hidden = !!setup.shared;
    const rules = h('textarea', { id: 'setup-rules', readOnly: true, rows: 6, spellcheck: false, 'aria-label': 'Access rules', value: L.rules(setup.code) });
    $('setup-rules-box').replaceChildren(rules, h('div', { class: 'buttons' }, copyButton('setup-rules-copy', rules, () => rules.value, 'Copy rules'),
      h('button', { type: 'button', id: 'setup-new-code', title: 'If somebody has the setup text who should not have it', onclick: newCode }, 'New organiser code…')));
    $('setup-friends').replaceChildren(copyButton('setup-text-copy', null, () => L.setupText(setup), 'Copy setup text'));
  }

  $('setup-text').addEventListener('input', () => {
    const text = $('setup-text').value;
    $('setup-error').hidden = true;
    if (!text.trim()) return;
    try {
      const found = L.parseSetup(text), { setup } = readLive();
      const known = setup && setup.db === found.db ? setup : null;
      writeLive({ setup: found.code ? { ...found, shared: !(known && known.code === found.code && !known.shared) } : known || { ...found, code: L.newCode(), shared: false } });
      renderSetup();
    } catch (e) {
      $('setup-error').textContent = e.message;
      $('setup-error').hidden = false;
    }
  });

  function newCode() {
    if (!confirm('Create a new organiser code? The rules change, so you have to publish them in Firebase again. After that, setup texts you have given to friends no longer work. Links to live schedules are not affected.')) return;
    writeLive({ setup: { ...readLive().setup, code: L.newCode() } });
    renderSetup();
  }

  $('setup-test').addEventListener('click', async () => {
    $('setup-result').className = 'muted';
    $('setup-result').textContent = 'Testing…';
    try {
      await L.test(readLive().setup);
      $('setup-result').textContent = '✓ Everything works. You can start live editing under “Share…”.';
    } catch (e) {
      $('setup-result').className = 'warning';
      $('setup-result').textContent = e.message;
    }
  });
  $('setup-remove').addEventListener('click', () => {
    if (!confirm('Remove the setup from this browser? Your live schedules stay online and their links keep working, but you need the setup text to end them or to start new ones.')) return;
    writeLive({ setup: null });
    renderSetup();
  });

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
  $('history').addEventListener('click', openHistory);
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
  window.addEventListener('beforeunload', (e) => {
    if (session) snapshot();
    if (session ? session.unsent() : isDirty()) e.preventDefault();
  });

  try {
    const draft = readDraft();
    if (draft) {
      loadDraft(draft);
      if (isDirty()) toast('Your unsaved work from last time was restored');
    }
  } catch { /* no usable draft */ }
  render();
  openLink();
  window.addEventListener('hashchange', openLink); // a link pasted into a tab with the planner
})();
