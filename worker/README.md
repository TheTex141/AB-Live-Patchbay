# Patchbay vMix feed Worker (Cloudflare)

Firebase always returns columns in alphabetical order and Patchbay keeps each feed as a JSON string. This Worker gives vMix (and AutoLink) each controller's feed as flat rows, with the exact column names, in the controller's order.

- **vMix URL:** `https://ablive-patchbay-feed.rexbloch.workers.dev/c/<controller id>/output.json` (each controller's **vMix link** tab shows its URL)
- **Set up:** Cloudflare → Workers & Pages → Create → Worker → name it `ablive-patchbay-feed` → **Edit code**, paste in `feed-worker.js`, **Deploy**. It has no settings or secrets.
- If you name it differently, update `feedURL` in `public/config.js`.
