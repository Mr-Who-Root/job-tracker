/* Job Tracker — app logic. Data lives in localStorage; nothing leaves the browser. */
(function () {
  'use strict';

  const STORAGE_KEY = 'jobTracker:v1';
  const VIEW_KEY = 'jobTracker:view';
  const SORT_KEY = 'jobTracker:sort';
  // Entry colours (see .entry[data-tone] in the stylesheet). Each company on a day gets the next one.
  const TONES = 5;
  const PDF_FIELDS_KEY = 'jobTracker:pdfFields';
  // The columns a report can have, and whether each is ticked before the user has chosen.
  const PDF_FIELD_DEFAULTS = { date: true, description: true, type: true, company: false, uploadDate: false, approved: false };
  const PDF_FIELDS = Object.keys(PDF_FIELD_DEFAULTS);
  // The letterhead the PDF is laid out on.
  const LETTERHEAD = {
    header: 'assets/letterhead/header.jpg',
    footer: 'assets/letterhead/footer.jpg',
    watermark: 'assets/letterhead/watermark.jpg'
  };
  // The types always on offer. Anything else typed into the Type box is remembered alongside them.
  const TYPES = ['Post', 'Reel', 'Carousel', 'UGC Video'];
  const LIMITS = { name: 80, designation: 80, company: 120, type: 40, description: 2000 };
  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
  const MAX_HITS = 60;
  const TOP_COMPANIES = 8;
  const MAX_SUGGESTIONS = { company: 8, type: 24 };
  const YEARS_PER_PAGE = 12;
  // How many of a day's entries are shown at once. Both are multiples of five, the length of the
  // colour cycle, so an entry keeps its colour whichever page it lands on.
  const PAGE_SIZE = { cards: 5, list: 10 };
  const SPARKS = 8;
  const MAX_PREVIEW = 100;
  const MIN_YEAR = 1900;
  const MAX_YEAR = 2199;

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
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1zM4 10.5h16M8 4v4M16 4v4"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'
  };

  const $ = (id) => document.getElementById(id);
  const pdf = window.JobTrackerPDF;
  const sheet = window.JobTrackerSheet;
  const reducedMotion = () => Boolean(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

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

  const cleanType = (value) => cleanText(value, LIMITS.type).replace(/\n/g, ' ');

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
          const entry = {
            id: id,
            company: company || 'Untitled',
            description: description,
            type: cleanType(item.type),
            createdAt: createdAt,
            updatedAt: updatedAt
          };
          // Contact, hours and status came from an earlier version. They are no longer shown,
          // but what was recorded is kept in the data rather than silently thrown away.
          const contact = cleanText(item.contact, 80).replace(/\n/g, ' ');
          if (contact) entry.contact = contact;
          if (Number.isFinite(item.hours) && item.hours > 0 && item.hours <= 24) entry.hours = item.hours;
          if (item.status === 'pending') entry.status = 'pending';
          if (item.approved === true) entry.approved = true;
          if (isDateKey(item.uploadDate)) entry.uploadDate = item.uploadDate;
          list.push(entry);
        });
        if (list.length) out.entries[key] = list;
      });
    }
    return out;
  }

  // The saved data exactly as this window last read or wrote it. If storage holds anything else,
  // another window of the app has saved since.
  let savedRaw = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      savedRaw = raw;
      return (raw && normalizeData(JSON.parse(raw))) || emptyState();
    } catch (err) {
      return emptyState();
    }
  }

  function save() {
    try {
      const raw = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, raw);
      savedRaw = raw;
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

  // The order of a day's entries: as they were added, or grouped by company.
  function loadSort() {
    try {
      return localStorage.getItem(SORT_KEY) === 'company' ? 'company' : 'added';
    } catch (err) {
      return 'added';
    }
  }

  // Which optional columns go into the PDF. Everything is on until the user switches one off.
  function loadPdfFields() {
    const fields = {};
    PDF_FIELDS.forEach((key) => { fields[key] = PDF_FIELD_DEFAULTS[key]; });
    try {
      const saved = JSON.parse(localStorage.getItem(PDF_FIELDS_KEY));
      if (saved && typeof saved === 'object') PDF_FIELDS.forEach((key) => { if (typeof saved[key] === 'boolean') fields[key] = saved[key]; });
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
    exportCompany: '',
    view: loadView(),
    sort: loadSort(),
    pdfFields: loadPdfFields(),
    pickingYear: false,
    yearPage: 0,
    chartOpen: false,
    entryPage: 0,
    page: null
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

  // ---- Pages: the tracker and the settings --------------------------------

  // Settings is its own page inside the app, reached at #settings so the back button works.
  function showPage(moveFocus) {
    const page = location.hash === '#settings' ? 'settings' : 'home';
    if (page === ui.page) return;
    ui.page = page;
    $('homeView').hidden = page !== 'home';
    $('settingsView').hidden = page !== 'settings';
    document.title = page === 'settings' ? 'Settings · Job Tracker' : 'Job Tracker';
    const link = $('settingsLink');
    if (page === 'settings') link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    if (!moveFocus) return;
    window.scrollTo(0, 0);
    if (page === 'settings') $('settingsTitle').focus({ preventScroll: true });
    else link.focus({ preventScroll: true });
  }

  function goHome() {
    if (location.hash === '#settings') location.hash = '';
    showPage(false);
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
      nodes.push(el('button', {
        type: 'button',
        class: 'cal-year-option' + (selected ? ' is-selected' : '') + (year === thisYear ? ' is-today' : '') + (used.has(year) ? ' has-entries' : ''),
        'data-year': String(year),
        'aria-pressed': String(selected),
        'aria-label': year + (used.has(year) ? ', has entries' : ''),
        text: String(year)
      }));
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
    ui.entryPage = 0;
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
    const top = $('day').getBoundingClientRect().top + window.scrollY - document.querySelector('.topbar').offsetHeight - 12;
    window.scrollTo({ top: top, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // ---- Selected day -------------------------------------------------------

  const entryFlags = (entry) =>
    (entry.id === ui.newId ? ' is-new' : '') + (entry.id === ui.highlightId ? ' is-found' : '') + (entry.approved ? ' is-approved' : '');

  // The Approved tick. Cards show it with its name, which reads "Approve" until it is ticked and
  // "Approved" after; the table has a column heading instead.
  function approveToggle(entry, withText) {
    const input = el('input', { type: 'checkbox', class: 'approve-input', 'aria-label': 'Approved: ' + entry.company });
    input.checked = entry.approved === true;
    return el('label', { class: 'approve' + (withText ? '' : ' approve-bare') }, [
      input,
      el('span', { class: 'approve-box', 'aria-hidden': 'true', html: ICONS.check }),
      withText ? el('span', { class: 'approve-text', 'aria-hidden': 'true', text: 'Approve' }, [el('span', { class: 'approve-done', text: 'd' })]) : null
    ]);
  }

  // The edit form, shared by the card and the list view.
  function entryForm(entry) {
    const company = el('input', { type: 'text', name: 'company', maxlength: LIMITS.company, autocomplete: 'off' });
    company.value = entry.company;
    const type = el('input', { type: 'text', name: 'type', maxlength: LIMITS.type, autocomplete: 'off', placeholder: 'Select or type' });
    type.value = entry.type;
    const description = el('textarea', { name: 'description', rows: '3', maxlength: LIMITS.description });
    description.value = entry.description;

    return el('form', { class: 'entry-edit', novalidate: '' }, [
      el('div', { class: 'entry-top' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Company name' }), attachSuggest(company, 'company')]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Type' }), attachSuggest(type, 'type')])
      ]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'Description' }), description]),
      el('p', { class: 'field-error', role: 'alert', hidden: '' }),
      el('div', { class: 'entry-actions' }, [
        chip('Cancel', { 'data-action': 'cancel-edit' }),
        chip('Save', { type: 'submit', class: 'chip chip-solid' })
      ])
    ]);
  }

  // The upload date: the day the piece goes online. It is picked straight on the entry, in
  // either view, through the browser's own date picker, which covers the whole control unseen.
  function uploadDateLabel(entry, bare) {
    if (!entry.uploadDate) return bare ? 'Set date' : 'Upload date';
    return (bare ? '' : 'Upload: ') + pdf.shortDate(entry.uploadDate);
  }

  function uploadDateControl(entry, bare) {
    const input = el('input', {
      type: 'date',
      class: 'updt-input',
      min: MIN_YEAR + '-01-01',
      max: MAX_YEAR + '-12-31',
      'aria-label': 'Upload date: ' + entry.company
    });
    input.value = entry.uploadDate || '';
    const clear = el('button', {
      type: 'button',
      class: 'updt-clear',
      'data-action': 'clear-upload',
      'aria-label': 'Clear the upload date of ' + entry.company,
      html: ICONS.close
    });
    clear.hidden = !entry.uploadDate;
    return el('span', { class: 'updt' + (bare ? ' updt-bare' : '') + (entry.uploadDate ? ' is-set' : '') }, [
      el('span', { class: 'updt-icon', 'aria-hidden': 'true', html: ICONS.calendar }),
      el('span', { class: 'updt-text', 'aria-hidden': 'true', text: uploadDateLabel(entry, bare) }),
      input,
      clear
    ]);
  }

  // Saves the date and updates the control where it stands, so typing a date is not interrupted.
  function setUploadDate(control, value) {
    const entry = (state.entries[ui.selected] || []).find((found) => found.id === control.closest('[data-id]').getAttribute('data-id'));
    if (!entry) return;
    if (value) entry.uploadDate = value;
    else delete entry.uploadDate;
    entry.updatedAt = Date.now();
    save();
    const input = control.querySelector('.updt-input');
    if (input.value !== value) input.value = value;
    control.classList.toggle('is-set', Boolean(value));
    control.querySelector('.updt-text').textContent = uploadDateLabel(entry, control.classList.contains('updt-bare'));
    control.querySelector('.updt-clear').hidden = !value;
    control.classList.remove('is-fresh');
    void control.offsetWidth;
    if (value) control.classList.add('is-fresh');
  }

  function openDatePicker(input) {
    try {
      if (typeof input.showPicker === 'function') input.showPicker();
    } catch (err) { /* already open, or the browser opens it by itself */ }
  }

  // ---- Card view
  function entryCard(entry, index, tone) {
    if (entry.id === ui.editingId) return el('li', { class: 'entry', 'data-id': entry.id, 'data-tone': String(tone) }, [entryForm(entry)]);

    const head = el('div', { class: 'entry-head' }, [
      el('h3', { class: 'entry-company', text: entry.company }),
      el('span', { class: 'entry-index', text: pad(index + 1), 'aria-hidden': 'true' })
    ]);
    const meta = el('div', { class: 'entry-meta' }, [
      entry.type ? el('span', { class: 'tag', text: entry.type }) : null,
      el('div', { class: 'entry-marks' }, [uploadDateControl(entry, false), approveToggle(entry, true)])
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
    return el('li', { class: 'entry' + entryFlags(entry), 'data-id': entry.id, 'data-tone': String(tone) }, [head, meta, description, actions]);
  }

  // ---- List (table) view
  const TABLE_COLUMNS = ['#', 'Company', 'Type', 'Description', 'Upload date', 'Approved'];

  function entryRow(entry, index, tone) {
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

    return el('tr', { class: 'entry-row' + entryFlags(entry), 'data-id': entry.id, 'data-tone': String(tone) }, [
      el('td', { class: 'cell-index', text: pad(index + 1) }),
      el('th', { class: 'cell-company', scope: 'row', text: entry.company }),
      el('td', { class: 'cell-type' }, [entry.type ? document.createTextNode(entry.type) : dash()]),
      el('td', { class: 'cell-desc' }, [entry.description ? document.createTextNode(entry.description) : dash()]),
      el('td', { class: 'cell-upload' }, [uploadDateControl(entry, true)]),
      el('td', { class: 'cell-approved' }, [approveToggle(entry, false)]),
      el('td', { class: 'cell-actions' }, [el('div', { class: 'row-actions' }, actions)])
    ]);
  }

  function entryTable(list, start, toneOf) {
    const headClass = { 'Approved': 'cell-approved', 'Upload date': 'cell-upload' };
    const headCells = TABLE_COLUMNS.map((title) => el('th', { scope: 'col', class: headClass[title] || '', text: title }));
    headCells.push(el('th', { scope: 'col' }, [el('span', { class: 'visually-hidden', text: 'Actions' })]));
    const table = el('table', { class: 'entry-table' }, [
      el('thead', {}, [el('tr', {}, headCells)]),
      el('tbody', {}, list.map((entry, i) => entryRow(entry, start + i, toneOf(entry))))
    ]);
    // Focusable so a keyboard can scroll it sideways on a narrow screen.
    return el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'Entries for this day, as a table' }, [table]);
  }

  // The selected day's entries in the order they are shown. Sorting by company keeps each
  // company's entries in the order they were added, and companies in alphabetical order.
  function dayList() {
    const list = (state.entries[ui.selected] || []).slice();
    if (ui.sort === 'company') {
      list.sort((a, b) => a.company.localeCompare(b.company, undefined, { sensitivity: 'base', numeric: true }));
    }
    return list;
  }

  // Every entry of a company has the same colour; each company takes the next colour in the
  // order it first appears on the day, so companies side by side differ (up to five of them).
  function toneFinder(list) {
    const tones = new Map();
    list.forEach((entry) => {
      const key = entry.company.toLowerCase();
      if (!tones.has(key)) tones.set(key, tones.size % TONES);
    });
    return (entry) => tones.get(entry.company.toLowerCase()) || 0;
  }

  function renderDay() {
    const d = parseKey(ui.selected);
    $('dayWeekday').textContent = (ui.selected === todayKey() ? 'Today · ' : '') + WEEKDAYS[d.getDay()];
    $('dayNum').textContent = d.getDate();
    $('dayMonth').replaceChildren(document.createTextNode(MONTHS[d.getMonth()] + ' '), el('small', { text: String(d.getFullYear()) }));

    const list = dayList();
    const toneOf = toneFinder(list);
    $('dayCount').textContent = list.length;
    $('dayCountLabel').textContent = list.length === 1 ? 'entry' : 'entries';
    $('emptyState').hidden = list.length > 0;
    $('entriesHead').hidden = !list.length;
    document.querySelector('input[name="view"][value="' + ui.view + '"]').checked = true;
    document.querySelector('input[name="sort"][value="' + ui.sort + '"]').checked = true;

    // Long days are split into pages; the numbering carries on from one page to the next.
    const size = PAGE_SIZE[ui.view];
    const pages = Math.max(1, Math.ceil(list.length / size));
    ui.entryPage = Math.min(Math.max(ui.entryPage, 0), pages - 1);
    const start = ui.entryPage * size;
    const shown = list.slice(start, start + size);

    if (!list.length) $('entries').replaceChildren();
    else if (ui.view === 'list') $('entries').replaceChildren(entryTable(shown, start, toneOf));
    else $('entries').replaceChildren(el('ol', { class: 'entries' }, shown.map((entry, i) => entryCard(entry, start + i, toneOf(entry)))));
    renderApprovedCount();
    renderPager(list.length, start, shown.length, pages);
  }

  function renderApprovedCount() {
    const list = state.entries[ui.selected] || [];
    const approved = list.filter((entry) => entry.approved).length;
    $('approvedCount').textContent = approved + ' of ' + list.length + ' approved';
  }

  // Which page numbers to offer: all of them up to five, otherwise the first, the last and the
  // ones around the current page, with null standing for a gap. Never more than five slots, so
  // the row fits a narrow phone.
  function pageSlots(current, pages) {
    if (pages <= 5) return Array.from({ length: pages }, (unused, i) => i);
    if (current <= 1) return [0, 1, 2, null, pages - 1];
    if (current >= pages - 2) return [0, null, pages - 3, pages - 2, pages - 1];
    return [0, null, current, null, pages - 1];
  }

  function renderPager(total, start, count, pages) {
    $('entriesPager').hidden = pages < 2;
    if (pages < 2) {
      $('pagerButtons').replaceChildren();
      return;
    }
    const current = ui.entryPage;
    $('pagerInfo').textContent = 'Showing ' + (count > 1 ? (start + 1) + '–' + (start + count) : start + 1) + ' of ' + total;
    const arrow = (step, label, icon) => {
      const button = el('button', { type: 'button', class: 'page-btn page-step', 'data-page': String(current + step), 'data-step': String(step), 'aria-label': label, html: icon });
      button.disabled = current + step < 0 || current + step >= pages;
      return button;
    };
    const nodes = [arrow(-1, 'Previous page', ICONS.prev)];
    pageSlots(current, pages).forEach((page) => {
      if (page === null) {
        nodes.push(el('span', { class: 'page-gap', 'aria-hidden': 'true', text: '…' }));
        return;
      }
      const button = el('button', { type: 'button', class: 'page-btn', 'data-page': String(page), 'aria-label': 'Page ' + (page + 1), text: String(page + 1) });
      if (page === current) button.setAttribute('aria-current', 'page');
      nodes.push(button);
    });
    nodes.push(arrow(1, 'Next page', ICONS.next));
    $('pagerButtons').replaceChildren.apply($('pagerButtons'), nodes);
  }

  // Turns to the page holding this entry, so a new or searched-for entry is on screen.
  function showEntryPage(id) {
    const index = dayList().findIndex((entry) => entry.id === id);
    if (index >= 0) ui.entryPage = Math.floor(index / PAGE_SIZE[ui.view]);
  }

  function onPagerClick(event) {
    const button = event.target.closest('.page-btn');
    if (!button || button.disabled) return;
    const step = button.getAttribute('data-step');
    ui.entryPage = Number(button.getAttribute('data-page'));
    ui.editingId = null;
    ui.confirmDeleteId = null;
    ui.newId = null;
    ui.highlightId = null;
    renderDay();
    if ($('entries').firstElementChild) $('entries').firstElementChild.classList.add('is-turning');

    // Keep the keyboard where it was: on the same arrow, or on the page now showing.
    const buttons = $('pagerButtons');
    const again = step && buttons.querySelector('[data-step="' + step + '"]:not(:disabled)');
    const target = again || buttons.querySelector('[aria-current="page"]');
    if (target) target.focus({ preventScroll: true });

    // The pager sits below the entries, so go back up to the first one of the new page.
    const bar = document.querySelector('.topbar').offsetHeight;
    const top = $('entriesHead').getBoundingClientRect().top;
    if (top < bar) window.scrollTo({ top: top + window.scrollY - bar - 12, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // ---- Approved tick
  const cheerTimers = new WeakMap();

  function stopCheer(toggle, item) {
    clearTimeout(cheerTimers.get(toggle));
    cheerTimers.delete(toggle);
    toggle.classList.remove('is-popping');
    item.classList.remove('is-cheering');
    const burst = toggle.querySelector('.approve-burst');
    if (burst) burst.remove();
  }

  // The tick pops, a ring spreads from it and a few sparks fly out.
  function cheer(toggle, item) {
    stopCheer(toggle, item);
    if (reducedMotion()) return;
    const burst = el('span', { class: 'approve-burst' });
    for (let i = 0; i < SPARKS; i++) {
      const spark = el('i');
      spark.style.setProperty('--a', (i * 360 / SPARKS) + 'deg');
      burst.appendChild(spark);
    }
    toggle.querySelector('.approve-box').appendChild(burst);
    void toggle.offsetWidth; // start the animation afresh when ticked twice in a row
    toggle.classList.add('is-popping');
    item.classList.add('is-cheering');
    cheerTimers.set(toggle, setTimeout(() => stopCheer(toggle, item), 1100));
  }

  // Ticking changes the entry where it stands, without redrawing the list, so the animation can play.
  function onApproveChange(event) {
    const input = event.target;
    if (input.classList.contains('updt-input')) {
      // A half-typed date (the year 0002, say) is not saved until it is a real one.
      const year = Number(input.value.slice(0, 4));
      if (!input.value || (isDateKey(input.value) && year >= MIN_YEAR && year <= MAX_YEAR)) setUploadDate(input.closest('.updt'), input.value);
      return;
    }
    if (!input.classList.contains('approve-input')) return;
    const item = input.closest('[data-id]');
    const entry = (state.entries[ui.selected] || []).find((found) => found.id === item.getAttribute('data-id'));
    if (!entry) return;
    if (input.checked) entry.approved = true;
    else delete entry.approved;
    entry.updatedAt = Date.now();
    save();
    item.classList.toggle('is-approved', input.checked);
    renderApprovedCount();
    if (input.checked) cheer(input.closest('.approve'), item);
    else stopCheer(input.closest('.approve'), item);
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
    showError(errorNode, '');
    return {
      company: company,
      type: canonicalType(fields.type.value),
      description: cleanText(fields.description.value, LIMITS.description)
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
    showEntryPage(entry.id);
    entriesChanged();
    $('addForm').reset();
    $('companyInput').focus();
    toast('Entry saved');
  }

  function onEntriesClick(event) {
    if (event.target.classList.contains('updt-input')) openDatePicker(event.target);
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.closest('[data-id]').getAttribute('data-id');
    const action = button.getAttribute('data-action');
    ui.newId = null;
    ui.highlightId = null;

    if (action === 'clear-upload') {
      const control = button.closest('.updt');
      setUploadDate(control, '');
      control.querySelector('.updt-input').focus();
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

  // Day, week and month are worked out from the chosen date; yesterday is always the day before today.
  function getRange() {
    const selected = parseKey(ui.selected);
    if (ui.exportMode === 'yesterday') {
      const yesterday = addDays(todayKey(), -1);
      return { kind: 'day', from: yesterday, to: yesterday };
    }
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

  // The days of a range that have entries, keeping only the chosen company's when one is chosen.
  function collectDays(from, to) {
    const only = ui.exportCompany.toLowerCase();
    return Object.keys(state.entries)
      .filter((key) => key >= from && key <= to)
      .sort()
      .map((key) => ({
        date: key,
        entries: only ? state.entries[key].filter((entry) => entry.company.toLowerCase() === only) : state.entries[key]
      }))
      .filter((day) => day.entries.length);
  }

  // Every company with an entry, in alphabetical order, for the report's company filter.
  function renderExportCompanies() {
    const names = new Map();
    Object.keys(state.entries).sort().forEach((key) => {
      state.entries[key].forEach((entry) => {
        if (!names.has(entry.company.toLowerCase())) names.set(entry.company.toLowerCase(), entry.company);
      });
    });
    const list = Array.from(names.values()).sort((a, b) => a.localeCompare(b));
    const chosen = names.get(ui.exportCompany.toLowerCase()) || '';
    ui.exportCompany = chosen;
    const select = $('exportCompany');
    const signature = list.join('\n');
    if (select.getAttribute('data-list') !== signature) {
      select.setAttribute('data-list', signature);
      const options = [el('option', { value: '', text: 'All companies' })].concat(list.map((name) => el('option', { value: name, text: name })));
      select.replaceChildren.apply(select, options);
    }
    select.value = chosen;
  }

  function renderExport() {
    document.querySelector('input[name="range"][value="' + ui.exportMode + '"]').checked = true;
    document.querySelectorAll('input[name="pdfField"]').forEach((box) => { box.checked = ui.pdfFields[box.value] === true; });

    const custom = ui.exportMode === 'custom';
    const dated = ui.exportMode === 'day' || ui.exportMode === 'week' || ui.exportMode === 'month';
    $('customRange').hidden = !custom;
    $('exportDateField').hidden = !dated;
    $('exportDate').value = ui.selected;
    renderExportCompanies();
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
      $('downloadCsv').disabled = true;
      $('sharePdf').disabled = true;
      return;
    }
    const days = collectDays(range.from, range.to);
    const total = days.reduce((n, day) => n + day.entries.length, 0);
    const prefix = range.kind === 'week' ? 'Week of ' : '';
    $('rangeLabel').textContent = prefix + pdf.periodLabel(range.kind, range.from, range.to);
    const whose = ui.exportCompany ? ' for ' + ui.exportCompany : '';
    if (!total) $('rangeCount').textContent = 'No entries' + whose + ' in this range yet';
    else if (range.from === range.to) $('rangeCount').textContent = plural(total, 'entry', 'entries') + whose;
    else $('rangeCount').textContent = plural(total, 'entry', 'entries') + ' on ' + plural(days.length, 'day', 'days') + whose;
    // A report with no columns ticked would be an empty table.
    const ready = total > 0 && PDF_FIELDS.some((key) => ui.pdfFields[key]);
    if (total && !ready) $('rangeCount').textContent = 'Tick at least one column';
    button.disabled = !ready;
    $('downloadCsv').disabled = !ready;
    $('sharePdf').disabled = !ready;
  }

  // The letterhead's images, read once and kept as data for the PDF. If they cannot be had
  // (offline before they were ever saved, say) the report is made on a plain page instead.
  let letterheadArt = null;

  function loadLetterhead() {
    if (letterheadArt) return letterheadArt;
    const asDataUrl = (blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    letterheadArt = Promise.all(Object.keys(LETTERHEAD).map((part) =>
      fetch(LETTERHEAD[part])
        .then((response) => {
          if (!response.ok) throw new Error('Letterhead image missing: ' + LETTERHEAD[part]);
          return response.blob();
        })
        .then(asDataUrl)
        .then((url) => [part, url])
    )).then((pairs) => {
      const art = {};
      pairs.forEach((pair) => { art[pair[0]] = pair[1]; });
      return art;
    }).catch((err) => {
      console.error(err);
      letterheadArt = null; // try again next time
      return {};
    });
    return letterheadArt;
  }

  // What goes into a report, PDF or CSV: the chosen range, company and columns.
  function reportData() {
    const range = getRange();
    if (!range) return null;
    return {
      kind: range.kind,
      from: range.from,
      to: range.to,
      company: ui.exportCompany,
      profile: state.profile,
      days: collectDays(range.from, range.to),
      fields: Object.assign({}, ui.pdfFields),
      typeOrder: TYPES,
      generatedAt: new Date()
    };
  }

  // Builds the report for the chosen range, or explains why it cannot and returns null.
  async function makeReport() {
    const report = reportData();
    if (!report) return null;
    if (!state.profile.name) {
      goHome();
      openProfileEditor();
      toast('Add your name first — it goes on the report.', true);
      return null;
    }
    if (!window.jspdf || !pdf) {
      toast('The PDF library did not load. Reload the page and try again.', true);
      return null;
    }
    report.letterhead = await loadLetterhead();
    try {
      const doc = pdf.buildReport({ jsPDF: window.jspdf.jsPDF, autoTable: window.autoTable }, report);
      return { doc: doc, name: pdf.fileName(report), label: pdf.periodLabel(report.kind, report.from, report.to) };
    } catch (err) {
      console.error(err);
      toast('Could not create the PDF.', true);
      return null;
    }
  }

  async function downloadPdf() {
    const made = await makeReport();
    if (!made) return;
    made.doc.save(made.name);
    toast('PDF downloaded');
  }

  function saveFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadCsv() {
    const report = reportData();
    if (!report || !pdf) return;
    saveFile(new Blob([pdf.buildCsv(report)], { type: 'text/csv;charset=utf-8' }), pdf.fileName(report, 'csv'));
    toast('CSV downloaded');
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
    const made = await makeReport();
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
        const text = [entry.company, entry.type, entry.description].join('\n').toLowerCase();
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
      $('searchCount').textContent =
        plural(hits.length, 'entry', 'entries') + ' on ' + plural(days, 'day', 'days') +
        (hits.length > MAX_HITS ? ' · showing the newest ' + MAX_HITS : '');
    }

    const nodes = hits.slice(0, MAX_HITS).map((hit) => {
      const entry = hit.entry;
      const d = parseKey(hit.key);
      const date = WEEKDAYS[d.getDay()].slice(0, 3) + ', ' + pdf.shortDate(hit.key);
      const button = el('button', { type: 'button', class: 'search-hit', 'data-key': hit.key, 'data-id': entry.id }, [
        el('span', { class: 'hit-date', text: date + (entry.type ? ' · ' + entry.type : '') }),
        el('span', { class: 'hit-company', text: entry.company }),
        entry.description ? el('span', { class: 'hit-desc', text: entry.description }) : null
      ]);
      return el('li', {}, [button]);
    });
    $('searchList').replaceChildren.apply($('searchList'), nodes);
  }

  function openHit(key, id) {
    selectDate(key);
    ui.highlightId = id;
    showEntryPage(id);
    renderDay();
    const card = $('entries').querySelector('[data-id="' + CSS.escape(id) + '"]');
    if (!card) return;
    card.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    const edit = card.querySelector('[data-action="edit"]');
    if (edit) edit.focus({ preventScroll: true });
  }

  function searchFor(text) {
    $('searchInput').value = text;
    renderSearch();
    $('search').scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // ---- Suggestions for the company and type boxes ------------------------

  // Companies already used (most recent first), and the standard types followed by any others used.
  const suggestions = { company: [], type: TYPES.slice() };
  let suggestCount = 0;

  function renderSuggestions() {
    const used = { company: new Map(), type: new Map() };
    TYPES.forEach((type) => used.type.set(type.toLowerCase(), type));
    Object.keys(state.entries).sort().reverse().forEach((key) => {
      state.entries[key].slice().reverse().forEach((entry) => {
        Object.keys(used).forEach((field) => {
          const id = entry[field] && entry[field].toLowerCase();
          if (id && !used[field].has(id)) used[field].set(id, entry[field]);
        });
      });
    });
    Object.keys(used).forEach((field) => {
      suggestions[field] = Array.from(used[field].values());
      document.querySelectorAll('.suggest-toggle[data-field="' + field + '"]').forEach((button) => {
        button.hidden = !suggestions[field].length;
        button.parentNode.classList.toggle('has-toggle', suggestions[field].length > 0);
      });
    });
  }

  // "reel" becomes "Reel": a type already known keeps the spelling it was first given.
  function canonicalType(value) {
    const typed = cleanType(value);
    const known = suggestions.type.find((type) => type.toLowerCase() === typed.toLowerCase());
    return known || typed;
  }

  // Names containing what has been typed (those starting with it first), minus an exact match.
  function suggestionsFor(field, text) {
    const typed = text.trim().toLowerCase();
    const found = suggestions[field].filter((value) => {
      const lower = value.toLowerCase();
      return lower !== typed && (!typed || lower.includes(typed));
    });
    if (typed) found.sort((a, b) => (a.toLowerCase().startsWith(typed) ? 0 : 1) - (b.toLowerCase().startsWith(typed) ? 0 : 1));
    return found.slice(0, MAX_SUGGESTIONS[field]);
  }

  // Turns a text box into one with a drop-down list of choices that still accepts anything typed.
  // The type box behaves like a menu and opens when pressed; the company box opens as you type.
  function attachSuggest(input, field) {
    const opensOnPress = field === 'type';
    const what = field === 'type' ? 'types' : 'earlier companies';
    const listId = 'suggest-' + (++suggestCount);
    const wrap = el('span', { class: 'suggest' });
    const list = el('span', { class: 'suggest-list', role: 'listbox', id: listId, 'aria-label': field === 'type' ? 'Types' : 'Earlier companies', hidden: '' });
    const toggle = el('button', { type: 'button', class: 'suggest-toggle', tabindex: '-1', 'data-field': field, 'aria-label': 'Show ' + what, html: ICONS.chevron });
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

    // Typing narrows the list, and closes it once nothing else matches so it never sits over the
    // Save button. An empty company box shows nothing until its arrow is pressed.
    input.addEventListener('input', () => {
      if (input.value.trim()) open(false);
      else if (opensOnPress) open(true);
      else close();
    });
    if (opensOnPress) {
      input.addEventListener('focus', () => open(true));
      input.addEventListener('click', () => { if (list.hidden) open(true); });
    }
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
        event.preventDefault(); // pick the choice instead of saving the form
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
      const wasOpen = !list.hidden;
      input.focus();
      if (wasOpen) close();
      else open(true);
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

  // ---- Monthly summary bar ------------------------------------------------

  function renderSummary() {
    const prefix = ui.viewYear + '-' + pad(ui.viewMonth + 1) + '-';
    const byCompany = new Map();
    const byType = {};
    let entries = 0;
    let days = 0;
    Object.keys(state.entries).forEach((key) => {
      if (!key.startsWith(prefix) || !state.entries[key].length) return;
      days++;
      state.entries[key].forEach((entry) => {
        entries++;
        if (entry.type) byType[entry.type] = (byType[entry.type] || 0) + 1;
        const id = entry.company.toLowerCase();
        const row = byCompany.get(id) || { name: entry.company, entries: 0 };
        row.entries++;
        byCompany.set(id, row);
      });
    });

    $('summaryMonth').textContent = MONTHS[ui.viewMonth] + ' ' + ui.viewYear;
    const others = Object.keys(byType).filter((type) => TYPES.indexOf(type) === -1)
      .sort((a, b) => byType[b] - byType[a] || a.localeCompare(b));
    const tiles = [['Entries', entries], ['Days', days]].concat(TYPES.concat(others).map((type) => [type, byType[type] || 0]));
    $('summaryStats').replaceChildren.apply($('summaryStats'), tiles.map((tile) =>
      el('div', { class: 'stat' }, [el('dt', { text: tile[0] }), el('dd', { text: String(tile[1]) })])));

    const open = ui.chartOpen && entries > 0;
    $('summaryToggle').disabled = !entries;
    $('summaryToggle').setAttribute('aria-expanded', String(open));
    $('summaryChart').hidden = !open;
    if (!open) return;

    const rows = Array.from(byCompany.values()).sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name));
    const shown = rows.slice(0, TOP_COMPANIES);
    const rest = rows.slice(TOP_COMPANIES);
    if (rest.length) {
      shown.push({
        name: 'Other (' + plural(rest.length, 'company', 'companies') + ')',
        entries: rest.reduce((n, row) => n + row.entries, 0),
        other: true
      });
    }
    const max = shown.reduce((n, row) => Math.max(n, row.entries), 0) || 1;

    const nodes = shown.map((row) => {
      const fill = el('span', { class: 'bar-fill' });
      fill.style.setProperty('--v', (row.entries / max).toFixed(4));
      const parts = [
        el('span', { class: 'bar-label', text: row.name }),
        el('span', { class: 'bar-track' }, [fill, el('span', { class: 'bar-value', text: String(row.entries) })])
      ];
      if (row.other) return el('li', {}, [el('div', { class: 'bar-row' }, parts)]);
      return el('li', {}, [el('button', {
        type: 'button',
        class: 'bar-row',
        'data-company': row.name,
        'aria-label': row.name + ': ' + plural(row.entries, 'entry', 'entries') + '. Search for these entries.'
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
    saveFile(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), 'job-tracker-backup_' + todayKey() + '.json');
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

  // ---- Upload a spreadsheet -----------------------------------------------

  // The dialog moves through: pick (choose or drop a file) → reading → ready (name the company)
  // → adding → done. "run" changes whenever the dialog is reset, so work still in flight for an
  // earlier file knows to stop.
  // "base" holds each row with the date as written and, when the Day column points to another
  // year, the date in that year; "items" is what will be added, with the year chosen.
  const upload = { stage: 'pick', items: [], base: [], useShift: false, file: null, sheet: 0, sheets: [], showDate: '', run: 0, toast: '' };
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, reducedMotion() ? Math.min(ms, 150) : ms));

  function sparks(count) {
    const burst = el('span', { class: 'approve-burst' });
    for (let i = 0; i < count; i++) {
      const spark = el('i');
      spark.style.setProperty('--a', (i * 360 / count) + 'deg');
      burst.appendChild(spark);
    }
    return burst;
  }

  function setUploadStage(stage) {
    upload.stage = stage;
    $('uploadCard').className = 'upload-file is-' + stage;
    $('dropZone').hidden = stage !== 'pick';
    $('uploadIntro').hidden = stage !== 'pick';
    $('uploadCard').hidden = stage === 'pick' || stage === 'done';
    $('uploadReady').hidden = stage !== 'ready' && stage !== 'adding';
    $('uploadDone').hidden = stage !== 'done';
    $('uploadActions').hidden = stage === 'done';
    $('fileRemove').hidden = stage !== 'ready';
    $('uploadClose').hidden = stage === 'adding' || stage === 'done';
    $('uploadCompany').disabled = stage === 'adding';
    $('uploadSheet').disabled = stage === 'adding';
    document.querySelectorAll('input[name="uploadYear"]').forEach((radio) => { radio.disabled = stage === 'adding'; });
    if (stage !== 'ready') $('uploadShow').hidden = true;
    $('uploadCancel').disabled = stage === 'adding';
    $('uploadSubmit').disabled = stage !== 'ready';
  }

  function resetUpload() {
    upload.run++;
    upload.items = [];
    upload.base = [];
    upload.file = null;
    upload.sheets = [];
    $('uploadSheetField').hidden = true;
    $('uploadFile').value = '';
    $('uploadCompany').value = '';
    $('uploadSubmit').textContent = 'Add entries';
    $('fileBar').style.removeProperty('--p');
    $('doneMark').querySelectorAll('.approve-burst').forEach((node) => node.remove());
    showError($('uploadError'), '');
    setUploadStage('pick');
    setDropOver(false);
  }

  function openUpload() {
    const dialog = $('uploadDialog');
    if (dialog.open) return;
    if (typeof dialog.showModal !== 'function' || !sheet) {
      toast('This browser cannot upload spreadsheets.', true);
      return;
    }
    resetUpload();
    dialog.showModal();
  }

  // Reads a file, or another sheet of the same workbook when "sheetIndex" is given.
  async function readUpload(file, sheetIndex) {
    if (!file || (upload.stage !== 'pick' && upload.stage !== 'ready')) return;
    const run = ++upload.run;
    const switching = typeof sheetIndex === 'number';
    showError($('uploadError'), '');
    $('fileName').textContent = file.name;
    $('fileMeta').textContent = switching ? 'Reading the sheet…' : 'Reading the file…';
    setUploadStage('reading');

    let found = null;
    let message = '';
    try {
      if (file.size > MAX_IMPORT_BYTES) {
        message = 'That file is too large. Spreadsheets up to 10 MB can be uploaded.';
      } else {
        // The short pause lets the reading animation be seen; small files are read in an instant.
        found = (await Promise.all([sheet.read(file, switching ? { sheet: sheetIndex } : null), pause(switching ? 300 : 750)]))[0];
      }
    } catch (err) {
      if (!err || !err.friendly) console.error(err);
      message = err && err.friendly ? err.message : 'That file could not be read. Check that it is a CSV or Excel (.xlsx) file.';
    }
    if (run !== upload.run) return; // closed, or another file chosen, in the meantime

    const items = found ? found.items.map((item) => ({
      date: item.date,
      shifted: item.shifted || item.date,
      type: cleanType(item.type),
      description: cleanText(item.title, LIMITS.description)
    })).filter((item) => item.type || item.description) : [];
    if (!message && !items.length) message = 'No entries were found in that file. A row needs a date, and a format or a title.';
    if (message) {
      if (switching && upload.items.length) {
        // The sheet chosen has nothing to add: stay on the one that was showing.
        setUploadStage('ready');
        $('uploadSheet').value = String(upload.sheet);
        showError($('uploadError'), message);
        $('uploadSheet').focus();
        return;
      }
      setUploadStage('pick');
      showError($('uploadError'), message);
      $('chooseFile').focus();
      return;
    }

    // A workbook with several sheets (tabs): say which one the entries come from, and let the
    // user pick another. Sheets with nothing to add cannot be picked.
    upload.file = file;
    upload.sheet = found.sheet;
    upload.sheets = found.sheets;
    const several = found.sheets.length > 1;
    $('uploadSheetField').hidden = !several;
    if (several) {
      const options = found.sheets.map((one, i) => el('option', {
        value: String(i),
        text: one.name + ' — ' + (one.count ? plural(one.count, 'entry', 'entries') : 'nothing to add')
      }));
      options.forEach((option, i) => { option.disabled = !found.sheets[i].count; });
      $('uploadSheet').replaceChildren.apply($('uploadSheet'), options);
      $('uploadSheet').value = String(found.sheet);
      $('uploadSheetNote').textContent = 'This workbook has ' + found.sheets.length + ' sheets. Only the one chosen here is added.';
    }

    upload.base = items;
    upload.useShift = false;
    renderYearChoice(found);
    useUploadDates();

    const left = [];
    if (found.blank) left.push(plural(found.blank, 'row', 'rows') + ' with no format or title');
    if (found.undated) left.push(plural(found.undated, 'row', 'rows') + ' with a date that could not be read');
    $('uploadSkipped').textContent = 'Left out: ' + left.join(', ') + '.';
    $('uploadSkipped').hidden = !left.length;
    $('uploadDayNote').textContent = found.dayMismatch
      ? 'The Day column disagrees with ' + plural(found.dayMismatch, 'date', 'dates') + '. The Date column is used.'
      : '';
    $('uploadDayNote').hidden = !found.dayMismatch;
    if (found.guessed) {
      // Column 0 is A, 26 is AA.
      const letter = (index) => (index >= 26 ? String.fromCharCode(64 + Math.floor(index / 26)) : '') + String.fromCharCode(65 + (index % 26));
      const parts = [['date', 'Date'], ['day', 'Day'], ['type', 'Format'], ['title', 'Title']]
        .filter((pair) => found.guessed[pair[0]] >= 0)
        .map((pair) => letter(found.guessed[pair[0]]) + ' is ' + pair[1]);
      $('uploadGuess').textContent = 'This sheet has no heading row, so its columns were read by what is in them: ' + parts.join(', ') + '.';
    }
    $('uploadGuess').hidden = !found.guessed;

    setUploadStage('ready');
    if (switching) $('uploadSheet').focus();
    else $('uploadCompany').focus();
  }

  // The years a list of dates falls in: "2027", or "2026–2027".
  function yearsOf(keys) {
    const years = keys.map((key) => key.slice(0, 4)).sort();
    return years[0] === years[years.length - 1] ? years[0] : years[0] + '–' + years[years.length - 1];
  }

  // When the sheet's Day column fits the dates a year later (or earlier), the dates are probably
  // in the wrong year: show what does not match and let the person choose.
  function renderYearChoice(found) {
    const hint = found.yearHint;
    $('uploadYear').hidden = !hint;
    document.querySelector('input[name="uploadYear"][value="keep"]').checked = true;
    if (!hint) return;
    const name = (day) => day.charAt(0).toUpperCase() + day.slice(1);
    const written = yearsOf(upload.base.map((item) => item.date));
    const other = yearsOf(upload.base.map((item) => item.shifted));
    const example = hint.example;
    $('uploadYearText').textContent = 'The Day column does not match the dates. ' + pdf.shortDate(example.date) + ' was a ' +
      name(example.actual) + ', but the sheet says ' + name(example.written) + '. ' +
      (hint.matches === hint.checked ? 'All ' + hint.checked + ' days match ' : hint.matches + ' of ' + hint.checked + ' days match ') + other + '.';
    $('uploadYearKeep').textContent = 'Keep ' + written + ' (Date column)';
    $('uploadYearShift').textContent = 'Use ' + other + ' (Day column)';
  }

  // Shows the entries that will be added, in the year chosen.
  function useUploadDates() {
    const items = upload.base.map((item) => ({
      date: upload.useShift ? item.shifted : item.date,
      type: item.type,
      description: item.description
    }));
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)); // rows of one day keep their order
    upload.items = items;
    const days = new Set(items.map((item) => item.date)).size;
    $('fileMeta').textContent = plural(items.length, 'entry', 'entries') + ' on ' + plural(days, 'day', 'days') +
      ' · ' + pdf.periodLabel('custom', items[0].date, items[items.length - 1].date);
    $('uploadSubmit').textContent = 'Add ' + plural(items.length, 'entry', 'entries');

    const rows = items.slice(0, MAX_PREVIEW).map((item, i) => {
      const d = parseKey(item.date);
      return el('li', { style: '--i:' + Math.min(i, 8) }, [
        el('span', { class: 'preview-date', text: WEEKDAYS[d.getDay()].slice(0, 3) + ', ' + pdf.shortDate(item.date) }),
        item.type ? el('span', { class: 'tag', text: item.type }) : null,
        item.description ? el('span', { class: 'preview-title', text: item.description }) : null
      ]);
    });
    if (items.length > MAX_PREVIEW) rows.push(el('li', { class: 'preview-more', text: 'and ' + (items.length - MAX_PREVIEW) + ' more' }));
    $('uploadPreview').replaceChildren.apply($('uploadPreview'), rows);
  }

  // The bar fills and the count climbs while the entries go in.
  function countUp(total) {
    return new Promise((resolve) => {
      if (reducedMotion()) {
        resolve();
        return;
      }
      const length = Math.min(1700, 700 + total * 45);
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / length);
        const eased = 1 - Math.pow(1 - t, 3);
        $('fileBar').style.setProperty('--p', eased.toFixed(3));
        $('fileMeta').textContent = 'Adding ' + Math.max(1, Math.round(eased * total)) + ' of ' + total + '…';
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  // Which rows of the file are new. A row that is already saved word for word (same day, company,
  // type and description) is left out, so uploading a file twice changes nothing. Rows are
  // counted, not just matched: two identical rows on one day are two entries, and only as many
  // as are already saved are left out. Returns { fresh: [items], skipped }.
  function planUpload(company) {
    const keyOf = (type, description) => company.toLowerCase() + '\n' + type.toLowerCase() + '\n' + description;
    const saved = new Map(); // day → Map(key → how many are already saved)
    const fresh = [];
    let skipped = 0;
    upload.items.forEach((item) => {
      if (!saved.has(item.date)) {
        const counts = new Map();
        (state.entries[item.date] || []).forEach((entry) => {
          if (entry.company.toLowerCase() !== company.toLowerCase()) return;
          const key = keyOf(entry.type, entry.description);
          counts.set(key, (counts.get(key) || 0) + 1);
        });
        saved.set(item.date, counts);
      }
      const counts = saved.get(item.date);
      const key = keyOf(item.type, item.description);
      if (counts.get(key)) {
        counts.set(key, counts.get(key) - 1);
        skipped++;
      } else {
        fresh.push(item);
      }
    });
    return { fresh: fresh, skipped: skipped };
  }

  // Adds the new rows after the entries already on each day; nothing saved is changed.
  // Returns { added, first, last, days }, or null if the browser would not save.
  function commitUpload(company, fresh) {
    const types = new Map(suggestions.type.map((type) => [type.toLowerCase(), type]));
    const before = new Map(); // each changed day as it was, to put back if saving fails
    const stamp = Date.now();
    let first = null;
    let last = null;

    fresh.forEach((item, i) => {
      const lowerType = item.type.toLowerCase();
      if (item.type && !types.has(lowerType)) types.set(lowerType, item.type);
      if (!before.has(item.date)) before.set(item.date, state.entries[item.date]);
      state.entries[item.date] = (state.entries[item.date] || []).concat([{
        id: uid(),
        company: company,
        description: item.description,
        type: item.type ? types.get(lowerType) : '',
        createdAt: stamp + i,
        updatedAt: stamp + i
      }]);
      if (!first || item.date < first) first = item.date;
      if (!last || item.date > last) last = item.date;
    });

    if (!save()) {
      before.forEach((list, key) => {
        if (list) state.entries[key] = list;
        else delete state.entries[key];
      });
      return null;
    }
    return { added: fresh.length, first: first, last: last, days: before.size };
  }

  async function addUpload(event) {
    event.preventDefault();
    if (upload.stage !== 'ready') return;
    const company = cleanText($('uploadCompany').value, LIMITS.company).replace(/\n/g, ' ');
    if (!company) {
      showError($('uploadError'), 'Enter the company this sheet is for.');
      $('uploadCompany').focus();
      return;
    }
    showError($('uploadError'), '');
    $('uploadShow').hidden = true;
    syncFromStorage(); // check against what is saved now, not what this window read earlier
    const plan = planUpload(company);
    if (!plan.fresh.length) {
      // Nothing to add: say so here, and where they are, so another sheet or company can be
      // chosen, or the saved entries looked at.
      const sheets = upload.sheets.filter((one) => one.count).length;
      const first = upload.items[0].date;
      const last = upload.items[upload.items.length - 1].date;
      const where = first === last ? 'on ' + pdf.shortDate(first) : 'on ' + pdf.periodLabel('custom', first, last);
      showError($('uploadError'), 'Nothing new — ' + (plan.skipped === 1 ? 'this entry is' : 'all ' + plan.skipped + ' entries on this sheet are') +
        ' already saved for ' + company + ', ' + where + '.' + (sheets > 1 ? ' Choose another sheet above to add its entries.' : ''));
      upload.showDate = first;
      $('uploadShow').textContent = 'Go to ' + pdf.shortDate(first);
      $('uploadShow').hidden = false;
      (sheets > 1 ? $('uploadSheet') : $('uploadCompany')).focus();
      return;
    }
    const run = upload.run;
    setUploadStage('adding');
    await countUp(plan.fresh.length);
    if (run !== upload.run) return;

    if (syncFromStorage()) {
      // Another window saved during the animation: plan again against its data.
      const again = planUpload(company);
      plan.fresh = again.fresh;
      plan.skipped = again.skipped;
      if (!plan.fresh.length) {
        setUploadStage('ready');
        showError($('uploadError'), 'Nothing new — another window of Job Tracker has just saved these entries for ' + company + '.');
        return;
      }
    }
    const outcome = commitUpload(company, plan.fresh);
    if (!outcome) {
      setUploadStage('ready');
      showError($('uploadError'), 'Could not save — browser storage is full or blocked.');
      return;
    }

    // Show the result behind the dialog: the first day that gained an entry.
    ui.editingId = null;
    ui.confirmDeleteId = null;
    goHome();
    selectDate(outcome.first);
    renderBackup();
    renderSearch();
    renderSuggestions();
    const already = plan.skipped ? plan.skipped + ' already saved' : '';
    const where = outcome.days === 1
      ? 'on ' + pdf.shortDate(outcome.first)
      : 'on ' + outcome.days + ' days, ' + pdf.periodLabel('custom', outcome.first, outcome.last);
    upload.toast = 'Added ' + plural(outcome.added, 'entry', 'entries') + ' for ' + company + ' ' + where + (already ? ' · ' + already : '');
    $('doneTitle').textContent = plural(outcome.added, 'entry', 'entries') + ' added';
    $('doneNote').textContent = 'For ' + company + ', ' + where + (already ? ' · ' + already : '');
    setUploadStage('done');
    if (!reducedMotion()) $('doneMark').appendChild(sparks(12));
    await pause(2300);
    if (run === upload.run) $('uploadDialog').close();
  }

  // ---- Dragging a file onto the page
  // Over the open dialog the drop area lights up; anywhere else a veil covers the page.
  let dragDepth = 0;

  const dragsFiles = (event) => Boolean(event.dataTransfer) && Array.from(event.dataTransfer.types || []).indexOf('Files') !== -1;
  const canDropFile = () => !$('importDialog').open && (!$('uploadDialog').open || upload.stage === 'pick' || upload.stage === 'ready');

  function setDropOver(on) {
    const inDialog = $('uploadDialog').open;
    const active = on && canDropFile();
    $('dropZone').classList.toggle('is-over', active && inDialog);
    $('uploadCard').classList.toggle('is-over', active && inDialog);
    $('dropTitle').textContent = active && inDialog ? 'Drop it here' : 'Drag a file here';
    $('dropVeil').classList.toggle('is-on', active && !inDialog);
  }

  window.addEventListener('dragenter', (event) => {
    if (!dragsFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    setDropOver(true);
  });
  window.addEventListener('dragover', (event) => {
    if (!dragsFiles(event)) return;
    event.preventDefault(); // without this the browser opens the file instead
    event.dataTransfer.dropEffect = canDropFile() ? 'copy' : 'none';
  });
  window.addEventListener('dragleave', (event) => {
    if (!dragsFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) setDropOver(false);
  });
  window.addEventListener('drop', (event) => {
    if (!dragsFiles(event)) return;
    event.preventDefault();
    const ok = canDropFile();
    dragDepth = 0;
    setDropOver(false);
    const file = event.dataTransfer.files && event.dataTransfer.files[0];
    if (!file || !ok) return;
    openUpload();
    if ($('uploadDialog').open) readUpload(file);
  });

  $('uploadOpen').addEventListener('click', openUpload);
  $('chooseFile').addEventListener('click', () => $('uploadFile').click());
  $('uploadFile').addEventListener('change', () => {
    const file = $('uploadFile').files && $('uploadFile').files[0];
    $('uploadFile').value = '';
    readUpload(file);
  });
  document.querySelectorAll('input[name="uploadYear"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      upload.useShift = document.querySelector('input[name="uploadYear"]:checked').value === 'shift';
      showError($('uploadError'), '');
      $('uploadShow').hidden = true;
      useUploadDates();
    });
  });
  $('uploadShow').addEventListener('click', () => {
    const date = upload.showDate;
    $('uploadDialog').close();
    goHome();
    selectDate(date);
  });
  $('uploadSheet').addEventListener('change', () => {
    if (upload.file) readUpload(upload.file, Number($('uploadSheet').value));
  });
  $('fileRemove').addEventListener('click', () => {
    resetUpload();
    $('chooseFile').focus();
  });
  $('uploadCancel').addEventListener('click', () => $('uploadDialog').close());
  $('uploadClose').addEventListener('click', () => $('uploadDialog').close());
  $('uploadForm').addEventListener('submit', addUpload);
  $('uploadDialog').addEventListener('cancel', (event) => {
    if (upload.stage === 'adding') event.preventDefault(); // Esc waits until the entries are in
  });
  $('uploadDialog').addEventListener('close', () => {
    upload.run++;
    if (upload.toast) toast(upload.toast);
    upload.toast = '';
  });
  attachSuggest($('uploadCompany'), 'company');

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

  window.addEventListener('hashchange', () => showPage(true));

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

  $('summaryToggle').addEventListener('click', () => {
    ui.chartOpen = !ui.chartOpen;
    renderSummary();
  });
  $('summaryBars').addEventListener('click', (event) => {
    const row = event.target.closest('button.bar-row');
    if (row) searchFor(row.getAttribute('data-company'));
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
  attachSuggest($('typeInput'), 'type');
  $('addForm').addEventListener('submit', addEntry);
  $('entries').addEventListener('click', onEntriesClick);
  $('entries').addEventListener('submit', onEntriesSubmit);
  $('entries').addEventListener('change', onApproveChange);
  $('pagerButtons').addEventListener('click', onPagerClick);
  // A date left half typed is dropped when the box is left, so the picker next opens on the saved one.
  $('entries').addEventListener('focusout', (event) => {
    const input = event.target;
    if (!input.classList || !input.classList.contains('updt-input')) return;
    const entry = (state.entries[ui.selected] || []).find((found) => found.id === input.closest('[data-id]').getAttribute('data-id'));
    const saved = (entry && entry.uploadDate) || '';
    if (input.value !== saved) input.value = saved;
  });
  $('entries').addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.classList.contains('updt-input')) {
      event.preventDefault();
      openDatePicker(event.target);
      return;
    }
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
  document.querySelectorAll('input[name="view"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const first = ui.entryPage * PAGE_SIZE[ui.view]; // stay on the entries that were showing
      ui.view = radio.value === 'list' ? 'list' : 'cards';
      ui.entryPage = Math.floor(first / PAGE_SIZE[ui.view]);
      try { localStorage.setItem(VIEW_KEY, ui.view); } catch (err) { /* applies for this visit */ }
      ui.newId = null;
      renderDay();
    });
  });

  document.querySelectorAll('input[name="sort"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      ui.sort = radio.value === 'company' ? 'company' : 'added';
      try { localStorage.setItem(SORT_KEY, ui.sort); } catch (err) { /* applies for this visit */ }
      ui.entryPage = 0;
      ui.newId = null;
      ui.highlightId = null;
      renderDay();
      if ($('entries').firstElementChild) $('entries').firstElementChild.classList.add('is-turning');
    });
  });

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

  document.querySelectorAll('input[name="range"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      ui.exportMode = radio.value;
      renderExport();
    });
  });
  $('exportDate').addEventListener('change', () => {
    if (isDateKey($('exportDate').value)) selectDate($('exportDate').value);
    else renderExport();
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
  $('exportCompany').addEventListener('change', () => {
    ui.exportCompany = $('exportCompany').value;
    renderExport();
  });
  $('downloadPdf').addEventListener('click', downloadPdf);
  $('downloadCsv').addEventListener('click', downloadCsv);
  // Fetch the letterhead ahead of time, so sharing a PDF can start the moment the button is pressed.
  window.addEventListener('load', () => setTimeout(loadLetterhead, 1200));
  $('sharePdf').hidden = !canShareFiles();
  $('sharePdf').addEventListener('click', sharePdf);

  // ---- Reset: clear everything this app keeps in the browser
  const CLEARED_KEY = 'jobTracker:cleared';

  function openReset() {
    const dialog = $('resetDialog');
    const count = countEntries(state.entries);
    const parts = [];
    parts.push(count.total ? plural(count.total, 'entry', 'entries') + ' on ' + plural(count.days, 'day', 'days') : 'any entries');
    if (state.profile.name) parts.push('the profile of ' + state.profile.name);
    parts.push('your settings for the theme, the view and the report columns');
    $('resetSummary').textContent = 'This deletes ' + parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] + ' from this browser.';
    $('resetBackup').hidden = !count.total && !state.profile.name;
    if (typeof dialog.showModal !== 'function') {
      toast('This browser cannot show the confirmation. Clear the site data in its settings instead.', true);
      return;
    }
    dialog.returnValue = '';
    dialog.showModal();
  }

  // Removes every key this app saved, then loads the page afresh, as on a first visit.
  function resetAll() {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.indexOf('jobTracker:') === 0) keys.push(key);
      }
      keys.forEach((key) => localStorage.removeItem(key));
    } catch (err) {
      toast('Could not clear the data — browser storage is blocked.', true);
      return;
    }
    try { sessionStorage.setItem(CLEARED_KEY, '1'); } catch (err) { /* the page still reloads empty */ }
    location.replace(location.pathname + location.search);
  }

  $('resetOpen').addEventListener('click', openReset);
  $('resetBackup').addEventListener('click', exportJson);
  $('resetDialog').addEventListener('close', () => {
    if ($('resetDialog').returnValue === 'reset') resetAll();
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
  // Another window or tab of the app may have saved since this one last read the data. Browsers
  // tell open tabs when that happens, but a tab paused in the background, or kept in the back /
  // forward cache, can miss the notice. So the data is read again whenever the window comes
  // back into use, and just before an upload, so a window holding old data never saves it over
  // newer data. Returns true if it changed.
  function syncFromStorage() {
    let raw;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (err) {
      return false;
    }
    if (raw === savedRaw) return false;
    state = loadState();
    ui.editingId = null;
    ui.confirmDeleteId = null;
    renderAll();
    return true;
  }

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) syncFromStorage();
  });
  window.addEventListener('focus', syncFromStorage);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) syncFromStorage();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    syncFromStorage();
    renderCalendar();
    if (!ui.editingId) renderDay();
    renderExport(); // "yesterday" moves on at midnight
    if (!$('profileView').hidden) $('greetingText').textContent = greeting();
  });

  renderAll();
  showPage(false);
  try {
    if (sessionStorage.getItem(CLEARED_KEY)) {
      sessionStorage.removeItem(CLEARED_KEY);
      toast('All data cleared. Job Tracker is empty again.');
    }
  } catch (err) { /* no note to show */ }
})();
