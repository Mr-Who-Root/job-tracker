/* Job Tracker — app logic. Data lives in localStorage; nothing leaves the browser. */
(function () {
  'use strict';

  const STORAGE_KEY = 'jobTracker:v1';
  const VIEW_KEY = 'jobTracker:view';
  const PDF_FIELDS_KEY = 'jobTracker:pdfFields';
  const PDF_FIELDS = ['description', 'contact', 'hours', 'status'];
  const LIMITS = { name: 80, designation: 80, company: 120, description: 2000, contact: 80 };
  const MAX_HOURS = 24;
  const MAX_HITS = 60;
  const TOP_COMPANIES = 6;
  const MAX_SUGGESTIONS = 8;
  const YEARS_PER_PAGE = 12;
  const MIN_YEAR = 1900;
  const MAX_YEAR = 2199;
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
    chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6.5 7l.8 12a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1l.8-12M10 11v5M14 11v5"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    circle: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/></svg>',
    user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.6-3.6 3.4-5.5 7-5.5s6.4 1.900 7 5.5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/></svg>'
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

  // '' or null -> null (not recorded); a number in range -> rounded; anything else -> undefined (invalid).
  function cleanHours(value) {
    if (value === '' || value == null) return null;
    const n = typeof value === 'number' ? value : Number(String(value).trim().replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > MAX_HOURS) return undefined;
    return n === 0 ? null : Math.round(n * 100) / 100;
  }

  const formatHours = (n) => String(Math.round(n * 100) / 100);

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
          list.push({
            id: id,
            company: company || 'Untitled',
            description: description,
            contact: cleanText(item.contact, LIMITS.contact).replace(/\n/g, ' '),
            hours: cleanHours(item.hours) || null,
            status: item.status === 'pending' ? 'pending' : 'done',
            createdAt: createdAt,
            updatedAt: updatedAt
          });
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

  function loadView() {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cards';
    } catch (err) {
      return 'cards';
    }
  }

  // Which optional columns go into the PDF. Everything is on until the user switches one off.
  function loadPdfFields() {
    const fields = {};
    PDF_FIELDS.forEach((key) => { fields[key] = true; });
    try {
      const saved = JSON.parse(localStorage.getItem(PDF_FIELDS_KEY));
      if (saved && typeof saved === 'object') PDF_FIELDS.forEach((key) => { if (saved[key] === false) fields[key] = false; });
    } catch (err) { /* keep the defaults */ }
    return fields;
  }

  let state = loadState();
  const now = new Date();
  const ui = {
    selected: toKey(now),
    viewYear: now.getFullYear(),
    viewMonth: now.getMonth(),
    editingId: null,
    confirmDeleteId: null,
    newId: null,
    highlightId: null,
    editingProfile: false,
    exportMode: 'day',
    measure: 'entries',
    view: loadView(),
    pdfFields: loadPdfFields(),
    pickingYear: false,
    yearPage: 0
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
    $('calYearText').textContent = year;
    $('calYear').setAttribute('aria-expanded', String(ui.pickingYear));
    $('calYear').setAttribute('aria-label', 'Change year, currently ' + year);
    calendar.querySelector('.cal-nav').hidden = ui.pickingYear;
    calendar.querySelector('.cal-weekdays').hidden = ui.pickingYear;
    $('calGrid').hidden = ui.pickingYear;
    $('calYears').hidden = !ui.pickingYear;
    if (ui.pickingYear) renderYears();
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
    renderSummary();
  }

  // The year picker: a page of years shown in place of the month grid.
  function renderYears() {
    const start = ui.yearPage;
    const thisYear = new Date().getFullYear();
    const used = new Set(Object.keys(state.entries).filter((key) => state.entries[key].length).map((key) => Number(key.slice(0, 4))));
    $('yearsRange').textContent = start + ' – ' + (start + YEARS_PER_PAGE - 1);
    $('yearsPrev').disabled = start <= MIN_YEAR;
    $('yearsNext').disabled = start + YEARS_PER_PAGE > MAX_YEAR;
    const nodes = [];
    for (let year = start; year < start + YEARS_PER_PAGE; year++) {
      const selected = year === ui.viewYear;
      const button = el('button', {
        type: 'button',
        class: 'cal-year-option' + (selected ? ' is-selected' : '') + (year === thisYear ? ' is-today' : '') + (used.has(year) ? ' has-entries' : ''),
        'data-year': String(year),
        'aria-pressed': String(selected),
        'aria-label': year + (used.has(year) ? ', has entries' : ''),
        text: String(year)
      });
      nodes.push(button);
    }
    $('yearsGrid').replaceChildren.apply($('yearsGrid'), nodes);
  }

  function toggleYearPicker(open) {
    ui.pickingYear = open;
    if (open) ui.yearPage = Math.max(MIN_YEAR, Math.floor(ui.viewYear / YEARS_PER_PAGE) * YEARS_PER_PAGE);
    renderCalendar();
    const target = open ? $('yearsGrid').querySelector('.is-selected') : $('calYear');
    if (target) target.focus();
  }

  function shiftMonth(delta) {
    const d = new Date(ui.viewYear, ui.viewMonth + delta, 1);
    ui.viewYear = d.getFullYear();
    ui.viewMonth = d.getMonth();
    ui.pickingYear = false;
    renderCalendar();
  }

  function selectDate(key, options) {
    const d = parseKey(key);
    ui.selected = key;
    ui.viewYear = d.getFullYear();
    ui.viewMonth = d.getMonth();
    ui.pickingYear = false;
    ui.editingId = null;
    ui.confirmDeleteId = null;
    ui.newId = null;
    ui.highlightId = null;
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

  function tag(icon, text) {
    const node = el('span', { class: 'tag', html: icon });
    node.appendChild(el('span', { text: text }));
    return node;
  }

  function statusButton(entry) {
    const pending = entry.status === 'pending';
    const button = el('button', {
      type: 'button',
      class: 'tag tag-status' + (pending ? ' is-pending' : ''),
      'data-action': 'toggle-status',
      'aria-label': 'Status: ' + (pending ? 'pending' : 'done') + '. Mark ' + entry.company + ' as ' + (pending ? 'done' : 'pending'),
      html: pending ? ICONS.circle : ICONS.check
    });
    button.appendChild(el('span', { text: pending ? 'Pending' : 'Done' }));
    return button;
  }

  const entryFlags = (entry) => (entry.id === ui.newId ? ' is-new' : '') + (entry.id === ui.highlightId ? ' is-found' : '');

  // The edit form, shared by the card and the list view.
  function entryForm(entry) {
    const company = el('input', { type: 'text', name: 'company', maxlength: LIMITS.company, autocomplete: 'off' });
    company.value = entry.company;
    const description = el('textarea', { name: 'description', rows: '3', maxlength: LIMITS.description });
    description.value = entry.description;
    const contact = el('input', { type: 'text', name: 'contact', maxlength: LIMITS.contact, autocomplete: 'off', placeholder: 'Optional' });
    contact.value = entry.contact;
    const hours = el('input', { type: 'number', name: 'hours', inputmode: 'decimal', min: '0', max: String(MAX_HOURS), step: '0.25', placeholder: '0' });
    hours.value = entry.hours == null ? '' : String(entry.hours);
    const radio = (value, label) => {
      const input = el('input', { type: 'radio', name: 'status', value: value });
      input.checked = entry.status === value;
      return el('label', {}, [input, el('span', { text: label })]);
    };

    return el('form', { class: 'entry-edit', novalidate: '' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Company name' }), attachSuggest(company, 'company')]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Description' }), description]),
      el('div', { class: 'entry-extra' }, [
        el('label', { class: 'field field-contact' }, [el('span', { class: 'field-label', text: 'Contact person' }), attachSuggest(contact, 'contact')]),
        el('label', { class: 'field field-hours' }, [el('span', { class: 'field-label', text: 'Hours' }), hours]),
        el('fieldset', { class: 'field field-status' }, [
          el('legend', { class: 'field-label', text: 'Status' }),
          el('div', { class: 'segmented segmented-2' }, [radio('done', 'Done'), radio('pending', 'Pending')])
        ])
      ]),
      el('p', { class: 'field-error', role: 'alert', hidden: '' }),
      el('div', { class: 'entry-actions' }, [
        chip('Cancel', { 'data-action': 'cancel-edit' }),
        chip('Save', { type: 'submit', class: 'chip chip-solid' })
      ])
    ]);
  }

  // ---- Card view
  function entryCard(entry, index) {
    if (entry.id === ui.editingId) return el('li', { class: 'entry', 'data-id': entry.id }, [entryForm(entry)]);

    const head = el('div', { class: 'entry-head' }, [
      el('h3', { class: 'entry-company', text: entry.company }),
      el('span', { class: 'entry-index', text: pad(index + 1), 'aria-hidden': 'true' })
    ]);
    const description = entry.description ? el('p', { class: 'entry-desc', text: entry.description }) : null;
    const meta = el('div', { class: 'entry-meta' }, [
      statusButton(entry),
      entry.contact ? tag(ICONS.user, entry.contact) : null,
      entry.hours != null ? tag(ICONS.clock, formatHours(entry.hours) + ' h') : null
    ]);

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
    return el('li', { class: 'entry' + entryFlags(entry), 'data-id': entry.id }, [head, description, meta, actions]);
  }

  // ---- List (table) view
  const TABLE_COLUMNS = ['#', 'Company', 'Description', 'Contact', 'Hours', 'Status'];

  function entryRow(entry, index) {
    if (entry.id === ui.editingId) {
      return el('tr', { class: 'entry-row is-editing', 'data-id': entry.id }, [
        el('td', { colspan: String(TABLE_COLUMNS.length + 1) }, [entryForm(entry)])
      ]);
    }
    const dash = () => el('span', { class: 'cell-empty', text: '—' });
    const iconButton = (action, label, icon) =>
      el('button', { type: 'button', class: 'icon-btn', 'data-action': action, 'aria-label': label + ' ' + entry.company, html: icon });

    let actions;
    if (ui.confirmDeleteId === entry.id) {
      actions = [
        chip('Cancel', { 'data-action': 'cancel-delete', 'aria-label': 'Keep ' + entry.company }),
        chip('Delete', { 'data-action': 'confirm-delete', class: 'chip chip-solid', 'aria-label': 'Delete ' + entry.company + ' for good' })
      ];
    } else {
      actions = [iconButton('edit', 'Edit', ICONS.edit), iconButton('delete', 'Delete', ICONS.trash)];
    }

    return el('tr', { class: 'entry-row' + entryFlags(entry), 'data-id': entry.id }, [
      el('td', { class: 'cell-index', text: pad(index + 1) }),
      el('th', { class: 'cell-company', scope: 'row', text: entry.company }),
      el('td', { class: 'cell-desc' }, [entry.description ? document.createTextNode(entry.description) : dash()]),
      el('td', { class: 'cell-contact' }, [entry.contact ? document.createTextNode(entry.contact) : dash()]),
      el('td', { class: 'cell-hours' }, [entry.hours != null ? document.createTextNode(formatHours(entry.hours)) : dash()]),
      el('td', { class: 'cell-status' }, [statusButton(entry)]),
      el('td', { class: 'cell-actions' }, [el('div', { class: 'row-actions' }, actions)])
    ]);
  }

  function entryTable(list) {
    const headCells = TABLE_COLUMNS.map((title) => el('th', { scope: 'col', text: title }));
    headCells.push(el('th', { scope: 'col' }, [el('span', { class: 'visually-hidden', text: 'Actions' })]));
    const table = el('table', { class: 'entry-table' }, [
      el('thead', {}, [el('tr', {}, headCells)]),
      el('tbody', {}, list.map(entryRow))
    ]);
    // Focusable so a keyboard can scroll it sideways on a narrow screen.
    return el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'Entries for this day, as a table' }, [table]);
  }

  function renderDay() {
    const d = parseKey(ui.selected);
    $('dayWeekday').textContent = (ui.selected === todayKey() ? 'Today · ' : '') + WEEKDAYS[d.getDay()];
    $('dayNum').textContent = d.getDate();
    $('dayMonth').replaceChildren(document.createTextNode(MONTHS[d.getMonth()] + ' '), el('small', { text: String(d.getFullYear()) }));

    const list = state.entries[ui.selected] || [];
    const hours = list.reduce((sum, entry) => sum + (entry.hours || 0), 0);
    $('dayCount').textContent = list.length;
    $('dayCountLabel').textContent = list.length === 1 ? 'entry' : 'entries';
    $('dayHours').textContent = formatHours(hours) + ' h logged';
    $('dayHours').hidden = !hours;
    $('emptyState').hidden = list.length > 0;
    $('entriesHead').hidden = !list.length;
    document.querySelector('input[name="view"][value="' + ui.view + '"]').checked = true;

    if (!list.length) $('entries').replaceChildren();
    else if (ui.view === 'list') $('entries').replaceChildren(entryTable(list));
    else $('entries').replaceChildren(el('ol', { class: 'entries' }, list.map(entryCard)));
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
    renderSearch();
    renderSuggestions();
  }

  // Reads and checks an add or edit form. Returns the entry fields, or null after showing why not.
  function readEntryForm(form, errorNode) {
    const fields = form.elements;
    const company = cleanText(fields.company.value, LIMITS.company).replace(/\n/g, ' ');
    if (!company) {
      showError(errorNode, 'Enter a company name to save this entry.');
      fields.company.focus();
      return null;
    }
    const hours = fields.hours.validity && fields.hours.validity.badInput ? undefined : cleanHours(fields.hours.value);
    if (hours === undefined) {
      showError(errorNode, 'Hours must be a number from 0 to ' + MAX_HOURS + '.');
      fields.hours.focus();
      return null;
    }
    showError(errorNode, '');
    return {
      company: company,
      description: cleanText(fields.description.value, LIMITS.description),
      contact: cleanText(fields.contact.value, LIMITS.contact).replace(/\n/g, ' '),
      hours: hours,
      status: fields.status.value === 'pending' ? 'pending' : 'done'
    };
  }

  function addEntry(event) {
    event.preventDefault();
    const fields = readEntryForm($('addForm'), $('addError'));
    if (!fields) return;
    const stamp = Date.now();
    const entry = Object.assign({ id: uid() }, fields, { createdAt: stamp, updatedAt: stamp });
    (state.entries[ui.selected] = state.entries[ui.selected] || []).push(entry);
    ui.newId = entry.id;
    ui.highlightId = null;
    ui.confirmDeleteId = null;
    entriesChanged();
    $('addForm').reset();
    $('companyInput').focus();
    toast('Entry saved');
  }

  function onEntriesClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.closest('[data-id]').getAttribute('data-id');
    const action = button.getAttribute('data-action');
    ui.newId = null;
    ui.highlightId = null;

    if (action === 'toggle-status') {
      const entry = (state.entries[ui.selected] || []).find((item) => item.id === id);
      if (!entry) return;
      entry.status = entry.status === 'pending' ? 'done' : 'pending';
      entry.updatedAt = Date.now();
      entriesChanged();
      focusEntry(id, '[data-action="toggle-status"]');
      toast(entry.status === 'pending' ? 'Marked as pending' : 'Marked as done');
    } else if (action === 'edit') {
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
    const id = form.closest('[data-id]').getAttribute('data-id');
    const entry = (state.entries[ui.selected] || []).find((item) => item.id === id);
    if (!entry) return;
    const fields = readEntryForm(form, form.querySelector('.field-error'));
    if (!fields) return;
    Object.assign(entry, fields, { updatedAt: Date.now() });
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
    document.querySelectorAll('input[name="pdfField"]').forEach((box) => { box.checked = ui.pdfFields[box.value] !== false; });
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
      $('sharePdf').disabled = true;
      return;
    }
    const days = collectDays(range.from, range.to);
    const total = days.reduce((n, day) => n + day.entries.length, 0);
    const hours = days.reduce((n, day) => n + day.entries.reduce((sum, entry) => sum + (entry.hours || 0), 0), 0);
    const prefix = range.kind === 'week' ? 'Week of ' : '';
    $('rangeLabel').textContent = prefix + pdf.periodLabel(range.kind, range.from, range.to);
    if (!total) $('rangeCount').textContent = 'No entries in this range yet';
    else if (range.from === range.to) $('rangeCount').textContent = plural(total, 'entry', 'entries');
    else $('rangeCount').textContent = plural(total, 'entry', 'entries') + ' on ' + plural(days.length, 'day', 'days');
    if (total && hours && ui.pdfFields.hours) $('rangeCount').textContent += ' · ' + formatHours(hours) + ' h';
    button.disabled = !total;
    $('sharePdf').disabled = !total;
  }

  // Builds the report for the chosen range, or explains why it cannot and returns null.
  function makeReport() {
    const range = getRange();
    if (!range) return null;
    if (!state.profile.name) {
      openProfileEditor();
      toast('Add your name first — it goes on the report.', true);
      return null;
    }
    if (!window.jspdf || !pdf) {
      toast('The PDF library did not load. Reload the page and try again.', true);
      return null;
    }
    const report = {
      kind: range.kind,
      from: range.from,
      to: range.to,
      profile: state.profile,
      days: collectDays(range.from, range.to),
      fields: Object.assign({}, ui.pdfFields),
      generatedAt: new Date()
    };
    try {
      const doc = pdf.buildReport({ jsPDF: window.jspdf.jsPDF, autoTable: window.autoTable }, report);
      return { doc: doc, name: pdf.fileName(report), label: pdf.periodLabel(report.kind, report.from, report.to) };
    } catch (err) {
      console.error(err);
      toast('Could not create the PDF.', true);
      return null;
    }
  }

  function downloadPdf() {
    const made = makeReport();
    if (!made) return;
    made.doc.save(made.name);
    toast('PDF downloaded');
  }

  // Sharing files only exists on some browsers (mostly phones); the button stays hidden elsewhere.
  function canShareFiles() {
    try {
      return Boolean(navigator.canShare && navigator.canShare({ files: [new File([''], 'report.pdf', { type: 'application/pdf' })] }));
    } catch (err) {
      return false;
    }
  }

  async function sharePdf() {
    const made = makeReport();
    if (!made) return;
    const file = new File([made.doc.output('blob')], made.name, { type: 'application/pdf' });
    try {
      await navigator.share({ files: [file], title: 'Job Tracker report', text: 'Job Tracker report — ' + made.label });
    } catch (err) {
      if (err && err.name === 'AbortError') return; // closed the share sheet
      console.error(err);
      toast('Sharing did not work here. Use Download PDF instead.', true);
    }
  }

  // ---- Search -------------------------------------------------------------

  function findEntries(query) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = [];
    if (!terms.length) return hits;
    Object.keys(state.entries).sort().reverse().forEach((key) => {
      state.entries[key].forEach((entry) => {
        const text = [entry.company, entry.description, entry.contact, entry.status].join('\n').toLowerCase();
        if (terms.every((term) => text.includes(term))) hits.push({ key: key, entry: entry });
      });
    });
    return hits;
  }

  function renderSearch() {
    const query = $('searchInput').value.trim();
    $('searchClear').hidden = !query;
    $('searchResults').hidden = !query;
    if (!query) {
      $('searchList').replaceChildren();
      return;
    }

    const hits = findEntries(query);
    if (!hits.length) {
      $('searchCount').textContent = 'No entries match “' + query + '”.';
    } else {
      const days = new Set(hits.map((hit) => hit.key)).size;
      const hours = hits.reduce((sum, hit) => sum + (hit.entry.hours || 0), 0);
      $('searchCount').textContent =
        plural(hits.length, 'entry', 'entries') + ' on ' + plural(days, 'day', 'days') +
        (hours ? ' · ' + formatHours(hours) + ' h' : '') +
        (hits.length > MAX_HITS ? ' · showing the newest ' + MAX_HITS : '');
    }

    const nodes = hits.slice(0, MAX_HITS).map((hit) => {
      const entry = hit.entry;
      const d = parseKey(hit.key);
      const date = WEEKDAYS[d.getDay()].slice(0, 3) + ', ' + pdf.shortDate(hit.key);
      const meta = [entry.contact, entry.hours != null ? formatHours(entry.hours) + ' h' : '', entry.status === 'pending' ? 'Pending' : '']
        .filter(Boolean).join(' · ');
      const button = el('button', { type: 'button', class: 'search-hit', 'data-key': hit.key, 'data-id': entry.id }, [
        el('span', { class: 'hit-date', text: date }),
        el('span', { class: 'hit-company', text: entry.company }),
        entry.description ? el('span', { class: 'hit-desc', text: entry.description }) : null,
        meta ? el('span', { class: 'hit-meta', text: meta }) : null
      ]);
      return el('li', {}, [button]);
    });
    $('searchList').replaceChildren.apply($('searchList'), nodes);
  }

  function openHit(key, id) {
    selectDate(key);
    ui.highlightId = id;
    renderDay();
    const card = $('entries').querySelector('[data-id="' + CSS.escape(id) + '"]');
    if (!card) return;
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    const edit = card.querySelector('[data-action="edit"]');
    if (edit) edit.focus({ preventScroll: true });
  }

  function searchFor(text) {
    $('searchInput').value = text;
    renderSearch();
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('search').scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  }

  // ---- Suggestions --------------------------------------------------------

  // Company and contact names already used, most recent first.
  const suggestions = { company: [], contact: [] };
  let suggestCount = 0;

  function renderSuggestions() {
    Object.keys(suggestions).forEach((field) => {
      const seen = new Map();
      Object.keys(state.entries).sort().reverse().forEach((key) => {
        state.entries[key].slice().reverse().forEach((entry) => {
          const id = entry[field] && entry[field].toLowerCase();
          if (id && !seen.has(id)) seen.set(id, entry[field]);
        });
      });
      suggestions[field] = Array.from(seen.values());
      document.querySelectorAll('.suggest-toggle[data-field="' + field + '"]').forEach((button) => {
        button.hidden = !suggestions[field].length;
        button.parentNode.classList.toggle('has-toggle', suggestions[field].length > 0);
      });
    });
  }

  // Names containing what has been typed (those starting with it first), minus an exact match.
  function suggestionsFor(field, text) {
    const typed = text.trim().toLowerCase();
    const found = suggestions[field].filter((value) => {
      const lower = value.toLowerCase();
      return lower !== typed && (!typed || lower.includes(typed));
    });
    if (typed) found.sort((a, b) => (a.toLowerCase().startsWith(typed) ? 0 : 1) - (b.toLowerCase().startsWith(typed) ? 0 : 1));
    return found.slice(0, MAX_SUGGESTIONS);
  }

  // Turns a text box into one with a drop-down list of earlier values. Returns the wrapper element.
  function attachSuggest(input, field) {
    const what = field === 'company' ? 'companies' : 'contacts';
    const listId = 'suggest-' + (++suggestCount);
    const wrap = el('span', { class: 'suggest' });
    const list = el('span', { class: 'suggest-list', role: 'listbox', id: listId, 'aria-label': 'Earlier ' + what, hidden: '' });
    const toggle = el('button', { type: 'button', class: 'suggest-toggle', tabindex: '-1', 'data-field': field, 'aria-label': 'Show earlier ' + what, html: ICONS.chevron });
    toggle.hidden = !suggestions[field].length;
    wrap.classList.toggle('has-toggle', suggestions[field].length > 0);
    if (input.parentNode) input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    wrap.appendChild(toggle);
    wrap.appendChild(list);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listId);

    let items = [];
    let active = -1;

    const mark = () => {
      Array.from(list.children).forEach((node, i) => {
        node.classList.toggle('is-active', i === active);
        node.setAttribute('aria-selected', String(i === active));
      });
      if (active >= 0) {
        input.setAttribute('aria-activedescendant', list.children[active].id);
        list.children[active].scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    };
    const close = () => {
      list.hidden = true;
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };
    const open = (everything) => {
      items = suggestionsFor(field, input.value);
      if (!items.length && everything) items = suggestionsFor(field, '');
      if (!items.length) return close();
      list.replaceChildren.apply(list, items.map((value, i) =>
        el('span', { class: 'suggest-option', role: 'option', id: listId + '-' + i, 'data-index': String(i), text: value })));
      active = -1;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      mark();
    };
    const choose = (index) => {
      input.value = items[index];
      close();
    };

    // Typing narrows the list; an empty box shows nothing until the arrow is pressed.
    input.addEventListener('input', () => {
      if (input.value.trim()) open(false);
      else close();
    });
    input.addEventListener('blur', close);
    input.addEventListener('keydown', (event) => {
      if (list.hidden) {
        if (event.key === 'ArrowDown' && suggestions[field].length) {
          event.preventDefault();
          open(true);
          if (!list.hidden) { active = 0; mark(); }
        }
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        active = (active + 1) % items.length;
        mark();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        active = active <= 0 ? items.length - 1 : active - 1;
        mark();
      } else if (event.key === 'Enter' && active >= 0) {
        event.preventDefault(); // pick the name instead of saving the form
        choose(active);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation(); // close the list only, not the editor around it
        close();
      }
    });
    // Pressing inside the list or on the arrow must not take focus away from the text box.
    wrap.addEventListener('pointerdown', (event) => {
      if (event.target !== input) event.preventDefault();
    });
    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      input.focus();
      if (list.hidden) open(true);
      else close();
    });
    list.addEventListener('click', (event) => {
      const option = event.target.closest('.suggest-option');
      if (!option) return;
      event.preventDefault();
      choose(Number(option.getAttribute('data-index')));
      input.focus();
    });
    return wrap;
  }

  // ---- Monthly summary ----------------------------------------------------

  function renderSummary() {
    const prefix = ui.viewYear + '-' + pad(ui.viewMonth + 1) + '-';
    const companies = new Map();
    let entries = 0;
    let hours = 0;
    let pending = 0;
    let days = 0;
    Object.keys(state.entries).forEach((key) => {
      if (!key.startsWith(prefix) || !state.entries[key].length) return;
      days++;
      state.entries[key].forEach((entry) => {
        entries++;
        hours += entry.hours || 0;
        if (entry.status === 'pending') pending++;
        const id = entry.company.toLowerCase();
        const row = companies.get(id) || { name: entry.company, entries: 0, hours: 0 };
        row.entries++;
        row.hours += entry.hours || 0;
        companies.set(id, row);
      });
    });

    $('summaryMonth').textContent = MONTHS[ui.viewMonth] + ' ' + ui.viewYear;
    $('statEntries').textContent = entries;
    $('statHours').textContent = hours ? formatHours(hours) : '—';
    $('statPending').textContent = pending;
    $('statDays').textContent = days;
    $('summaryChart').hidden = !entries;
    $('summaryEmpty').hidden = entries > 0;

    // Hours can only be charted when some were recorded this month.
    const measure = hours ? ui.measure : 'entries';
    document.querySelector('input[name="measure"][value="hours"]').disabled = !hours;
    document.querySelector('input[name="measure"][value="' + measure + '"]').checked = true;

    const rows = Array.from(companies.values())
      .sort((a, b) => b[measure] - a[measure] || b.hours - a.hours || b.entries - a.entries || a.name.localeCompare(b.name));
    const shown = rows.slice(0, TOP_COMPANIES);
    const rest = rows.slice(TOP_COMPANIES);
    if (rest.length) {
      shown.push({
        name: 'Other (' + plural(rest.length, 'company', 'companies') + ')',
        entries: rest.reduce((n, row) => n + row.entries, 0),
        hours: rest.reduce((n, row) => n + row.hours, 0),
        other: true
      });
    }
    const max = shown.reduce((n, row) => Math.max(n, row[measure]), 0) || 1;

    const nodes = shown.map((row) => {
      const entriesText = plural(row.entries, 'entry', 'entries');
      const hoursText = row.hours ? formatHours(row.hours) + ' h' : '';
      const fill = el('span', { class: 'bar-fill' });
      fill.style.setProperty('--v', (row[measure] / max).toFixed(4));
      const parts = [
        el('span', { class: 'bar-top' }, [
          el('span', { class: 'bar-label', text: row.name }),
          el('span', { class: 'bar-other', text: measure === 'hours' ? entriesText : hoursText })
        ]),
        el('span', { class: 'bar-track' }, [
          fill,
          el('span', { class: 'bar-value', text: measure === 'hours' ? (hoursText || '0 h') : String(row.entries) })
        ])
      ];
      if (row.other) return el('li', {}, [el('div', { class: 'bar-row' }, parts)]);
      return el('li', {}, [el('button', {
        type: 'button',
        class: 'bar-row',
        'data-company': row.name,
        'aria-label': row.name + ': ' + entriesText + (hoursText ? ', ' + formatHours(row.hours) + ' hours' : '') + '. Search for these entries.'
      }, parts)]);
    });
    $('summaryBars').replaceChildren.apply($('summaryBars'), nodes);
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
    ui.highlightId = null;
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
    renderSearch();
    renderSuggestions();
  }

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
  $('calYear').addEventListener('click', () => toggleYearPicker(!ui.pickingYear));
  $('yearsPrev').addEventListener('click', () => {
    ui.yearPage = Math.max(MIN_YEAR, ui.yearPage - YEARS_PER_PAGE);
    renderYears();
  });
  $('yearsNext').addEventListener('click', () => {
    if (ui.yearPage + YEARS_PER_PAGE <= MAX_YEAR) ui.yearPage += YEARS_PER_PAGE;
    renderYears();
  });
  $('yearsGrid').addEventListener('click', (event) => {
    const option = event.target.closest('.cal-year-option');
    if (!option) return;
    ui.viewYear = Number(option.getAttribute('data-year'));
    toggleYearPicker(false);
  });
  $('calYears').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') toggleYearPicker(false);
  });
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

  attachSuggest($('companyInput'), 'company');
  attachSuggest($('contactInput'), 'contact');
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
  document.querySelectorAll('input[name="pdfField"]').forEach((box) => {
    box.addEventListener('change', () => {
      ui.pdfFields[box.value] = box.checked;
      try { localStorage.setItem(PDF_FIELDS_KEY, JSON.stringify(ui.pdfFields)); } catch (err) { /* applies for this visit */ }
      renderExport();
    });
  });
  $('downloadPdf').addEventListener('click', downloadPdf);
  $('sharePdf').hidden = !canShareFiles();
  $('sharePdf').addEventListener('click', sharePdf);

  $('searchInput').addEventListener('input', renderSearch);
  $('searchInput').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && $('searchInput').value) {
      event.preventDefault();
      $('searchInput').value = '';
      renderSearch();
    }
  });
  $('searchClear').addEventListener('click', () => {
    $('searchInput').value = '';
    renderSearch();
    $('searchInput').focus();
  });
  $('searchList').addEventListener('click', (event) => {
    const hit = event.target.closest('.search-hit');
    if (hit) openHit(hit.getAttribute('data-key'), hit.getAttribute('data-id'));
  });

  document.querySelectorAll('input[name="view"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      ui.view = radio.value === 'list' ? 'list' : 'cards';
      try { localStorage.setItem(VIEW_KEY, ui.view); } catch (err) { /* applies for this visit */ }
      ui.newId = null;
      renderDay();
    });
  });

  document.querySelectorAll('input[name="measure"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      ui.measure = radio.value;
      renderSummary();
    });
  });
  $('summaryBars').addEventListener('click', (event) => {
    const row = event.target.closest('button.bar-row');
    if (row) searchFor(row.getAttribute('data-company'));
  });

  $('exportJson').addEventListener('click', exportJson);
  $('importJson').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', onImportFile);
  $('importDialog').addEventListener('close', () => {
    const choice = $('importDialog').returnValue;
    const data = pendingImport;
    pendingImport = null;
    if (data && (choice === 'merge' || choice === 'replace')) applyImport(data, choice);
  });

  // Stay in step with other tabs and the clock.
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      state = loadState();
      ui.editingId = null;
      ui.confirmDeleteId = null;
      renderAll();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    renderCalendar();
    if (!ui.editingId) renderDay();
    if (!$('profileView').hidden) $('greetingText').textContent = greeting();
  });

  renderAll();
})();
