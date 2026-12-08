# Job Tracker

**Live app:** <https://mr-who-root.github.io/job-tracker/> · **Guide:** <https://mr-who-root.github.io/job-tracker/help.html>

A single-page daily work log. Pick a date on the calendar, record the companies you worked with and what was done, then export the log as a PDF report.

It is a static site with no build step and no server: open `index.html`, or host the folder anywhere (GitHub Pages works as-is).

## Features

- **Profile** — your name and designation, shown in the header and printed on every report.
- **Calendar** — tap a date to see and add entries for that day; days with entries are marked with a dot.
- **Entries** — company name, description, contact person, hours and a done/pending status, with save, edit and delete. Add as many per day as you need. Company and contact names you have used before are suggested as you type.
- **Cards or list** — show a day's entries as coloured cards or as a table.
- **Search** — find entries by company, description, contact or status across every date.
- **Monthly summary** — entries, hours, pending work and days worked for the month on screen, with a bar chart by company.
- **PDF export** — for the selected day, its week (Sunday–Saturday), its month, or a custom date range. Choose which columns to include (description, contact, hours, status). On devices that support it, the PDF can be shared straight to another app.
- **JSON backup** — export everything to a file and import it in another browser or on another computer. Importing can merge with or replace what is already there.
- **Installable and offline** — a web app manifest and service worker let it be installed to a phone or desktop and used without a connection.
- **Light and dark mode** — follows the system setting until you use the switch in the top bar.
- **How to use** — an illustrated guide to every feature, opened from the top bar (`help.html`).

## Where the data lives

Everything is stored in the browser's `localStorage` on the device you are using. Nothing is uploaded. Clearing the browser's site data removes it, so export a JSON backup for anything you want to keep or move.

## Notes

- PDF text uses the standard PDF fonts, which cover Latin characters. Emoji and non-Latin scripts are printed as `?` in the PDF (they display normally in the app).
- To run it locally with a server: `python3 -m http.server` in this folder, then open <http://localhost:8000>. Offline support needs `https` or `localhost`; it is not available when the page is opened straight from a file.
- When adding a file the app needs offline, list it in `CORE` in `sw.js`.
- After changing a stylesheet or script, raise the `?v=` number on its `<link>`/`<script>` tags in `index.html` and `help.html`. Browsers keep these files for ten minutes, and the new number makes them fetch the new version straight away.

## Third-party files

- [jsPDF](https://github.com/parallax/jsPDF) and [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) in `vendor/` (MIT).
- [Outfit](https://github.com/Outfitio/Outfit-Fonts) typeface in `assets/fonts/` (SIL Open Font License, see `assets/fonts/OFL.txt`).
