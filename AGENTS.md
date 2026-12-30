# Working on Levi's Piano School

Start with [README.md](README.md). The public app is a single, self-contained HTML file built from `src/` into `dist/index.html`.

- Edit `src/core.js` for MIDI parsing, score timing, practice matching and progress rules; `src/score.js` for notation; `src/ui.js` for browser interaction; `src/app.js` for the hosted-only features (login, catalogue, feedback); `src/styles.css` and `src/index.html` for the interface.
- Do not edit `dist/index.html` by hand. Run `npm run build` after source changes and include the rebuilt file.
- Run `npm test` (build plus Node tests) and `npm run test:browser` (requires Chromium via Playwright). Keep fixtures synthetic and avoid adding user files, MIDI songs without redistribution rights, secrets or external network assets.
- Keep Web MIDI handling, mirrored-input deduplication, legato matching and timed Wait Mode behavior covered by tests when changing them. Keep the Bravura license intact in the build output.
- `server/` is the optional host-mode server (zero runtime npm dependencies; it reuses the browser MIDI core via `import Piano from '../src/core.js'`, so keep `src/core.js` loadable as CommonJS — the trailing `module.exports` guard does that). The server marks hosted HTML before first paint; only a successful `GET api/session` unlocks hosted views. The `piano:open-score` event returns the parse/open result; only then should `src/app.js` record a play. Never commit `data/`. See [the deployment guide](docs/deployment.md) for storage, readiness, migration and the single-writer rule.
