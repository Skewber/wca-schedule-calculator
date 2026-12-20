/*
 * Turns a computed schedule into files: xlsx, ods, pdf, csv, html, md.
 * No libraries and no browser APIs, so it also runs in the Node tests.
 */
(function (root) {
  'use strict';
  const E = root.Engine;

  // ---- the table that every format is made from --------------------------------

  // type: 'time' = minutes since midnight, 'num' = number, 'text'. null = empty cell.
  const COLUMNS = [
    { key: 'start', label: 'Start', type: 'time' },
    { key: 'end', label: 'End', type: 'time' },
    { key: 'name', label: 'Event / activity', type: 'text' },
    { key: 'round', label: 'Round', type: 'text' },
    { key: 'format', label: 'Format', type: 'text' },
    { key: 'timeLimit', label: 'Time limit', type: 'text', get: (r) => r.limitText || E.formatLimit(r.timeLimit) },
    { key: 'cumulative', label: 'Cumulative limit', type: 'text', get: (r) => E.formatLimit(r.cumulative) },
    { key: 'cutoff', label: 'Cutoff', type: 'text', get: (r) => E.formatLimit(r.cutoff) },
    { key: 'competitors', label: 'Competitors', type: 'num' },
    { key: 'advanceText', label: 'Advance', type: 'text' },
  ];
  const ROOM_COLUMN = { key: 'room', label: 'Room', type: 'text' }; // only with more than one room
  const DETAIL_COLUMNS = [
    { key: 'duration', label: 'Minutes', type: 'num' },
    { key: 'groups', label: 'Groups', type: 'num' },
    { key: 'perGroup', label: 'Per group', type: 'num' },
    { key: 'timePerGroup', label: 'Min. / group', type: 'num' },
    { key: 'stages', label: 'Stages', type: 'num' },
    { key: 'timers', label: 'Timers', type: 'num' },
    { key: 'fixed', label: 'Fixed seating', type: 'text', get: (r) => (r.fixed === undefined ? '' : r.fixed ? 'Yes' : 'No') },
  ];

  function dayDate(startDate, index) {
    if (!startDate) return null;
    const d = new Date(startDate + 'T00:00:00Z');
    if (isNaN(d)) return null;
    d.setUTCDate(d.getUTCDate() + index);
    return d;
  }

  function dayTitle(startDate, index) {
    const d = dayDate(startDate, index);
    const text = d && d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `Day ${index + 1}` + (text ? ` – ${text}` : '');
  }

  function buildTable(comp, result, details) {
    const columns = details ? [...COLUMNS, ...DETAIL_COLUMNS] : [...COLUMNS];
    if (comp.rooms.length > 1) columns.splice(2, 0, ROOM_COLUMN);
    return {
      title: comp.name.trim() || 'Competition schedule',
      columns,
      days: result.days.map((day, i) => {
        const d = dayDate(comp.startDate, i);
        return {
          title: dayTitle(comp.startDate, i),
          number: i + 1,
          date: d ? d.toISOString().slice(0, 10) : '',
          rows: day.order.map((r) => columns.map((c) => {
            const v = c.get ? c.get(r) : r[c.key];
            if (v === undefined || v === null || v === '') return null;
            return c.type === 'num' ? Math.round(v * 10) / 10 : v;
          })),
        };
      }),
    };
  }

  const cellText = (v, col) => (v === null ? (col.type === 'time' ? '?' : '') : col.type === 'time' ? E.formatClock(v) : String(v));

  // ---- text formats --------------------------------------------------------------

  function toCSV(table, separator = ',') {
    const quote = (s) => (/["\r\n]/.test(s) || s.includes(separator) ? '"' + s.replace(/"/g, '""') + '"' : s);
    const lines = [['Day', 'Date', ...table.columns.map((c) => c.label)]];
    for (const day of table.days) {
      for (const row of day.rows) lines.push([String(day.number), day.date, ...row.map((v, i) => cellText(v, table.columns[i]))]);
    }
    // The byte order mark makes Excel read umlauts correctly.
    return '﻿' + lines.map((l) => l.map(quote).join(separator)).join('\r\n') + '\r\n';
  }

  function toMarkdown(table) {
    const esc = (s) => s.replace(/([\\|*_`<[\]])/g, '\\$1').replace(/\s+/g, ' ');
    const line = (cells) => '| ' + cells.join(' | ') + ' |';
    const out = ['# ' + esc(table.title)];
    for (const day of table.days) {
      out.push('', '## ' + esc(day.title), '', line(table.columns.map((c) => c.label)),
        line(table.columns.map((c) => (c.type === 'num' ? '---:' : '---'))),
        ...day.rows.map((r) => line(r.map((v, i) => esc(cellText(v, table.columns[i]))))));
    }
    return out.join('\n') + '\n';
  }

  // eslint-disable-next-line no-control-regex
  const xml = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const HTML_STYLE = `body{font:14px/1.4 system-ui,sans-serif;margin:2rem;color:#1a1a1a;background:#fff}
h1{font-size:1.5rem;margin:0 0 1rem}h2{font-size:1.1rem;margin:1.5rem 0 .4rem}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #c9ccd1;padding:.3rem .5rem;text-align:left}
th{background:#e8ecf2}td.num,th.num{text-align:right}tr.activity td{background:#f4f5f7}tr{break-inside:avoid}h2{break-after:avoid}
@media print{body{margin:0;font-size:10px}@page{size:A4 landscape;margin:12mm}}`;

  function htmlBody(table) {
    const cls = (c) => (c.type === 'num' ? ' class="num"' : '');
    return `<h1>${xml(table.title)}</h1>` + table.days.map((day) => `
<h2>${xml(day.title)}</h2>
<table><thead><tr>${table.columns.map((c) => `<th${cls(c)}>${xml(c.label)}</th>`).join('')}</tr></thead>
<tbody>${day.rows.map((r) => `
<tr${isActivity(table, r) ? ' class="activity"' : ''}>${r.map((v, i) => `<td${cls(table.columns[i])}>${xml(cellText(v, table.columns[i]))}</td>`).join('')}</tr>`).join('')}
</tbody></table>`).join('');
  }

  function toHTML(table) {
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${xml(table.title)}</title><style>${HTML_STYLE}</style></head>
<body>${htmlBody(table)}</body></html>
`;
  }

  const isActivity = (table, row) => row[table.columns.findIndex((c) => c.key === 'round')] === null;

  // ---- zip container (xlsx and ods are zip files) -----------------------------------

  const CRC = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** files: [[name, text], ...], stored uncompressed */
  function zip(files) {
    const enc = new TextEncoder();
    const parts = [], directory = [];
    let offset = 0, dirSize = 0;
    const header = (sig, size, fields) => {
      const v = new DataView(new ArrayBuffer(size));
      v.setUint32(0, sig, true);
      for (const [pos, bytes, value] of fields) bytes === 2 ? v.setUint16(pos, value, true) : v.setUint32(pos, value, true);
      return new Uint8Array(v.buffer);
    };
    const DATE = 0x21; // 1980-01-01, so that equal input gives equal files
    for (const [name, text] of files) {
      const n = enc.encode(name), data = enc.encode(text), crc = crc32(data);
      const local = header(0x04034b50, 30, [[4, 2, 20], [6, 2, 0x800], [12, 2, DATE], [14, 4, crc], [18, 4, data.length], [22, 4, data.length], [26, 2, n.length]]);
      const central = header(0x02014b50, 46, [[4, 2, 20], [6, 2, 20], [8, 2, 0x800], [14, 2, DATE], [16, 4, crc], [20, 4, data.length], [24, 4, data.length], [28, 2, n.length], [42, 4, offset]]);
      parts.push(local, n, data);
      directory.push(central, n);
      offset += local.length + n.length + data.length;
      dirSize += central.length + n.length;
    }
    const end = header(0x06054b50, 22, [[8, 2, files.length], [10, 2, files.length], [12, 4, dirSize], [16, 4, offset]]);
    return concat([...parts, ...directory, end]);
  }

  function concat(chunks) {
    const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  }

  /** Column widths in characters */
  function widths(table) {
    return table.columns.map((c, i) => Math.max(c.label.length, 5,
      ...table.days.flatMap((d) => d.rows.map((r) => cellText(r[i], c).length))));
  }

  // ---- xlsx --------------------------------------------------------------------------

  function toXLSX(table) {
    const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const letter = (i) => (i > 25 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
    // Styles (s=) refer to cellXfs below: 1 title, 2 day, 3 header, 4 text, 5 time, 6 number; +3 = shaded activity
    const rows = [];
    const addRow = (cells) => {
      const n = rows.length + 1;
      rows.push(`<row r="${n}">` + cells.map((c, i) => {
        if (!c) return '';
        const ref = `r="${letter(i)}${n}" s="${c.s}"`;
        if (c.v === null) return `<c ${ref}/>`;
        return c.n ? `<c ${ref}><v>${c.v}</v></c>` : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
      }).join('') + '</row>');
    };
    addRow([{ v: table.title, s: 1 }]);
    for (const day of table.days) {
      addRow([]);
      addRow([{ v: day.title, s: 2 }]);
      addRow(table.columns.map((c) => ({ v: c.label, s: 3 })));
      for (const r of day.rows) {
        const shade = isActivity(table, r) ? 3 : 0;
        addRow(r.map((v, i) => {
          const type = table.columns[i].type;
          if (type === 'time') return v === null ? { v: '?', s: 4 + shade } : { v: v / 1440, n: true, s: 5 + shade };
          return type === 'num' ? { v, n: true, s: 6 + shade } : { v, s: 4 + shade };
        }));
      }
    }
    const xf = (font, fill, border, fmt, align) => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${align ? ` applyAlignment="1"><alignment horizontal="${align}"/></xf>` : '/>'}`;
    const solid = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
    const side = (s) => `<${s} style="thin"><color rgb="FFC9CCD1"/></${s}>`;
    const NS = 'http://schemas.openxmlformats.org/';
    return zip([
      ['[Content_Types].xml', HEAD + `<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
      ['_rels/.rels', HEAD + `<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', HEAD + `<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${NS}officeDocument/2006/relationships"><sheets><sheet name="Schedule" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', HEAD + `<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', HEAD + `<styleSheet xmlns="${NS}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="hh:mm"/></numFmts>`
        + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font><font><b/><sz val="13"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
        + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid('FFE8ECF2')}${solid('FFF4F5F7')}</fills>`
        + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map(side).join('')}<diagonal/></border></borders>`
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10">'
        + xf(0, 0, 0, 0) + xf(1, 0, 0, 0) + xf(2, 0, 0, 0) + xf(3, 2, 1, 0)
        + xf(0, 0, 1, 0) + xf(0, 0, 1, 164, 'left') + xf(0, 0, 1, 0, 'right')
        + xf(0, 3, 1, 0) + xf(0, 3, 1, 164, 'left') + xf(0, 3, 1, 0, 'right')
        + '</cellXfs></styleSheet>'],
      ['xl/worksheets/sheet1.xml', HEAD + `<worksheet xmlns="${NS}spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>${widths(table).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w + 3}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`],
    ]);
  }

  // ---- ods ----------------------------------------------------------------------------

  function toODS(table) {
    const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
    const u = 'urn:oasis:names:tc:opendocument:xmlns:';
    const NS = `xmlns:office="${u}office:1.0" xmlns:style="${u}style:1.0" xmlns:text="${u}text:1.0" xmlns:table="${u}table:1.0" xmlns:fo="${u}xsl-fo-compatible:1.0" xmlns:number="${u}datastyle:1.0" office:version="1.3"`;
    const textCell = (v, style) => `<table:table-cell table:style-name="${style}" office:value-type="string"><text:p>${xml(v)}</text:p></table:table-cell>`;
    const row = (cells) => `<table:table-row>${cells || '<table:table-cell/>'}</table:table-row>`;
    const pad = (n) => String(n).padStart(2, '0');

    const rows = [row(textCell(table.title, 'title'))];
    for (const day of table.days) {
      rows.push(row(''), row(textCell(day.title, 'day')), row(table.columns.map((c) => textCell(c.label, 'head')).join('')));
      for (const r of day.rows) {
        const shade = isActivity(table, r) ? 'A' : '';
        rows.push(row(r.map((v, i) => {
          const type = table.columns[i].type;
          if (v === null) return type === 'time' ? textCell('?', 'cell' + shade) : `<table:table-cell table:style-name="cell${shade}"/>`;
          if (type === 'time') return `<table:table-cell table:style-name="time${shade}" office:value-type="time" office:time-value="PT${pad(Math.floor(v / 60))}H${pad(v % 60)}M00S"><text:p>${E.formatClock(v)}</text:p></table:table-cell>`;
          if (type === 'num') return `<table:table-cell table:style-name="num${shade}" office:value-type="float" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`;
          return textCell(v, 'cell' + shade);
        }).join('')));
      }
    }
    const cellStyle = (name, { font = '', cell = '', align = '', data = '' }) => `<style:style style:name="${name}" style:family="table-cell"${data ? ` style:data-style-name="${data}"` : ''}><style:table-cell-properties ${cell}/>${align ? `<style:paragraph-properties fo:text-align="${align}"/>` : ''}<style:text-properties ${font}/></style:style>`;
    const border = 'fo:border="0.5pt solid #c9ccd1"';
    const bodyStyles = ['', 'A'].map((s) => {
      const cell = border + (s ? ' fo:background-color="#f4f5f7"' : '');
      return cellStyle('cell' + s, { cell }) + cellStyle('time' + s, { cell, align: 'start', data: 'hhmm' }) + cellStyle('num' + s, { cell, align: 'end' });
    }).join('');
    const w = widths(table);
    return zip([
      ['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], // has to be the first entry
      ['META-INF/manifest.xml', HEAD + `<manifest:manifest xmlns:manifest="${u}manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>`],
      ['styles.xml', HEAD + `<office:document-styles ${NS}><office:automatic-styles><style:page-layout style:name="pl"><style:page-layout-properties fo:page-width="29.7cm" fo:page-height="21cm" style:print-orientation="landscape" fo:margin="1.2cm" style:scale-to-X="1" style:scale-to-Y="0"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pl"/></office:master-styles></office:document-styles>`],
      ['content.xml', HEAD + `<office:document-content ${NS}><office:automatic-styles>`
        + '<number:time-style style:name="hhmm"><number:hours number:style="long"/><number:text>:</number:text><number:minutes number:style="long"/></number:time-style>'
        + '<style:style style:name="tab" style:family="table" style:master-page-name="Default"><style:table-properties table:display="true"/></style:style>'
        + w.map((n, i) => `<style:style style:name="co${i}" style:family="table-column"><style:table-column-properties style:column-width="${(n * 0.2 + 0.5).toFixed(2)}cm"/></style:style>`).join('')
        + cellStyle('title', { font: 'fo:font-weight="bold" fo:font-size="16pt"' }) + cellStyle('day', { font: 'fo:font-weight="bold" fo:font-size="13pt"' })
        + cellStyle('head', { font: 'fo:font-weight="bold"', cell: border + ' fo:background-color="#e8ecf2"' }) + bodyStyles
        + `</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="Schedule" table:style-name="tab">${w.map((_, i) => `<table:table-column table:style-name="co${i}"/>`).join('')}${rows.join('')}</table:table></office:spreadsheet></office:body></office:document-content>`],
    ]);
  }

  // ---- pdf ------------------------------------------------------------------------------

  // Characters that the built-in PDF fonts can show beyond Latin-1 (Windows-1252, 0x80-0x9f).
  const CP1252 = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ';
  function pdfByte(ch) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c < 127 || c >= 160 && c < 256) return c;
    const i = ch === '\0' ? -1 : CP1252.indexOf(ch);
    return i < 0 ? -1 : 128 + i;
  }
  const canPDF = (table) => [table.title, ...table.days.flatMap((d) => [d.title, ...d.rows.flat()])]
    .every((v) => typeof v !== 'string' || [...v].every((ch) => pdfByte(ch) >= 0));

  // Widths of Helvetica for characters 32-126, in 1/1000 of the font size
  const HELVETICA = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  function textWidth(s, size, bold) {
    let w = 0;
    for (const ch of s) w += HELVETICA[ch.codePointAt(0) - 32] ?? 600;
    return w * size / 1000 * (bold ? 1.08 : 1);
  }
  function fit(s, size, bold, max) {
    if (textWidth(s, size, bold) <= max + 0.01) return s; // tolerance for rounding errors
    while (s && textWidth(s + '…', size, bold) > max) s = s.slice(0, -1);
    return s + '…';
  }

  function toPDF(table) {
    const W = 842, H = 595, M = 36, ROW = 16, PAD = 5; // A4 landscape, in points
    const cols = table.columns;

    // Pick the largest font size at which all columns fit next to each other.
    let size = 9.5, w;
    for (; ; size -= 0.5) {
      w = cols.map((c, i) => Math.max(textWidth(c.label, size, true),
        ...table.days.flatMap((d) => d.rows.map((r) => textWidth(cellText(r[i], c), size)))) + 2 * PAD);
      if (w.reduce((a, b) => a + b) <= W - 2 * M || size <= 6) break;
    }
    const nameCol = cols.findIndex((c) => c.key === 'name');
    w[nameCol] = Math.max(60, w[nameCol] + W - 2 * M - w.reduce((a, b) => a + b)); // takes the slack, or is cut short

    const pages = [];
    let ops, y;
    const newPage = () => { ops = []; pages.push(ops); y = H - M; };
    const str = (s) => '(' + [...s].map((ch) => {
      const b = pdfByte(ch);
      if (b < 0) return '?';
      return b > 126 ? '\\' + b.toString(8) : /[()\\]/.test(ch) ? '\\' + ch : ch;
    }).join('') + ')';
    const text = (x, ty, s, sz, bold) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${sz} Tf ${x.toFixed(2)} ${ty.toFixed(2)} Td ${str(s)} Tj ET`);
    const drawRow = (cells, { bold, fill }) => {
      y -= ROW;
      if (fill) ops.push(`${fill} rg ${M} ${y.toFixed(2)} ${W - 2 * M} ${ROW} re f 0 g`);
      let x = M;
      cells.forEach((s, i) => {
        const t = fit(s, size, bold, w[i] - 2 * PAD);
        const right = cols[i].type === 'num';
        text(right ? x + w[i] - PAD - textWidth(t, size, bold) : x + PAD, y + 4.8, t, size, bold);
        x += w[i];
      });
      ops.push(`0.79 0.8 0.82 RG 0.5 w ${M} ${y.toFixed(2)} m ${W - M} ${y.toFixed(2)} l S`);
    };
    const dayHead = (title) => {
      y -= 22;
      text(M, y + 6, title, 12, true);
      drawRow(cols.map((c) => c.label), { bold: true, fill: '0.91 0.925 0.95' });
    };

    newPage();
    y -= 18;
    text(M, y, fit(table.title, 18, true, W - 2 * M), 18, true);
    y -= 6;
    for (const day of table.days) {
      const height = 22 + ROW * (1 + day.rows.length);
      // Keep a day on one page if it fits on one; otherwise start it as long as a few rows fit.
      if (y - height < M && (height <= H - 2 * M || y - 22 - ROW * 4 < M)) newPage();
      dayHead(day.title);
      for (const r of day.rows) {
        if (y - ROW < M) { newPage(); dayHead(day.title + ' (continued)'); }
        drawRow(r.map((v, i) => cellText(v, cols[i])), { fill: isActivity(table, r) ? '0.957 0.96 0.97' : '' });
      }
      y -= 8;
    }
    if (pages.length > 1) pages.forEach((p, i) => { ops = p; text(W - M - 50, 20, `Page ${i + 1} of ${pages.length}`, 8); });

    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}] >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      `<< /Title ${str(table.title)} >>`,
    ];
    pages.forEach((p, i) => {
      const stream = p.join('\n');
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${7 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    });
    // Everything written is plain ASCII, so string offsets are byte offsets.
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`
      + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(pdf);
  }

  const FORMATS = {
    xlsx: { label: 'Excel (.xlsx)', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', write: toXLSX },
    ods: { label: 'OpenDocument / LibreOffice (.ods)', mime: 'application/vnd.oasis.opendocument.spreadsheet', write: toODS },
    pdf: { label: 'PDF (.pdf)', mime: 'application/pdf', write: toPDF },
    csv: { label: 'CSV (.csv)', mime: 'text/csv;charset=utf-8', write: toCSV },
    html: { label: 'Web page (.html)', mime: 'text/html;charset=utf-8', write: toHTML },
    md: { label: 'Markdown (.md)', mime: 'text/markdown;charset=utf-8', write: toMarkdown },
  };

  root.Exporters = { FORMATS, buildTable, dayTitle, htmlBody, canPDF };
})(typeof globalThis !== 'undefined' ? globalThis : this);
