/*
 * Job Tracker — PDF report builder.
 * Pure function of its inputs so it runs the same in the browser and in Node (for tests).
 */
(function (root) {
  'use strict';

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  var INK = [22, 22, 22];
  var CREAM = [236, 234, 225];
  var MUTED = [112, 110, 101];
  var LINE = [216, 213, 202];
  var WHITE = [255, 255, 255];
  var PALETTE = [[140, 74, 78], [207, 67, 38], [169, 171, 234], [169, 212, 142], [52, 52, 52]];

  var PAGE_W = 210;
  var PAGE_H = 297;
  var MARGIN = 14;

  var TITLES = { day: 'Daily Report', week: 'Weekly Report', month: 'Monthly Report', custom: 'Custom Report' };

  // Characters the built-in PDF fonts can draw (Windows-1252) beyond Latin-1.
  var CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

  function parseKey(key) {
    var p = key.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function longDate(key) {
    var d = parseKey(key);
    return WEEKDAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function shortDate(key, withYear) {
    var d = parseKey(key);
    return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + (withYear === false ? '' : ' ' + d.getFullYear());
  }

  function periodLabel(kind, from, to) {
    if (kind === 'day' || from === to) return longDate(from);
    var a = parseKey(from);
    var b = parseKey(to);
    if (kind === 'month') return MONTHS[a.getMonth()] + ' ' + a.getFullYear();
    return shortDate(from, a.getFullYear() !== b.getFullYear()) + ' – ' + shortDate(to);
  }

  function dayCount(from, to) {
    return Math.round((parseKey(to) - parseKey(from)) / 86400000) + 1;
  }

  function plural(n, word, pluralWord) {
    return n + ' ' + (n === 1 ? word : pluralWord || word + 's');
  }

  // The standard PDF fonts cannot draw characters outside Windows-1252.
  function safe(text) {
    var out = '';
    var s = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, '  ');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      var code = s.charCodeAt(i);
      if (ch === '\n' || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || CP1252_EXTRA.indexOf(ch) !== -1) {
        out += ch;
      } else if (code >= 0xd800 && code <= 0xdbff) {
        out += '?';
        i++; // skip the second half of a surrogate pair
      } else {
        out += '?';
      }
    }
    return out;
  }

  function fitLine(doc, text, maxWidth) {
    var line = String(text).replace(/\s*\n\s*/g, ' ');
    if (doc.getTextWidth(line) <= maxWidth) return line;
    while (line.length > 1 && doc.getTextWidth(line + '\u2026') > maxWidth) line = line.slice(0, -1);
    return line.replace(/\s+$/, '') + '\u2026';
  }

  function fileName(report) {
    if (report.kind === 'day' || report.from === report.to) return 'job-tracker_' + report.from + '.pdf';
    if (report.kind === 'month') return 'job-tracker_' + report.from.slice(0, 7) + '.pdf';
    return 'job-tracker_' + report.kind + '_' + report.from + '_to_' + report.to + '.pdf';
  }

  /**
   * lib:    { jsPDF, autoTable? }
   * report: { kind, from, to, profile: {name, designation}, generatedAt,
   *           days: [{date, entries: [{company, type, description}]}],
   *           fields?: {type, description} — set one to false to leave that column out,
   *           typeOrder?: [type, ...] — types always listed in the summary, in this order }
   */
  function buildReport(lib, report) {
    var doc = new lib.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    var table = function (opts) {
      if (typeof doc.autoTable === 'function') doc.autoTable(opts);
      else lib.autoTable(doc, opts);
    };

    var title = TITLES[report.kind] || 'Report';
    var period = periodLabel(report.kind, report.from, report.to);
    var name = safe(report.profile.name).trim() || 'Unnamed';
    var designation = safe(report.profile.designation).trim();
    var days = report.days.filter(function (d) { return d.entries.length > 0; });
    var total = days.reduce(function (n, d) { return n + d.entries.length; }, 0);
    var generated = report.generatedAt || new Date();
    var isSingleDay = report.from === report.to;

    // Optional columns. The company is always shown; anything not switched off is included.
    var chosen = report.fields || {};
    var show = { type: chosen.type !== false, description: chosen.description !== false };
    var right = PAGE_W - MARGIN;

    doc.setProperties({ title: 'Job Tracker – ' + title + ' – ' + period, subject: title, author: name, creator: 'Job Tracker' });

    // ---- Header band ------------------------------------------------------
    doc.setFillColor.apply(doc, INK);
    doc.rect(0, 0, PAGE_W, 42, 'F');
    var seg = PAGE_W / PALETTE.length;
    PALETTE.forEach(function (c, i) {
      doc.setFillColor.apply(doc, c);
      doc.rect(i * seg, 42, seg + 0.2, 2.4, 'F');
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor.apply(doc, CREAM);
    doc.text('JOB TRACKER', MARGIN, 16, { charSpace: 1.1 });
    doc.setFontSize(26);
    doc.setTextColor.apply(doc, WHITE);
    doc.text(title, MARGIN, 30.5);

    doc.setFontSize(7.5);
    doc.setTextColor(170, 168, 158);
    // Letter-spacing is not included in jsPDF's right-align maths, so place it by hand.
    var genLabel = 'GENERATED';
    doc.text(genLabel, right - doc.getTextWidth(genLabel) - 0.6 * (genLabel.length - 1), 16, { charSpace: 0.6 });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor.apply(doc, CREAM);
    var hh = String(generated.getHours()).padStart(2, '0');
    var mm = String(generated.getMinutes()).padStart(2, '0');
    doc.text(generated.getDate() + ' ' + MONTHS[generated.getMonth()].slice(0, 3) + ' ' + generated.getFullYear() + ', ' + hh + ':' + mm, right, 22, { align: 'right' });

    // ---- Info block -------------------------------------------------------
    var cols = [MARGIN, 92, 162];
    var label = function (text, x) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor.apply(doc, MUTED);
      doc.text(text, x, 56.5, { charSpace: 0.6 });
    };
    var value = function (text, x, maxWidth, size) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(size || 12);
      doc.setTextColor.apply(doc, INK);
      doc.text(fitLine(doc, text, maxWidth), x, 63.5);
    };
    var sub = function (text, x, maxWidth) {
      if (!text) return;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor.apply(doc, MUTED);
      doc.text(fitLine(doc, text, maxWidth), x, 69);
    };

    label('PREPARED BY', cols[0]);
    value(name, cols[0], cols[1] - cols[0] - 6, 13);
    sub(designation, cols[0], cols[1] - cols[0] - 6);

    label(isSingleDay ? 'DATE' : 'PERIOD', cols[1]);
    value(period, cols[1], cols[2] - cols[1] - 5, 11.5);
    sub(isSingleDay ? '' : days.length + ' of ' + plural(dayCount(report.from, report.to), 'day') + ' logged', cols[1], cols[2] - cols[1] - 5);

    label('ENTRIES', cols[2]);
    value(String(total), cols[2], right - cols[2], 13);

    doc.setDrawColor.apply(doc, LINE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, 75, right, 75);

    // ---- Entries by type ----------------------------------------------------
    // A row of small tiles counting the entries of each type in the period. It follows the
    // Type column: leave that out and the summary goes with it.
    var tableTop = 81;
    if (show.type && total) {
      var counts = {};
      days.forEach(function (d) {
        d.entries.forEach(function (entry) {
          var type = safe(entry.type).trim();
          if (type) counts[type] = (counts[type] || 0) + 1;
        });
      });
      var listed = (report.typeOrder || []).map(function (type) { return safe(type).trim(); }).filter(Boolean);
      var extra = Object.keys(counts).filter(function (type) { return listed.indexOf(type) === -1; })
        .sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); });
      var types = listed.concat(extra);

      if (types.length) {
        var PER_ROW = 6;
        var GAP = 3;
        var TILE_W = (PAGE_W - 2 * MARGIN - GAP * (PER_ROW - 1)) / PER_ROW;
        var TILE_H = 13;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor.apply(doc, MUTED);
        doc.text('ENTRIES BY TYPE', MARGIN, 82, { charSpace: 0.6 });
        types.forEach(function (type, i) {
          var x = MARGIN + (i % PER_ROW) * (TILE_W + GAP);
          var y = 85 + Math.floor(i / PER_ROW) * (TILE_H + GAP);
          doc.setFillColor.apply(doc, CREAM);
          doc.roundedRect(x, y, TILE_W, TILE_H, 1.6, 1.6, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.5);
          doc.setTextColor.apply(doc, MUTED);
          doc.text(fitLine(doc, type.toUpperCase(), TILE_W - 6), x + 3, y + 4.8);
          doc.setFontSize(12);
          doc.setTextColor.apply(doc, INK);
          doc.text(String(counts[type] || 0), x + 3, y + 10.4);
        });
        var rows = Math.ceil(types.length / PER_ROW);
        tableTop = 85 + rows * TILE_H + (rows - 1) * GAP + 6;
      }
    }

    // ---- Table ------------------------------------------------------------
    // One table per day so a date heading is never left alone at the foot of a page.
    // The column header bar and page chrome are drawn afterwards, once the page count is known.
    var COLUMNS = [{ key: 'index', title: '#', width: 10 }, { key: 'company', title: 'Company', width: 46 }];
    if (show.type) COLUMNS.push({ key: 'type', title: 'Type', width: 28 });
    if (show.description) COLUMNS.push({ key: 'description', title: 'Description', width: 0 });
    // The description takes whatever width is left; without it the company column does.
    var flexible = show.description ? COLUMNS[COLUMNS.length - 1] : COLUMNS[1];
    flexible.width = 0;
    flexible.width = PAGE_W - 2 * MARGIN - COLUMNS.reduce(function (sum, column) { return sum + column.width; }, 0);

    var PAD = { top: 3.2, right: 3, bottom: 3.2, left: 3 };
    var HEAD_H = 9.4;
    var FIRST_TOP = tableTop;
    var NEXT_TOP = 22;
    var BOTTOM = 20;
    var LINE_H = (10 * 1.15) / (72 / 25.4);
    var GROUP_H = (9.5 * 1.15) / (72 / 25.4) + PAD.top + PAD.bottom;

    // Height of an entry's row: the tallest of its wrapping text columns.
    var rowHeight = function (entry) {
      var lines = 1;
      doc.setFontSize(10);
      COLUMNS.forEach(function (column) {
        if (column.key !== 'company' && column.key !== 'description') return;
        doc.setFont('helvetica', column.key === 'company' ? 'bold' : 'normal');
        var text = safe(entry[column.key]).trim() || '-';
        lines = Math.max(lines, doc.splitTextToSize(text, column.width - PAD.left - PAD.right).length);
      });
      return lines * LINE_H + PAD.top + PAD.bottom;
    };

    var columnStyles = {};
    COLUMNS.forEach(function (column, i) {
      columnStyles[i] = { cellWidth: column.width };
      if (column.key === 'index') columnStyles[i].textColor = MUTED;
      if (column.key === 'company') columnStyles[i].fontStyle = 'bold';
    });

    var tableOptions = function (startY, body) {
      return {
        startY: startY,
        margin: { top: NEXT_TOP + HEAD_H, right: MARGIN, bottom: BOTTOM, left: MARGIN },
        body: body,
        theme: 'plain',
        showHead: 'never',
        rowPageBreak: 'avoid',
        styles: { font: 'helvetica', fontSize: 10, textColor: INK, cellPadding: PAD, overflow: 'linebreak', valign: 'top', lineColor: LINE },
        bodyStyles: { lineWidth: { bottom: 0.2 } },
        columnStyles: columnStyles,
        // The entry count sits at the right-hand end of each date heading.
        didDrawCell: function (data) {
          var note = data.cell.raw && data.cell.raw.groupNote;
          if (!note) return;
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.5);
          doc.setTextColor.apply(doc, MUTED);
          doc.text(note, data.cell.x + data.cell.width - PAD.right, data.cell.y + data.cell.height / 2, { align: 'right', baseline: 'middle' });
        }
      };
    };

    var blank = function () { return { content: '\u2014', styles: { textColor: MUTED } }; };
    var cellFor = function (key, entry, index) {
      if (key === 'index') return String(index + 1).padStart(2, '0');
      if (key === 'company') return safe(entry.company).trim() || '\u2014';
      return safe(entry[key]).trim() || blank();
    };

    var y = FIRST_TOP + HEAD_H;
    if (!days.length) {
      table(tableOptions(y, [[{ content: 'No entries recorded for this period.', colSpan: COLUMNS.length, styles: { halign: 'center', textColor: MUTED, cellPadding: 8 } }]]));
    }
    days.forEach(function (day) {
      var body = [];
      if (!isSingleDay) {
        if (y + GROUP_H + rowHeight(day.entries[0]) + 1 > PAGE_H - BOTTOM) {
          doc.addPage();
          y = NEXT_TOP + HEAD_H;
        }
        body.push([{
          content: longDate(day.date),
          colSpan: COLUMNS.length,
          groupNote: plural(day.entries.length, 'entry', 'entries'),
          styles: { fillColor: CREAM, fontStyle: 'bold', fontSize: 9.5, textColor: INK }
        }]);
      }
      day.entries.forEach(function (entry, i) {
        body.push(COLUMNS.map(function (column) { return cellFor(column.key, entry, i); }));
      });
      table(tableOptions(y, body));
      y = doc.lastAutoTable.finalY;
    });

    // ---- Page chrome: column header, continuation header, footer ----------
    var pages = doc.getNumberOfPages();
    var signature = 'Job Tracker  \u00B7  ' + name + (designation ? ', ' + designation : '');
    for (var p = 1; p <= pages; p++) {
      doc.setPage(p);

      if (p > 1) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor.apply(doc, INK);
        doc.text(title, MARGIN, 13);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor.apply(doc, MUTED);
        doc.text(period, right, 13, { align: 'right' });
        doc.setDrawColor.apply(doc, LINE);
        doc.setLineWidth(0.3);
        doc.line(MARGIN, 16.5, right, 16.5);
      }

      var headY = p === 1 ? FIRST_TOP : NEXT_TOP;
      doc.setFillColor.apply(doc, INK);
      doc.rect(MARGIN, headY, PAGE_W - 2 * MARGIN, HEAD_H, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor.apply(doc, WHITE);
      var baseline = headY + HEAD_H / 2 + 1.05;
      var x = MARGIN;
      COLUMNS.forEach(function (column) {
        doc.text(column.title, x + PAD.left, baseline);
        x += column.width;
      });

      doc.setDrawColor.apply(doc, LINE);
      doc.setLineWidth(0.3);
      doc.line(MARGIN, PAGE_H - 13, right, PAGE_H - 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor.apply(doc, MUTED);
      doc.text(fitLine(doc, signature, 140), MARGIN, PAGE_H - 8);
      doc.text('Page ' + p + ' of ' + pages, right, PAGE_H - 8, { align: 'right' });
    }

    return doc;
  }

  var api = { buildReport: buildReport, fileName: fileName, periodLabel: periodLabel, longDate: longDate, shortDate: shortDate, safe: safe };
  root.JobTrackerPDF = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
