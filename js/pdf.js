/*
 * Job Tracker — report builder: the PDF, laid out on the letterhead, and the same data as CSV.
 * Pure functions of their inputs so they run the same in the browser and in Node (for tests).
 */
(function (root) {
  'use strict';

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // Colours taken from the letterhead: the navy and green of the logo, and a soft lavender tint.
  var NAVY = [39, 42, 116];
  var GREEN = [150, 200, 62];
  var TEXT = [44, 47, 54];
  var MUTED = [108, 111, 124];
  var LINE = [212, 214, 230];
  var TINT = [241, 242, 249];
  var WHITE = [255, 255, 255];

  // A4, in millimetres. The letterhead's bands run the full width of the page: the header at the
  // top, the footer at the bottom, and the watermark in the middle of the sheet.
  var PAGE_W = 210;
  var PAGE_H = 297;
  var MARGIN = 15;
  var HEADER_H = PAGE_W * 352 / 1860;
  var FOOTER_H = PAGE_W * 169 / 1860;
  var WATERMARK = 111.6;

  var TITLES = { day: 'Daily Report', week: 'Weekly Report', month: 'Monthly Report', custom: 'Custom Report' };
  var EVERYONE = 'All companies';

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

  // "Acme Foods" on 1 January is "Acme-Foods_2027-01-01.pdf": the company, then the date or dates.
  function fileName(report, extension) {
    var who = String(report.company || EVERYONE)
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().replace(/\s+/g, '-').replace(/^\.+/, '').slice(0, 60) || 'Report';
    var when = report.from + '_to_' + report.to;
    if (report.kind === 'day' || report.from === report.to) when = report.from;
    else if (report.kind === 'month') when = report.from.slice(0, 7);
    return who + '_' + when + '.' + (extension || 'pdf');
  }

  // The columns of the report, in order: the ones that are ticked, no more and no fewer. The
  // description stands where the company used to, and the company is named in the heading.
  function columnsFor(report) {
    var chosen = report.fields || {};
    var columns = [{ key: 'index', title: '#', width: 9 }];
    if (chosen.date !== false) columns.push({ key: 'date', title: 'Date', width: 26 });
    if (chosen.company !== false) columns.push({ key: 'company', title: 'Company', width: 32 });
    if (chosen.description !== false) columns.push({ key: 'description', title: 'Description', width: 0 });
    if (chosen.type !== false) columns.push({ key: 'type', title: 'Type', width: 24 });
    if (chosen.uploadDate !== false) columns.push({ key: 'uploadDate', title: 'Upload date', width: 26 });
    if (chosen.approved !== false) columns.push({ key: 'approved', title: 'Approved', width: 19 });
    return columns;
  }

  // Every entry of the report as one list, each with the date it belongs to.
  function rowsOf(report) {
    var rows = [];
    report.days.forEach(function (day) {
      day.entries.forEach(function (entry) { rows.push({ date: day.date, entry: entry }); });
    });
    return rows;
  }

  // How many entries there are of each type, as [[type, count], ...]: the standard types first,
  // in their usual order, then the others with the most used first. Types with none are left out.
  function typeCounts(report) {
    var counts = {};
    rowsOf(report).forEach(function (row) {
      var type = String(row.entry.type || '').trim();
      if (type) counts[type] = (counts[type] || 0) + 1;
    });
    var listed = (report.typeOrder || []).filter(function (type) { return counts[type]; });
    var extra = Object.keys(counts).filter(function (type) { return listed.indexOf(type) === -1; })
      .sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); });
    return listed.concat(extra).map(function (type) { return [type, counts[type]]; });
  }

  /**
   * The same report as a CSV file (text). Dates are written year first (2027-01-31), which every
   * spreadsheet reads the same way. The file can be uploaded back into the app.
   */
  function buildCsv(report) {
    var columns = columnsFor(report).filter(function (column) { return column.key !== 'index'; });
    var quote = function (value) {
      var text = String(value == null ? '' : value).replace(/\r\n?/g, '\n');
      return /[",\n]/.test(text) || /^\s|\s$/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    };
    var lines = [columns.map(function (column) { return column.title; })];
    rowsOf(report).forEach(function (row) {
      lines.push(columns.map(function (column) {
        if (column.key === 'date') return row.date;
        if (column.key === 'approved') return row.entry.approved ? 'Yes' : 'No';
        return row.entry[column.key];
      }));
    });
    // The mark at the start tells Excel the file is UTF-8, so accents and other scripts survive.
    return '\uFEFF' + lines.map(function (line) { return line.map(quote).join(','); }).join('\r\n') + '\r\n';
  }

  /**
   * lib:    { jsPDF, autoTable? }
   * report: { kind, from, to, profile: {name, designation}, generatedAt,
   *           company?: the one company the report is for; empty for all of them,
   *           days: [{date, entries: [{company, type, description, approved, uploadDate}]}],
   *           fields?: {date, description, type, company, uploadDate, approved} — false leaves that column out,
   *           typeOrder?: [type, ...] — the order the standard types are listed in,
   *           letterhead?: {header, footer, watermark} — JPEG images as data URLs }
   */
  function buildReport(lib, report) {
    var doc = new lib.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    var table = function (opts) {
      if (typeof doc.autoTable === 'function') doc.autoTable(opts);
      else lib.autoTable(doc, opts);
    };

    var title = TITLES[report.kind] || 'Report';
    var period = periodLabel(report.kind, report.from, report.to);
    var name = safe(report.profile.name).trim() || 'Unnamed';
    var designation = safe(report.profile.designation).trim();
    var company = safe(report.company).trim() || EVERYONE;
    var rows = rowsOf(report);
    var generated = report.generatedAt || new Date();
    var art = report.letterhead || {};
    var right = PAGE_W - MARGIN;
    var width = PAGE_W - 2 * MARGIN;
    // Without the letterhead's images the page keeps ordinary margins.
    var topEdge = art.header ? HEADER_H : 10;
    var bottomEdge = art.footer ? FOOTER_H : 6;

    doc.setProperties({ title: company + ' – ' + title + ' – ' + period, subject: title, author: name, creator: 'Job Tracker' });

    // ---- Letterhead -------------------------------------------------------
    // Painted first on every page so the text sits on top of the watermark.
    var paintLetterhead = function () {
      if (art.watermark) doc.addImage(art.watermark, 'JPEG', (PAGE_W - WATERMARK) / 2, (PAGE_H - WATERMARK) / 2, WATERMARK, WATERMARK, 'lh-watermark', 'FAST');
      if (art.header) doc.addImage(art.header, 'JPEG', 0, 0, PAGE_W, HEADER_H, 'lh-header', 'FAST');
      if (art.footer) doc.addImage(art.footer, 'JPEG', 0, PAGE_H - FOOTER_H, PAGE_W, FOOTER_H, 'lh-footer', 'FAST');
    };
    paintLetterhead();

    // ---- Heading: what kind of report, and for whom -------------------------
    var y = topEdge + 9;
    doc.setFillColor.apply(doc, GREEN);
    doc.rect(MARGIN, y - 3.2, 1.6, 12.4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor.apply(doc, MUTED);
    doc.text(fitLine(doc, (title + '  \u00B7  ' + period).toUpperCase(), width - 30), MARGIN + 5, y, { charSpace: 0.8 });
    doc.setFontSize(20);
    doc.setTextColor.apply(doc, NAVY);
    doc.text(fitLine(doc, company, width - 5), MARGIN + 5, y + 8.4);

    y += 11;

    // ---- Entries by type: "Post: 3", "Reel: 2", … ----------------------------
    var types = typeCounts(report);
    if (types.length) {
      y += 6.5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor.apply(doc, MUTED);
      doc.text('ENTRIES BY TYPE', MARGIN, y, { charSpace: 0.5 });
      y += 2.8;
      var CHIP_H = 6.6;
      var GAP = 2.4;
      var x = MARGIN;
      doc.setFontSize(9);
      types.forEach(function (pair) {
        var label = fitLine(doc, safe(pair[0]).trim(), 60) + ': ';
        doc.setFont('helvetica', 'normal');
        var labelWidth = doc.getTextWidth(label);
        doc.setFont('helvetica', 'bold');
        var chipWidth = labelWidth + doc.getTextWidth(String(pair[1])) + 6;
        if (x + chipWidth > right + 0.1) {
          x = MARGIN;
          y += CHIP_H + GAP;
        }
        doc.setFillColor.apply(doc, WHITE);
        doc.setDrawColor.apply(doc, LINE);
        doc.setLineWidth(0.3);
        doc.roundedRect(x, y, chipWidth, CHIP_H, CHIP_H / 2, CHIP_H / 2, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setTextColor.apply(doc, TEXT);
        doc.text(label, x + 3, y + CHIP_H / 2 + 1.15);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor.apply(doc, NAVY);
        doc.text(String(pair[1]), x + 3 + labelWidth, y + CHIP_H / 2 + 1.15);
        x += chipWidth + GAP;
      });
      y += CHIP_H;
    }

    // ---- The entries, as a table --------------------------------------------
    var COLUMNS = columnsFor(report);
    // The description takes whatever width the others leave; without it they share the page.
    var spare = width - COLUMNS.reduce(function (sum, column) { return sum + column.width; }, 0);
    var flexible = COLUMNS.filter(function (column) { return column.key === 'description'; });
    if (!flexible.length) flexible = COLUMNS.length > 1 ? COLUMNS.slice(1) : COLUMNS;
    flexible.forEach(function (column) { column.width += spare / flexible.length; });

    var columnStyles = {};
    COLUMNS.forEach(function (column, i) {
      columnStyles[i] = { cellWidth: column.width };
      if (column.key === 'index') columnStyles[i].textColor = MUTED;
    });

    var blank = function () { return { content: '\u2014', styles: { textColor: MUTED } }; };
    var cellFor = function (key, row, index) {
      var entry = row.entry;
      if (key === 'index') return String(index + 1).padStart(2, '0');
      if (key === 'date') return shortDate(row.date);
      if (key === 'uploadDate') return entry.uploadDate ? shortDate(entry.uploadDate) : blank();
      if (key === 'approved') {
        return entry.approved
          ? { content: 'Yes', styles: { textColor: [58, 125, 20], fontStyle: 'bold' } }
          : { content: 'No', styles: { textColor: MUTED } };
      }
      return safe(entry[key]).trim() || blank();
    };

    var body = rows.map(function (row, i) {
      return COLUMNS.map(function (column) { return cellFor(column.key, row, i); });
    });
    if (!body.length) {
      body.push([{ content: 'No entries recorded for this period.', colSpan: COLUMNS.length, styles: { halign: 'center', textColor: MUTED, cellPadding: 8 } }]);
    }

    table({
      startY: y + 6,
      margin: { top: topEdge + 6, right: MARGIN, bottom: bottomEdge + 11, left: MARGIN },
      head: [COLUMNS.map(function (column) { return column.title; })],
      body: body,
      theme: 'plain',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 9.5, textColor: TEXT, cellPadding: { top: 2.7, right: 2.6, bottom: 2.7, left: 2.6 }, overflow: 'linebreak', valign: 'top', lineColor: LINE },
      headStyles: { fillColor: NAVY, textColor: WHITE, fontStyle: 'bold', fontSize: 8.5, valign: 'middle' },
      bodyStyles: { lineWidth: { bottom: 0.2 } },
      columnStyles: columnStyles,
      willDrawPage: function (data) {
        if (data.pageNumber > 1) paintLetterhead();
      }
    });

    // ---- Foot of each page: who made it, when, and the page number -----------
    var pages = doc.getNumberOfPages();
    var hh = String(generated.getHours()).padStart(2, '0');
    var mm = String(generated.getMinutes()).padStart(2, '0');
    var signature = name + (designation ? ', ' + designation : '') + '  \u00B7  Generated ' +
      generated.getDate() + ' ' + MONTHS[generated.getMonth()].slice(0, 3) + ' ' + generated.getFullYear() + ', ' + hh + ':' + mm;
    for (var p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor.apply(doc, MUTED);
      doc.text(fitLine(doc, signature, 140), MARGIN, PAGE_H - bottomEdge - 4);
      doc.text('Page ' + p + ' of ' + pages, right, PAGE_H - bottomEdge - 4, { align: 'right' });
    }

    return doc;
  }

  var api = { buildReport: buildReport, buildCsv: buildCsv, fileName: fileName, columnsFor: columnsFor, periodLabel: periodLabel, longDate: longDate, shortDate: shortDate, safe: safe };
  root.JobTrackerPDF = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
