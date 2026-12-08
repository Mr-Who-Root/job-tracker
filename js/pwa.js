/* Job Tracker — offline support and the "Install the app" button. */
(function () {
  'use strict';

  // Service workers need https (or localhost while developing).
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* the app works without it, just not offline */ });
    });
  }

  // Browsers that can install the app announce it with this event; the panel stays hidden everywhere else.
  var installPrompt = null;
  var panel = function () { return document.getElementById('installPanel'); };

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    installPrompt = event;
    if (panel()) panel().hidden = false;
  });

  window.addEventListener('appinstalled', function () {
    installPrompt = null;
    if (panel()) panel().hidden = true;
  });

  var button = document.getElementById('installButton');
  if (button) {
    button.addEventListener('click', function () {
      if (!installPrompt) return;
      var prompt = installPrompt;
      installPrompt = null; // a prompt can only be used once
      prompt.prompt();
      Promise.resolve(prompt.userChoice).then(function () {
        if (panel()) panel().hidden = true;
      });
    });
  }
})();
