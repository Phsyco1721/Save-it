# SAVE IT

Build your savings, one number at a time. A 365-day savings challenge (Rs. 1 to Rs. 365, total Rs. 66,795)
that installs on Android as a Progressive Web App and works offline.

## Files

- `index.html` - the page structure
- `style.css` - the design
- `core.js` - the savings rules (random pick, deposits, leftover matching, deletion, totals)
- `app.js` - the screens, saving to the phone, backup, restore, reset, update notice
- `manifest.webmanifest` - tells Android the app name, icons and standalone display
- `sw.js` - the service worker that stores the app for offline use
- `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` - app icons

All paths are relative, so the app works under any GitHub Pages repository name.

## Your data

Savings records are stored in the browser on your phone (localStorage). They are not in the cloud.
Clearing browser data, uninstalling the app or changing phones erases them. Use the Backup tab regularly.

## Releasing an update

1. Upload the changed files to GitHub.
2. In `sw.js`, change `CACHE_VERSION` (for example `save-it-v1` to `save-it-v2`).
3. Open the app twice while online. A "new version is ready" bar appears; tap Reload.

Your savings data is not affected by updates.
