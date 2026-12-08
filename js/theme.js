/*
 * Job Tracker — light/dark theme, shared by every page.
 * Loaded in <head> without defer so the theme is applied before first paint.
 */
(function () {
  'use strict';

  var KEY = 'jobTracker:theme';
  var root = document.documentElement;

  function stored() {
    try {
      var theme = localStorage.getItem(KEY);
      return theme === 'light' || theme === 'dark' ? theme : null;
    } catch (err) {
      return null;
    }
  }

  function system() {
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function apply(theme) {
    root.dataset.theme = theme;
    var toggle = document.getElementById('themeToggle');
    if (toggle) toggle.setAttribute('aria-checked', String(theme === 'dark'));
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#111110' : '#ECEAE1');
  }

  apply(stored() || system());

  document.addEventListener('DOMContentLoaded', function () {
    apply(root.dataset.theme);
    var toggle = document.getElementById('themeToggle');
    if (!toggle) return;
    toggle.addEventListener('click', function () {
      var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch (err) { /* still applies for this visit */ }
      apply(next);
    });
  });

  // Follow other tabs, and the system setting until a choice has been made.
  window.addEventListener('storage', function (event) {
    if (event.key === KEY) apply(stored() || system());
  });
  if (window.matchMedia) {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
      if (!stored()) apply(system());
    });
  }
})();
