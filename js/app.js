/* Job Tracker — app logic. Data lives in localStorage; nothing leaves the browser. */
(function () {
  'use strict';

  const STORAGE_KEY = 'jobTracker:v1';
  const THEME_KEY = 'jobTracker:theme';
  const LIMITS = { name: 80, designation: 80, company: 120, description: 2000 };
  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // One card colour per month: [background, text].
  const MONTH_COLORS = [
    ['#A9D48E', '#17171C'], ['#A9ABEA', '#17171C'], ['#8C4A4E', '#FBFAF5'], ['#343434', '#FBFAF5'],
    ['#1E2D42', '#FBFAF5'], ['#23808F', '#FBFAF5'], ['#3E5673', '#FBFAF5'], ['#E4D550', '#17171C'],
    ['#CF4326', '#FBFAF5'], ['#6B4E8A', '#FBFAF5'], ['#DDBB8C', '#17171C'], ['#2F5D50', '#FBFAF5']
  ];

  const ICONS = {
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6.5 7l.8 12a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1l.8-12M10 11v5M14 11v5"/></svg>'
  };

  const $ = (id) => document.getElementById(id);
  const pdf = window.JobTrackerPDF;

  // ---- Dates --------------------------------------------------------------

  const pad = (n) => String(n).padStart(2, '0');
  const toKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayKey = () => toKey(new Date());

  function parseKey(key) {
    const p = key.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function isDateKey(key) {
    return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && toKey(parseKey(key)) === key;
  }

  function addDays(key, n) {
    const d = parseKey(key);
    d.setDate(d.getDate() + n);
    return toKey(d);
  }

  function longDate(key) {
    const d = parseKey(key);
    return WEEKDAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  // ---- State --------------------------------------------------------------

  function uid() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  function cleanText(value, max) {
    const text = typeof value === 'string' ? value : value == null ? '' : String(value);
    return text.replace(/\r\n?/g, '\n').trim().slice(0, max);
  }

  const emptyState = () => ({ profile: { name: '', designation: '' }, entries: {} });

  // Accepts anything (saved state or an imported file) and returns clean data, or null.
  function normalizeData(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = emptyState();

    if (raw.profile && typeof raw.profile === 'object') {
      out.profile.name = cleanText(raw.profile.name, LIMITS.name).replace(/\n/g, ' ');
      out.profile.designation = cleanText(raw.profile.designation, LIMITS.designation).replace(/\n/g, ' ');
    }

    const source = raw.entries;
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      Object.keys(source).sort().forEach((key) => {
        if (!isDateKey(key) || !Array.isArray(source[key])) return;
        const seen = new Set();
        const list = [];
        source[key].forEach((item) => {
          if (!item || typeof item !== 'object') return;
          const company = cleanText(item.company, LIMITS.company).replace(/\n/g, ' ');
          const description = cleanText(item.description, LIMITS.description);
          if (!company && !description) return;
          let id = typeof item.id === 'string' && item.id ? item.id.slice(0, 64) : uid();
          if (seen.has(id)) id = uid();
          seen.add(id);
          const createdAt = Number.isFinite(item.createdAt) ? item.createdAt : Date.now();
          const updatedAt = Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt;
          list.push({ id: id, company: company || 'Untitled', description: description, createdAt: createdAt, updatedAt: updatedAt });
        });
        if (list.length) out.entries[key] = list;
      });
    }
    return out;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return (raw && normalizeData(JSON.parse(raw))) || emptyState();
    } catch (err) {
      return emptyState();
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      toast('Could not save — browser storage is full or blocked.', true);
      return false;
    }
  }

  function countEntries(entries) {
    let total = 0;
    let days = 0;
    Object.keys(entries).forEach((key) => {
      if (entries[key].length) {
        days++;
        total += entries[key].length;
      }
    });
    return { total: total, days: days };
  }

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  let state = loadState();
  const now = new Date();
  const ui = {
    selected: toKey(now),
    viewYear: now.getFullYear(),
    viewMonth: now.getMonth(),
    editingId: null,
    confirmDeleteId: null,
    newId: null,
    editingProfile: false,
    exportMode: 'day'
  };
  let pendingImport = null;

  // ---- DOM helpers --------------------------------------------------------

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.keys(props || {}).forEach((key) => {
      if (key === 'class') node.className = props[key];
      else if (key === 'text') node.textContent = props[key];
      else if (key === 'html') node.innerHTML = props[key];
      else node.setAttribute(key, props[key]);
    });
    (children || []).forEach((child) => child && node.appendChild(child));
    return node;
  }

  function chip(label, attrs, icon) {
    const button = el('button', Object.assign({ class: 'chip', type: 'button' }, attrs));
    if (icon) button.innerHTML = icon;
    button.appendChild(el('span', { text: label }));
    return button;
  }

  function toast(message, isError) {
    const region = $('toasts');
    region.replaceChildren();
    const node = el('div', { class: 'toast' + (isError ? ' is-error' : ''), text: message });
    region.appendChild(node);
    setTimeout(() => {
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 300);
    }, isError ? 5000 : 2600);
  }

  function showError(node, message) {
    node.textContent = message || '';
    node.hidden = !message;
  }

  // ---- Theme --------------------------------------------------------------

  function setTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    $('themeToggle').setAttribute('aria-checked', String(theme === 'dark'));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#111110' : '#ECEAE1');
    if (persist) {
      try { localStorage.setItem(THEME_KEY, theme); } catch (err) { /* theme still applies for this visit */ }
    }
  }

  // ---- Profile ------------------------------------------------------------

  function greeting() {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
  }

  function initials(name) {
    const words = name.split(/\s+/).filter(Boolean);
    if (!words.length) return '';
    const first = Array.from(words[0])[0];
    const last = words.length > 1 ? Array.from(words[words.length - 1])[0] : '';
    return (first + last).toUpperCase();
  }

  function renderProfile() {
    const hasProfile = Boolean(state.profile.name);
    const editing = ui.editingProfile || !hasProfile;
    $('profileView').hidden = editing;
    $('profileForm').hidden = !editing;
    if (editing) {
      $('profileFormTitle').textContent = hasProfile ? 'Edit profile' : 'Set up your profile';
      $('cancelProfile').hidden = !hasProfile;
    } else {
      $('greetingText').textContent = greeting();
      $('profileName').textContent = state.profile.name;
      $('profileDesignation').textContent = state.profile.designation;
      $('profileDesignation').hidden = !state.profile.designation;
      $('avatar').textContent = initials(state.profile.name);
    }
  }

  function openProfileEditor() {
    ui.editingProfile = true;
    $('nameInput').value = state.profile.name;
    $('designationInput').value = state.profile.designation;
    showError($('profileError'), '');
    renderProfile();
    $('nameInput').focus();
  }

  // ---- Calendar -----------------------------------------------------------

  function renderCalendar() {
    const year = ui.viewYear;
    const month = ui.viewMonth;
    const calendar = $('calendar');
    calendar.style.setProperty('--cal-bg', MONTH_COLORS[month][0]);
    calendar.style.setProperty('--cal-fg', MONTH_COLORS[month][1]);

    const short = (m) => MONTHS[(m + 12) % 12].slice(0, 3).toUpperCase();
    $('calYear').textContent = year;
    $('calMonth').textContent = short(month);
    $('calMonth').setAttribute('aria-label', MONTHS[month] + ' ' + year);
    $('calPrevLabel').textContent = short(month - 1);
    $('calNextLabel').textContent = short(month + 1);

    const offset = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = todayKey();
    const prefix = year + '-' + pad(month + 1) + '-';
    const tabStop = ui.selected.startsWith(prefix) ? ui.selected : today.startsWith(prefix) ? today : prefix + '01';

    const cells = [];
    const cellCount = Math.ceil((offset + daysInMonth) / 7) * 7;
    for (let i = 0; i < cellCount; i++) {
      const dayNumber = i - offset + 1;
      if (dayNumber < 1 || dayNumber > daysInMonth) {
        cells.push(el('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
        continue;
      }
      const key = prefix + pad(dayNumber);
      const count = (state.entries[key] || []).length;
      const selected = key === ui.selected;
      const button = el('button', {
        type: 'button',
        class: 'cal-day' + (key === today ? ' is-today' : '') + (selected ? ' is-selected' : '') + (count ? ' has-entries' : ''),
        'data-key': key,
        'aria-label': longDate(key) + (count ? ', ' + plural(count, 'entry', 'entries') : ''),
        'aria-pressed': String(selected),
        tabindex: key === tabStop ? '0' : '-1',
        text: String(dayNumber)
      });
      if (key === today) button.setAttribute('aria-current', 'date');
      cells.push(button);
    }
    $('calGrid').replaceChildren.apply($('calGrid'), cells);
  }

  function shiftMonth(delta) {
    const d = new Date(ui.viewYear, ui.viewMonth + delta, 1);
    ui.viewYear = d.getFullYear();
    ui.viewMonth = d.getMonth();
    renderCalendar();
  }

  function selectDate(key, options) {
    const d = parseKey(key);
    ui.selected = key;
    ui.viewYear = d.getFullYear();
    ui.viewMonth = d.getMonth();
    ui.editingId = null;
    ui.confirmDeleteId = null;
    ui.newId = null;
    showError($('addError'), '');
    renderCalendar();
    renderDay();
    renderExport();
    if (options && options.focus) {
      const button = $('calGrid').querySelector('[data-key="' + key + '"]');
      if (button) button.focus();
    }
    if (options && options.reveal) revealDay();
  }

  // On a phone the day panel sits below the calendar — bring it into view after a tap.
  function revealDay() {
    const form = $('addForm').getBoundingClientRect();
    if (form.top < window.innerHeight - 120) return;
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const top = $('day').getBoundingClientRect().top + window.scrollY - document.querySelector('.topbar').offsetHeight - 12;
    window.scrollTo({ top: top, behavior: reduced ? 'auto' : 'smooth' });
  }

  // ---- Selected day -------------------------------------------------------

  function entryCard(entry, index) {
    const head = el('div', { class: 'entry-head' }, [
      el('h3', { class: 'entry-company', text: entry.company }),
      el('span', { class: 'entry-index', text: pad(index + 1), 'aria-hidden': 'true' })
    ]);
    const description = entry.description ? el('p', { class: 'entry-desc', text: entry.description }) : null;

    let actions;
    if (ui.confirmDeleteId === entry.id) {
      actions = el('div', { class: 'entry-actions' }, [
        el('span', { class: 'entry-confirm', text: 'Delete this entry?' }),
        chip('Cancel', { 'data-action': 'cancel-delete' }),
        chip('Delete', { 'data-action': 'confirm-delete', class: 'chip chip-solid' })
      ]);
    } else {
      actions = el('div', { class: 'entry-actions' }, [
        chip('Edit', { 'data-action': 'edit', 'aria-label': 'Edit ' + entry.company }, ICONS.edit),
        chip('Delete', { 'data-action': 'delete', 'aria-label': 'Delete ' + entry.company }, ICONS.trash)
      ]);
    }

    return el('li', { class: 'entry' + (entry.id === ui.newId ? ' is-new' : ''), 'data-id': entry.id }, [head, description, actions]);
  }

  function entryEditor(entry) {
    const company = el('input', { type: 'text', name: 'company', maxlength: LIMITS.company, autocomplete: 'off' });
    company.value = entry.company;
    const description = el('textarea', { name: 'description', rows: '3', maxlength: LIMITS.description });
    description.value = entry.description;

    const form = el('form', { class: 'entry-edit', novalidate: '' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Company name' }), company]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Description' }), description]),
      el('p', { class: 'field-error', role: 'alert', hidden: '' }),
      el('div', { class: 'entry-actions' }, [
        chip('Cancel', { 'data-action': 'cancel-edit' }),
        chip('Save', { type: 'submit', class: 'chip chip-solid' })
      ])
    ]);
    return el('li', { class: 'entry', 'data-id': entry.id }, [form]);
  }

  function renderDay() {
    const d = parseKey(ui.selected);
    $('dayWeekday').textContent = (ui.selected === todayKey() ? 'Today · ' : '') + WEEKDAYS[d.getDay()];
    $('dayNum').textContent = d.getDate();
    $('dayMonth').replaceChildren(document.createTextNode(MONTHS[d.getMonth()] + ' '), el('small', { text: String(d.getFullYear()) }));

    const list = state.entries[ui.selected] || [];
    $('dayCount').textContent = list.length;
    $('dayCountLabel').textContent = list.length === 1 ? 'entry' : 'entries';
    $('emptyState').hidden = list.length > 0;

    const nodes = list.map((entry, i) => (entry.id === ui.editingId ? entryEditor(entry) : entryCard(entry, i)));
    $('entries').replaceChildren.apply($('entries'), nodes);
  }

  function focusEntry(id, selector) {
    const item = $('entries').querySelector('[data-id="' + CSS.escape(id) + '"]');
    const target = item && item.querySelector(selector);
    if (target) target.focus();
  }

  function entriesChanged() {
    save();
    renderCalendar();
    renderDay();
    renderExport();
    renderBackup();
  }

  function addEntry(event) {
    event.preventDefault();
    const company = cleanText($('companyInput').value, LIMITS.company);
    const description = cleanText($('descriptionInput').value, LIMITS.description);
    if (!company) {
      showError($('addError'), 'Enter a company name to save this entry.');
      $('companyInput').focus();
      return;
    }
    showError($('addError'), '');
    const stamp = Date.now();
    const entry = { id: uid(), company: company, description: description, createdAt: stamp, updatedAt: stamp };
    (state.entries[ui.selected] = state.entries[ui.selected] || []).push(entry);
    ui.newId = entry.id;
    ui.confirmDeleteId = null;
    entriesChanged();
    $('addForm').reset();
    $('companyInput').focus();
    toast('Entry saved');
  }

  function onEntriesClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.closest('.entry').getAttribute('data-id');
    const action = button.getAttribute('data-action');
    ui.newId = null;

    if (action === 'edit') {
      ui.editingId = id;
      ui.confirmDeleteId = null;
      renderDay();
      focusEntry(id, 'input');
    } else if (action === 'cancel-edit') {
      ui.editingId = null;
      renderDay();
      focusEntry(id, '[data-action="edit"]');
    } else if (action === 'delete') {
      ui.confirmDeleteId = id;
      ui.editingId = null;
      renderDay();
      focusEntry(id, '[data-action="cancel-delete"]');
    } else if (action === 'cancel-delete') {
      ui.confirmDeleteId = null;
      renderDay();
      focusEntry(id, '[data-action="delete"]');
    } else if (action === 'confirm-delete') {
      const list = (state.entries[ui.selected] || []).filter((entry) => entry.id !== id);
      if (list.length) state.entries[ui.selected] = list;
      else delete state.entries[ui.selected];
      ui.confirmDeleteId = null;
      entriesChanged();
      toast('Entry deleted');
    }
  }

  function onEntriesSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const id = form.closest('.entry').getAttribute('data-id');
    const entry = (state.entries[ui.selected] || []).find((item) => item.id === id);
    if (!entry) return;
    const company = cleanText(form.elements.company.value, LIMITS.company);
    if (!company) {
      showError(form.querySelector('.field-error'), 'Company name cannot be empty.');
      form.elements.company.focus();
      return;
    }
    entry.company = company;
    entry.description = cleanText(form.elements.description.value, LIMITS.description);
    entry.updatedAt = Date.now();
    ui.editingId = null;
    entriesChanged();
    focusEntry(id, '[data-action="edit"]');
    toast('Entry updated');
  }

  // ---- PDF export ---------------------------------------------------------

  function getRange() {
    const selected = parseKey(ui.selected);
    if (ui.exportMode === 'week') {
      const start = addDays(ui.selected, -selected.getDay());
      return { kind: 'week', from: start, to: addDays(start, 6) };
    }
    if (ui.exportMode === 'month') {
      return {
        kind: 'month',
        from: toKey(new Date(selected.getFullYear(), selected.getMonth(), 1)),
        to: toKey(new Date(selected.getFullYear(), selected.getMonth() + 1, 0))
      };
    }
    if (ui.exportMode === 'custom') {
      const a = $('customFrom').value;
      const b = $('customTo').value;
      if (!isDateKey(a) || !isDateKey(b)) return null;
      return { kind: 'custom', from: a < b ? a : b, to: a < b ? b : a };
    }
    return { kind: 'day', from: ui.selected, to: ui.selected };
  }

  function collectDays(from, to) {
    return Object.keys(state.entries)
      .filter((key) => key >= from && key <= to && state.entries[key].length)
      .sort()
      .map((key) => ({ date: key, entries: state.entries[key] }));
  }

  function renderExport() {
    const custom = ui.exportMode === 'custom';
    $('customRange').hidden = !custom;
    if (custom && !$('customFrom').value && !$('customTo').value) {
      const d = parseKey(ui.selected);
      $('customFrom').value = toKey(new Date(d.getFullYear(), d.getMonth(), 1));
      $('customTo').value = ui.selected;
    }

    const range = getRange();
    const button = $('downloadPdf');
    if (!range) {
      $('rangeLabel').textContent = 'Pick a start and an end date';
      $('rangeCount').textContent = '';
      button.disabled = true;
      return;
    }
    const days = collectDays(range.from, range.to);
    const total = days.reduce((n, day) => n + day.entries.length, 0);
    const prefix = range.kind === 'week' ? 'Week of ' : '';
    $('rangeLabel').textContent = prefix + pdf.periodLabel(range.kind, range.from, range.to);
    if (!total) $('rangeCount').textContent = 'No entries in this range yet';
    else if (range.from === range.to) $('rangeCount').textContent = plural(total, 'entry', 'entries');
    else $('rangeCount').textContent = plural(total, 'entry', 'entries') + ' on ' + plural(days.length, 'day', 'days');
    button.disabled = !total;
  }

  function downloadPdf() {
    const range = getRange();
    if (!range) return;
    if (!state.profile.name) {
      openProfileEditor();
      toast('Add your name first — it goes on the report.', true);
      return;
    }
    if (!window.jspdf || !pdf) {
      toast('The PDF library did not load. Reload the page and try again.', true);
      return;
    }
    const report = {
      kind: range.kind,
      from: range.from,
      to: range.to,
      profile: state.profile,
      days: collectDays(range.from, range.to),
      generatedAt: new Date()
    };
    try {
      const doc = pdf.buildReport({ jsPDF: window.jspdf.jsPDF, autoTable: window.autoTable }, report);
      doc.save(pdf.fileName(report));
      toast('PDF downloaded');
    } catch (err) {
      console.error(err);
      toast('Could not create the PDF.', true);
    }
  }

  // ---- JSON backup --------------------------------------------------------

  function renderBackup() {
    const count = countEntries(state.entries);
    $('backupStat').textContent = count.total
      ? plural(count.total, 'entry', 'entries') + ' on ' + plural(count.days, 'day', 'days') + ' saved in this browser.'
      : 'No entries saved in this browser yet.';
    $('exportJson').disabled = !count.total && !state.profile.name;
  }

  function exportJson() {
    const payload = {
      app: 'job-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile: state.profile,
      entries: {}
    };
    Object.keys(state.entries).sort().forEach((key) => { payload.entries[key] = state.entries[key]; });
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = el('a', { href: url, download: 'job-tracker-backup_' + todayKey() + '.json' });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Backup downloaded');
  }

  async function onImportFile() {
    const input = $('importFile');
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      toast('That file is too large to be a Job Tracker backup.', true);
      return;
    }

    let data = null;
    try {
      const raw = JSON.parse(await file.text());
      if (raw && typeof raw === 'object' && ('entries' in raw || 'profile' in raw)) data = normalizeData(raw);
    } catch (err) {
      data = null;
    }
    if (!data) {
      toast('That file is not a Job Tracker backup.', true);
      return;
    }

    const incoming = countEntries(data.entries);
    if (!incoming.total && !data.profile.name) {
      toast('That backup has no entries in it.', true);
      return;
    }

    const local = countEntries(state.entries);
    const dialog = $('importDialog');
    if (!local.total || typeof dialog.showModal !== 'function') {
      applyImport(data, 'merge');
      return;
    }

    pendingImport = data;
    $('importSummary').textContent =
      'This file has ' + plural(incoming.total, 'entry', 'entries') + ' on ' + plural(incoming.days, 'day', 'days') +
      (data.profile.name ? ' from ' + data.profile.name + '.' : '.');
    $('importNote').textContent =
      'Merge adds them to the ' + plural(local.total, 'entry', 'entries') + ' already here. Replace deletes what is in this browser first.';
    dialog.returnValue = '';
    dialog.showModal();
  }

  function applyImport(data, mode) {
    let added = 0;
    let updated = 0;
    let skipped = 0;

    if (mode === 'replace') {
      state.entries = data.entries;
      if (data.profile.name) state.profile = data.profile;
      added = countEntries(data.entries).total;
    } else {
      Object.keys(data.entries).forEach((key) => {
        const list = state.entries[key] || [];
        data.entries[key].forEach((incoming) => {
          const index = list.findIndex((entry) => entry.id === incoming.id);
          if (index === -1) {
            list.push(incoming);
            added++;
          } else if (incoming.updatedAt > list[index].updatedAt) {
            list[index] = incoming;
            updated++;
          } else {
            skipped++;
          }
        });
        list.sort((a, b) => a.createdAt - b.createdAt);
        state.entries[key] = list;
      });
      if (!state.profile.name && data.profile.name) state.profile = data.profile;
    }

    ui.editingId = null;
    ui.confirmDeleteId = null;
    ui.newId = null;
    ui.editingProfile = false;
    if (!save()) return;
    renderAll();

    const parts = [];
    if (mode === 'replace') parts.push('Replaced with ' + plural(added, 'entry', 'entries'));
    else parts.push('Imported ' + plural(added, 'new entry', 'new entries'));
    if (updated) parts.push(updated + ' updated');
    if (skipped) parts.push(skipped + ' already here');
    toast(parts.join(' · '));
  }

  // ---- Wiring -------------------------------------------------------------

  function renderAll() {
    renderProfile();
    renderCalendar();
    renderDay();
    renderExport();
    renderBackup();
  }

  $('themeToggle').addEventListener('click', () => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
  });

  $('editProfile').addEventListener('click', openProfileEditor);
  $('cancelProfile').addEventListener('click', () => {
    ui.editingProfile = false;
    renderProfile();
    $('editProfile').focus();
  });
  $('profileForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = cleanText($('nameInput').value, LIMITS.name);
    if (!name) {
      showError($('profileError'), 'Enter your name to continue.');
      $('nameInput').focus();
      return;
    }
    showError($('profileError'), '');
    state.profile = { name: name, designation: cleanText($('designationInput').value, LIMITS.designation) };
    ui.editingProfile = false;
    save();
    renderProfile();
    renderBackup();
    toast('Profile saved');
  });

  $('calPrev').addEventListener('click', () => shiftMonth(-1));
  $('calNext').addEventListener('click', () => shiftMonth(1));
  $('calPrevLabel').addEventListener('click', () => shiftMonth(-1));
  $('calNextLabel').addEventListener('click', () => shiftMonth(1));
  $('calToday').addEventListener('click', () => selectDate(todayKey()));
  $('calGrid').addEventListener('click', (event) => {
    const button = event.target.closest('.cal-day');
    if (button) selectDate(button.getAttribute('data-key'), { focus: true, reveal: true });
  });
  $('calGrid').addEventListener('keydown', (event) => {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const button = event.target.closest('.cal-day');
    if (!button || !(event.key in steps)) return;
    event.preventDefault();
    selectDate(addDays(button.getAttribute('data-key'), steps[event.key]), { focus: true });
  });

  $('addForm').addEventListener('submit', addEntry);
  $('entries').addEventListener('click', onEntriesClick);
  $('entries').addEventListener('submit', onEntriesSubmit);
  $('entries').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !ui.editingId) return;
    const id = ui.editingId;
    ui.editingId = null;
    renderDay();
    focusEntry(id, '[data-action="edit"]');
  });
  // Ctrl/Cmd + Enter saves from inside a description box.
  $('day').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.target.tagName === 'TEXTAREA') {
      event.preventDefault();
      event.target.form.requestSubmit();
    }
  });

  document.querySelectorAll('input[name="range"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      ui.exportMode = radio.value;
      renderExport();
    });
  });
  $('customFrom').addEventListener('input', renderExport);
  $('customTo').addEventListener('input', renderExport);
  $('downloadPdf').addEventListener('click', downloadPdf);

  $('exportJson').addEventListener('click', exportJson);
  $('importJson').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', onImportFile);
  $('importDialog').addEventListener('close', () => {
    const choice = $('importDialog').returnValue;
    const data = pendingImport;
    pendingImport = null;
    if (data && (choice === 'merge' || choice === 'replace')) applyImport(data, choice);
  });

  // Stay in step with other tabs, the system theme and the clock.
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      state = loadState();
      ui.editingId = null;
      ui.confirmDeleteId = null;
      renderAll();
    } else if (event.key === THEME_KEY && (event.newValue === 'light' || event.newValue === 'dark')) {
      setTheme(event.newValue, false);
    }
  });
  if (window.matchMedia) {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
      let stored = null;
      try { stored = localStorage.getItem(THEME_KEY); } catch (err) { /* ignore */ }
      if (stored !== 'light' && stored !== 'dark') setTheme(event.matches ? 'dark' : 'light', false);
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    renderCalendar();
    if (!ui.editingId) renderDay();
    if (!$('profileView').hidden) $('greetingText').textContent = greeting();
  });

  setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', false);
  renderAll();
})();
