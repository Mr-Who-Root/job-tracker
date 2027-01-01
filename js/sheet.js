/*
 * Job Tracker — reads a spreadsheet (CSV or Excel .xlsx) and picks the entries out of it.
 * Everything happens in the browser; the file is never sent anywhere.
 *
 * A sheet is expected to have a heading row with a Date column, and a Format and/or Title column:
 * Date gives the day, Format becomes the entry's type and Title its description. A Day column
 * (Monday, Tue, …) is optional: when there is one, it is used to check the dates.
 */
(function (root) {
  'use strict';

  var MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  // Headings are matched without regard to case; the first match in each list wins.
  var HEADINGS = {
    date: ['date'],
    type: ['format', 'formate', 'type'],
    title: ['title', 'description', 'details'],
    day: ['day', 'weekday', 'day of week', 'day of the week']
  };
  var HEADING_SEARCH_ROWS = 20;
  var MIN_YEAR = 1900;
  var MAX_YEAR = 2199;
  var DAY_MS = 86400000;

  // An error whose message is written for the person using the app.
  function problem(message) {
    var err = new Error(message);
    err.friendly = true;
    return err;
  }

  var pad = function (n) { return String(n).padStart(2, '0'); };

  function dateKey(year, month, day) {
    if (year < MIN_YEAR || year > MAX_YEAR) return null;
    var d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    return year + '-' + pad(month) + '-' + pad(day);
  }

  // ---- CSV ----------------------------------------------------------------

  // The separator is whichever of comma, semicolon or tab the first line uses most.
  function guessSeparator(text) {
    var line = text.slice(0, text.search(/\r|\n|$/));
    var best = ',';
    var bestCount = 0;
    [',', ';', '\t'].forEach(function (mark) {
      var count = line.split(mark).length - 1;
      if (count > bestCount) {
        best = mark;
        bestCount = count;
      }
    });
    return best;
  }

  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var separator = guessSeparator(text);
    var rows = [];
    var row = [];
    var cell = '';
    var quoted = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          quoted = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"' && cell === '') {
        quoted = true;
      } else if (ch === separator) {
        row.push(cell);
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell !== '' || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  }

  // ---- Excel (.xlsx) ------------------------------------------------------
  // An .xlsx file is a zip of XML files. The browser can unpack and read both by itself.

  async function inflate(bytes) {
    if (typeof DecompressionStream !== 'function') {
      throw problem('This browser cannot open Excel files. Save the sheet as CSV and upload that.');
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // Returns a function that gives the text of a file inside the zip, or null if it is not there.
  function openZip(buffer) {
    var view = new DataView(buffer);
    var bytes = new Uint8Array(buffer);
    var end = -1;
    for (var i = buffer.byteLength - 22; i >= 0 && i >= buffer.byteLength - 66000; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        end = i;
        break;
      }
    }
    if (end < 0) throw problem('That file is not an Excel workbook.');

    var files = {};
    var count = view.getUint16(end + 10, true);
    var at = view.getUint32(end + 16, true);
    var decoder = new TextDecoder();
    for (var n = 0; n < count && at + 46 <= buffer.byteLength; n++) {
      if (view.getUint32(at, true) !== 0x02014b50) break;
      var nameLength = view.getUint16(at + 28, true);
      files[decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))] = {
        method: view.getUint16(at + 10, true),
        size: view.getUint32(at + 20, true),
        offset: view.getUint32(at + 42, true)
      };
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }

    var read = async function (name) {
      var file = files[name];
      if (!file) return null;
      var start = file.offset + 30 + view.getUint16(file.offset + 26, true) + view.getUint16(file.offset + 28, true);
      var data = bytes.subarray(start, start + file.size);
      if (file.method === 8) data = await inflate(data);
      else if (file.method !== 0) throw problem('That Excel file is packed in a way this app cannot read.');
      return decoder.decode(data);
    };
    read.names = Object.keys(files);
    return read;
  }

  var parseXml = function (text) { return new DOMParser().parseFromString(text, 'application/xml'); };
  var tags = function (node, name) { return Array.prototype.slice.call(node.getElementsByTagName(name)); };

  // The text of a string item, leaving out phonetic hints (rPh) that Excel stores beside it.
  function richText(node) {
    return tags(node, 't').filter(function (t) {
      return !t.parentNode || t.parentNode.localName !== 'rPh';
    }).map(function (t) { return t.textContent; }).join('');
  }

  // "C" is column 2, "AA" is column 26.
  function columnIndex(ref) {
    var index = 0;
    for (var i = 0; i < ref.length; i++) {
      var code = ref.charCodeAt(i) - 64;
      if (code < 1 || code > 26) break;
      index = index * 26 + code;
    }
    return index - 1;
  }

  // The workbook's sheets (tabs) in their order, leaving out hidden ones: [{ name, path }].
  // "active" is the one that was open when the file was saved, if the file says so.
  async function listSheets(read) {
    var fallback = read.names.filter(function (name) { return /^xl\/worksheets\/[^/]+\.xml$/.test(name); }).sort();
    var plain = { list: fallback.map(function (path, i) { return { name: 'Sheet ' + (i + 1), path: path }; }), active: 0 };
    var workbook = await read('xl/workbook.xml');
    var rels = await read('xl/_rels/workbook.xml.rels');
    if (!workbook || !rels) return plain;
    var book = parseXml(workbook);
    var targets = {};
    tags(parseXml(rels), 'Relationship').forEach(function (node) {
      var target = node.getAttribute('Target') || '';
      targets[node.getAttribute('Id')] = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    });
    var activeIndex = Number((tags(book, 'workbookView')[0] || { getAttribute: function () { return 0; } }).getAttribute('activeTab')) || 0;
    var list = [];
    var active = 0;
    tags(book, 'sheet').forEach(function (node, i) {
      var id = node.getAttribute('r:id') || node.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      var path = targets[id];
      if (!path || read.names.indexOf(path) === -1) return;
      if (/hidden/i.test(node.getAttribute('state') || '')) return;
      if (i === activeIndex) active = list.length;
      list.push({ name: node.getAttribute('name') || 'Sheet ' + (i + 1), path: path });
    });
    return list.length ? { list: list, active: active } : plain;
  }

  // Every sheet of a workbook as rows: [{ name, rows }], in the workbook's order, with "active"
  // the index of the sheet that was open when it was saved. Text comes back as strings and numbers
  // as numbers; a date is a number too (Excel counts days), tagged with the workbook's starting
  // year so it can be turned into a date later.
  async function parseWorkbook(buffer) {
    var read = openZip(buffer);
    var sheets = await listSheets(read);
    if (!sheets.list.length) throw problem('That file is not an Excel workbook.');

    var strings = [];
    var sharedXml = await read('xl/sharedStrings.xml');
    if (sharedXml) strings = tags(parseXml(sharedXml), 'si').map(richText);

    var workbookXml = await read('xl/workbook.xml');
    var from1904 = Boolean(workbookXml && /<(?:\w+:)?workbookPr[^>]*date1904="(?:1|true)"/.test(workbookXml));

    var result = [];
    for (var i = 0; i < sheets.list.length; i++) {
      var sheetXml = await read(sheets.list[i].path);
      if (sheetXml === null) continue;
      var rows = sheetRows(sheetXml, strings);
      rows.from1904 = from1904;
      result.push({ name: sheets.list[i].name, rows: rows });
    }
    if (!result.length) throw problem('That file is not an Excel workbook.');
    result.active = Math.min(sheets.active, result.length - 1);
    return result;
  }

  // The rows of the first sheet, or of the one opened last: kept for callers that want one sheet.
  async function parseXlsx(buffer) {
    var book = await parseWorkbook(buffer);
    return book[book.active].rows;
  }

  function sheetRows(sheetXml, strings) {
    var rows = [];
    tags(parseXml(sheetXml), 'row').forEach(function (rowNode) {
      var row = [];
      var next = 0;
      tags(rowNode, 'c').forEach(function (cellNode) {
        var ref = cellNode.getAttribute('r');
        var index = ref ? columnIndex(ref) : next;
        next = index + 1;
        var type = cellNode.getAttribute('t');
        var valueNode = tags(cellNode, 'v')[0];
        var raw = valueNode ? valueNode.textContent : '';
        var value;
        if (type === 's') value = strings[Number(raw)] || '';
        else if (type === 'inlineStr') value = richText(cellNode);
        else if (type === 'str' || type === 'd' || type === 'e') value = raw;
        else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
        else value = raw === '' ? '' : Number(raw);
        row[index] = value;
      });
      for (var i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      rows.push(row);
    });
    return rows;
  }

  // ---- From rows to entries -----------------------------------------------

  // An Excel day number as a date: day 1 is 1 January 1900 (or 2 January 1904 in old Mac files).
  function serialToKey(serial, from1904) {
    if (!(serial > 0) || serial > 120000) return null;
    var start = from1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    var d = new Date(start + Math.floor(serial) * DAY_MS); // the fraction is a time of day
    return dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  var fullYear = function (text) { return text.length <= 2 ? 2000 + Number(text) : Number(text); };

  // Reads a date written as text. "3/4/2026" can mean 3 April or 4 March, so those come back
  // unsettled as { a, b, year } and are decided for the whole file at once.
  function readDate(text) {
    var m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(text);
    if (m) return dateKey(Number(m[1]), Number(m[2]), Number(m[3]));
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(text);
    if (m) return { a: Number(m[1]), b: Number(m[2]), year: fullYear(m[3]) };
    m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,})\.?,?[\s-]+(\d{2}|\d{4})$/.exec(text);
    if (!m) {
      var us = /^([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(text);
      if (us) m = [us[0], us[2], us[1], us[3]];
    }
    if (m) {
      var month = MONTH_NAMES.indexOf(m[2].slice(0, 3).toLowerCase());
      return month < 0 ? null : dateKey(fullYear(m[3]), month + 1, Number(m[1]));
    }
    return null;
  }

  var textOf = function (value) { return value == null ? '' : String(value).replace(/\s+/g, ' ').trim(); };

  // "Saturday", "Sat" or "SAT." as 6; anything else as -1.
  function weekdayOf(text) {
    var word = text.toLowerCase().replace(/[^a-z]/g, '');
    if (word.length < 3) return -1;
    for (var i = 0; i < DAY_NAMES.length; i++) if (DAY_NAMES[i].indexOf(word) === 0) return i;
    return -1;
  }

  function weekdayOfKey(key) {
    return new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10))).getDay();
  }

  // The same day and month, "years" later (or earlier); null if there is no such day (29 February).
  function shiftYear(key, years) {
    return dateKey(Number(key.slice(0, 4)) + years, Number(key.slice(5, 7)), Number(key.slice(8, 10)));
  }

  // A date written as text that could be read two ways, settled: day first or month first.
  function settle(date, monthFirst) {
    if (typeof date !== 'object') return date;
    return monthFirst ? dateKey(date.year, date.a, date.b) : dateKey(date.year, date.b, date.a);
  }

  function findHeadings(rows) {
    for (var r = 0; r < rows.length && r < HEADING_SEARCH_ROWS; r++) {
      var names = rows[r].map(function (cell) { return textOf(cell).toLowerCase(); });
      var columns = { row: r };
      Object.keys(HEADINGS).forEach(function (field) {
        columns[field] = -1;
        HEADINGS[field].some(function (name) {
          columns[field] = names.indexOf(name);
          return columns[field] !== -1;
        });
      });
      if (columns.date !== -1 && (columns.type !== -1 || columns.title !== -1)) return columns;
    }
    return null;
  }

  // A sheet with no heading row: the columns are told apart by what is in them. The Date column
  // is the one whose cells read as dates, the Day column the one of weekday names; of the other
  // columns with text, the first is the format and the next the title (the order a content
  // calendar keeps them in). A single text column is a format when its values are short and
  // repeat, and a title otherwise. Returns columns like findHeadings, with "guessed" set, or null.
  function guessColumns(rows) {
    var sample = rows.filter(function (row) { return row.some(function (cell) { return textOf(cell); }); }).slice(0, 40);
    if (!sample.length) return null;
    var width = Math.max.apply(null, sample.map(function (row) { return row.length; }));
    var share = function (index, test) {
      return sample.filter(function (row) { return test(row[index]); }).length / sample.length;
    };
    var isDate = function (value) {
      if (typeof value === 'number') return value > 20000 && Boolean(serialToKey(value, rows.from1904));
      return Boolean(readDate(textOf(value)));
    };
    var isDay = function (value) { return weekdayOf(textOf(value)) >= 0; };
    var best = function (test, skip) {
      var found = -1;
      var top = 0.5; // at least half the rows
      for (var i = 0; i < width; i++) {
        if (skip.indexOf(i) !== -1) continue;
        var part = share(i, test);
        if (part >= top) {
          found = i;
          top = part + 1e-9;
        }
      }
      return found;
    };

    var date = best(isDate, []);
    if (date === -1) return null;
    var day = best(isDay, [date]);
    var text = [];
    for (var i = 0; i < width; i++) {
      if (i === date || i === day) continue;
      if (sample.some(function (row) { return textOf(row[i]) && typeof row[i] !== 'number'; })) text.push(i);
    }
    if (!text.length) return null;
    var type = text[0];
    var title = text.length > 1 ? text[1] : -1;
    if (text.length === 1) {
      var values = sample.map(function (row) { return textOf(row[type]); }).filter(Boolean);
      var distinct = new Set(values.map(function (v) { return v.toLowerCase(); })).size;
      var longest = Math.max.apply(null, values.map(function (v) { return v.length; }));
      if (longest > 24 || distinct > Math.max(3, values.length / 2)) {
        title = type;
        type = -1;
      }
    }
    return { row: -1, date: date, day: day, type: type, title: title, guessed: true };
  }

  // Turns the rows of a sheet into { items: [{ date, type, title }], blank, undated }.
  // "blank" counts dated rows with nothing to log; "undated" counts rows whose date could not be read.
  //
  // With a Day column, the dates are checked against it. When every date matches it a year later
  // (or earlier), as happens when a sheet is copied into a new year and only the days are
  // updated, the result also has
  //   yearHint: { shift, checked, matches, example: { date, written, actual } }
  // and each item a "shifted" date, so the person can choose. When some dates disagree with the
  // Day column for no such reason, "dayMismatch" counts them. The dates themselves are never
  // changed here.
  function extract(rows) {
    var columns = findHeadings(rows) || guessColumns(rows);
    if (!columns) {
      throw problem('This sheet needs a heading row with a Date column, and a Format or Title column.');
    }
    var cell = function (row, index) { return index === -1 ? '' : row[index]; };
    var found = [];
    var undated = 0;
    var blank = 0;
    var dayFirst = 0;
    var monthFirst = 0;

    rows.slice(columns.row + 1).forEach(function (row) {
      var rawDate = cell(row, columns.date);
      var type = textOf(cell(row, columns.type));
      var title = textOf(cell(row, columns.title));
      var weekday = weekdayOf(textOf(cell(row, columns.day)));
      var dateText = textOf(rawDate);
      if (!dateText && !type && !title) return; // an empty line
      var date = typeof rawDate === 'number' ? serialToKey(rawDate, rows.from1904) : readDate(dateText);
      if (!date) {
        undated++;
        return;
      }
      if (!type && !title) {
        blank++;
        return;
      }
      if (typeof date === 'object') {
        if (date.a > 12) dayFirst++;
        if (date.b > 12) monthFirst++;
      }
      found.push({ date: date, type: type, title: title, weekday: weekday });
    });

    // Day first (2/1/2026 is 2 January) unless the file itself shows the month comes first. When
    // no date settles it (none has a part over 12), the Day column can: the reading whose
    // weekdays match it best wins, allowing for a year that is off by one.
    var useMonthFirst = monthFirst > 0 && dayFirst === 0;
    if (!dayFirst && !monthFirst) {
      var votes = function (asMonthFirst) {
        var best = 0;
        [0, 1, -1].forEach(function (years) {
          var count = 0;
          found.forEach(function (item) {
            if (item.weekday < 0 || typeof item.date !== 'object') return;
            var key = settle(item.date, asMonthFirst);
            key = key && years ? shiftYear(key, years) : key;
            if (key && weekdayOfKey(key) === item.weekday) count++;
          });
          best = Math.max(best, count);
        });
        return best;
      };
      useMonthFirst = votes(true) > votes(false);
    }

    var items = [];
    found.forEach(function (item) {
      item.date = settle(item.date, useMonthFirst);
      if (item.date) items.push(item);
      else undated++;
    });

    var result = { items: items, blank: blank, undated: undated };
    // No heading row: say which column was taken for what, so the person can check it.
    if (columns.guessed) result.guessed = { date: columns.date, day: columns.day, type: columns.type, title: columns.title };
    var checked = items.filter(function (item) { return item.weekday >= 0; });
    var matching = function (years) {
      return checked.filter(function (item) {
        var key = years ? shiftYear(item.date, years) : item.date;
        return key && weekdayOfKey(key) === item.weekday;
      }).length;
    };
    var asWritten = matching(0);
    if (checked.length && asWritten < checked.length) {
      var shift = matching(1) >= matching(-1) ? 1 : -1;
      var shifted = matching(shift);
      if (shifted > asWritten && shifted >= checked.length * 0.8) {
        var example = checked.filter(function (item) {
          var key = shiftYear(item.date, shift);
          return weekdayOfKey(item.date) !== item.weekday && key && weekdayOfKey(key) === item.weekday;
        })[0];
        result.yearHint = {
          shift: shift,
          checked: checked.length,
          matches: shifted,
          example: { date: example.date, written: DAY_NAMES[example.weekday], actual: DAY_NAMES[weekdayOfKey(example.date)] }
        };
        items.forEach(function (item) { item.shifted = shiftYear(item.date, shift) || item.date; });
      } else {
        result.dayMismatch = checked.length - asWritten;
      }
    }
    items.forEach(function (item) { delete item.weekday; });
    return result;
  }

  // Reads a File the user picked and returns what extract() returns, plus:
  //   sheets: [{ name, count }] — every sheet of an Excel workbook and how many entries it has
  //           (a CSV file is one sheet),
  //   sheet:  the index of the sheet the entries come from.
  // An Excel workbook can hold many sheets (tabs). Unless options.sheet names one, the entries come
  // from the sheet that was open when the file was saved, or, if that one has none, from the first
  // sheet that has some.
  async function read(file, options) {
    var name = (file.name || '').toLowerCase();
    var wanted = options && typeof options.sheet === 'number' ? options.sheet : -1;
    var book;
    if (/\.xlsx$/.test(name)) {
      book = await parseWorkbook(await file.arrayBuffer());
    } else if (/\.xls$/.test(name)) {
      throw problem('Old Excel files (.xls) cannot be read. Save the sheet as .xlsx or CSV and upload that.');
    } else if (/\.(csv|tsv|txt)$/.test(name)) {
      book = [{ name: file.name, rows: parseCsv(await file.text()) }];
      book.active = 0;
    } else {
      throw problem('Choose a CSV or Excel (.xlsx) file.');
    }

    var results = book.map(function (sheet) {
      try {
        return extract(sheet.rows);
      } catch (err) {
        if (!err || !err.friendly) throw err;
        return err;
      }
    });
    var works = function (i) { return !(results[i] instanceof Error) && results[i].items.length > 0; };
    var pick = wanted;
    if (pick < 0 || pick >= book.length) {
      pick = book.active;
      if (!works(pick)) {
        for (var i = 0; i < book.length; i++) {
          if (works(i)) {
            pick = i;
            break;
          }
        }
      }
    }
    var chosen = results[pick];
    if (chosen instanceof Error) {
      if (book.length > 1) chosen.message = 'The sheet "' + book[pick].name + '" ' + chosen.message.replace(/^This sheet /, '');
      throw chosen;
    }
    chosen.sheet = pick;
    chosen.sheets = book.map(function (sheet, i) {
      return { name: sheet.name, count: results[i] instanceof Error ? 0 : results[i].items.length };
    });
    return chosen;
  }

  var api = { read: read, extract: extract, parseCsv: parseCsv, parseXlsx: parseXlsx, parseWorkbook: parseWorkbook };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JobTrackerSheet = api;
})(typeof window !== 'undefined' ? window : this);
