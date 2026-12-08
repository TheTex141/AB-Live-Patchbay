/* AB LIVE Patchbay — hosted settings.
   databaseURL: Firebase Realtime Database URL. Leave empty to run without a database
                (the page then uses the local server — node server.js — or, failing that, this browser only).
   root:        branch of the database that holds the controllers.
   feedURL:     the Cloudflare Worker that serves each controller's vMix feed (worker/README.md).
                vMix reads <feedURL>/c/<controller id>/output.json */
window.CB_CONFIG = {
  databaseURL: 'https://ab-live-timesheets-default-rtdb.europe-west1.firebasedatabase.app',
  root: 'patchbay',
  feedURL: 'https://ablive-patchbay-feed.rexbloch.workers.dev',
};
