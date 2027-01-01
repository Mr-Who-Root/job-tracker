# Job Tracker

**Live app:** <https://mr-who-root.github.io/job-tracker/> · **Guide:** <https://mr-who-root.github.io/job-tracker/help.html>

A single-page daily work log. Pick a date on the calendar, record the companies you worked with and what was done, then export the log as a PDF report.

It is a static site with no build step and no server: open `index.html`, or host the folder anywhere (GitHub Pages works as-is).

## Features

- **Profile** — your name and designation, shown in the header and printed on every report.
- **Monthly summary bar** — at the top of the page: entries, days and a count per type for the month on screen, with an optional bar chart by company.
- **Calendar** — tap a date to see and add entries for that day; days with entries are marked with a dot. Press the year to jump to another one.
- **Entries** — company name, type and description, with save, edit and delete. Add as many per day as you need. The type is picked from a list (Post, Reel, Carousel, UGC Video) or typed in; typed-in types are remembered. Companies you have used before are suggested as you type.
- **Upload a spreadsheet** — the Upload button in the top bar (or dragging a file onto the page) adds entries from a CSV or Excel `.xlsx` file. The sheet's Date, Format and Title columns become each entry's day, type and description; the company is asked for once per file.
- **Cards or list** — show a day's entries as coloured cards or as a table. Long days are split into pages: five cards or ten rows at a time.
- **Approved** — a tick on every entry, in both views (the card button reads "Approve" until it is ticked), with a count of how many of the day's entries are approved.
- **Search** — find entries by company, type or description across every date.
- **Upload date** — a date on every entry, set from the card or the list with the browser's date picker.
- **Settings page** — opened from the gear in the top bar (`#settings`). It holds report export, backup, install and a reset that clears every `jobTracker:` key from the browser.
- **PDF and CSV export** — for a chosen day, yesterday, a week (Sunday–Saturday), a month, or a custom date range, for every company or just one. The PDF is laid out on the letterhead in `assets/letterhead/` and opens with each type and its count, then a table of the entries. Choose the columns: date, description and type to begin with, and company, upload date and approved if wanted. Files are named after the company and the date. On devices that support it, the PDF can be shared straight to another app.
- **JSON backup** — export everything to a file and import it in another browser or on another computer. Importing can merge with or replace what is already there.
- **Installable and offline** — a web app manifest and service worker let it be installed to a phone or desktop and used without a connection.
- **Light and dark mode** — follows the system setting until you use the switch in the top bar.
- **How to use** — an illustrated guide to every feature, opened from the top bar (`help.html`).

## Where the data lives

Everything is stored in the browser's `localStorage` on the device you are using. Nothing is uploaded. Clearing the browser's site data removes it, so export a JSON backup for anything you want to keep or move.

## Notes

- The standard entry types are the `TYPES` list at the top of `js/app.js`. Types a user types in are not stored separately; they are collected from the saved entries.
- Spreadsheets are read by `js/sheet.js`, in the browser and without a library: an `.xlsx` file is unpacked with the browser's own `DecompressionStream`. The column headings it looks for are the `HEADINGS` list at the top of that file. A workbook with several sheets shows a Sheet picker; it starts on the sheet that was open when the file was saved. An optional Day column is checked against the dates: it settles day/month order, and when the days fit the dates a year off, the upload offers that year. Old `.xls` files are not supported.
- The number of entries on a page is `PAGE_SIZE` at the top of `js/app.js`.
- Entry colours follow the company: on each day, every company takes the next of the five colours in the order it first appears, so one company's entries always match. The day can be sorted by the order entries were added or by company (`jobTracker:sort`).
- Entries made with an earlier version may carry `contact`, `hours` and `status` values. The app no longer shows or edits them, but keeps them in storage and in JSON backups rather than deleting them.
- PDF text uses the standard PDF fonts, which cover Latin characters. Emoji and non-Latin scripts are printed as `?` in the PDF (they display normally in the app).
- To run it locally with a server: `python3 -m http.server` in this folder, then open <http://localhost:8000>. Offline support needs `https` or `localhost`; it is not available when the page is opened straight from a file.
- When adding a file the app needs offline, list it in `CORE` in `sw.js`.
- After changing a stylesheet or script, raise the `?v=` number on its `<link>`/`<script>` tags in `index.html` and `help.html`. Browsers keep these files for ten minutes, and the new number makes them fetch the new version straight away.

## Third-party files

- [jsPDF](https://github.com/parallax/jsPDF) and [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) in `vendor/` (MIT).
- [Outfit](https://github.com/Outfitio/Outfit-Fonts) typeface in `assets/fonts/` (SIL Open Font License, see `assets/fonts/OFL.txt`).
