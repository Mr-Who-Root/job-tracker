/* Job Tracker — offline support and the "Install the app" section in Settings. */
(function () {
  'use strict';

  // Service workers need https (or localhost while developing).
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* the app works without it, just not offline */ });
    });
  }

  var button = document.getElementById('installButton');
  var hint = document.getElementById('installHint');
  var done = document.getElementById('installDone');
  if (!button) return; // pages without the install section only need the service worker

  // Browsers that can install the app announce it with an event; others install from their own menu.
  var installPrompt = null;
  var installed = false;

  function isInstalled() {
    return installed || navigator.standalone === true ||
      Boolean(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  }

  function refresh() {
    var standalone = isInstalled();
    button.hidden = standalone || !installPrompt;
    hint.hidden = standalone || Boolean(installPrompt);
    done.hidden = !standalone;
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    installPrompt = event;
    refresh();
  });

  window.addEventListener('appinstalled', function () {
    installPrompt = null;
    installed = true;
    refresh();
  });

  button.addEventListener('click', function () {
    if (!installPrompt) return;
    var prompt = installPrompt;
    installPrompt = null; // a prompt can only be used once
    prompt.prompt();
    Promise.resolve(prompt.userChoice).then(refresh);
  });

  refresh();
})();
