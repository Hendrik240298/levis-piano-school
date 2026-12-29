# Working on Levi's Piano School

Start with [README.md](README.md). The public app is a single, self-contained HTML file built from `src/` into `dist/index.html`.

- Edit `src/core.js` for MIDI parsing, score timing, practice matching and progress rules; `src/score.js` for notation; `src/ui.js` for browser interaction; `src/app.js` for the hosted-only features (login, catalogue, feedback); `src/styles.css` and `src/index.html` for the interface.
- Do not edit `dist/index.html` by hand. Run `npm run build` after source changes and include the rebuilt file.
- Run `npm test` (build plus Node tests) before committing. Keep fixtures synthetic and avoid adding user files, MIDI songs without redistribution rights, secrets or external network assets.
- Keep Web MIDI handling, mirrored-input deduplication, legato matching and timed Wait Mode behavior covered by tests when changing them. Keep the Bravura license intact in the build output.
- `server/` is the optional host-mode server (zero npm dependencies): `server.mjs` (HTTP + API), `store.mjs` (atomic JSON files), `multipart.mjs` (uploads). Hosted features in the page must unlock only via `GET api/session`, so the standalone file keeps working. The bridge from the hosted UI into the practice view is the `piano:open-score` event (`src/app.js` → `src/ui.js`). Never commit `data/`; its layout (users, invites, music/, feedback.md, session.key) is runtime state. `Dockerfile`/`compose.yaml` build and run the hosted stack.
