# Working on Levi's Piano School

Start with [README.md](README.md). The primary app is the self-hosted catalogue and practice workbench. The same browser sources also build the optional, self-contained `dist/index.html`.

- Edit `src/core.js` for MIDI parsing, score timing, practice matching and progress rules; `src/fingering.js` for shared fingering rules and manual anchors; `src/score.js` for notation; `src/ui.js` for browser interaction; `src/app.js` for hosted-only features (login, catalogue, feedback); `src/styles.css` and `src/index.html` for the interface.
- Do not edit `dist/index.html` by hand. Run `npm run build` after source changes and include the rebuilt file.
- Run `npm test` (build plus Node tests) and `npm run test:browser` (requires Chromium via Playwright). Keep fixtures synthetic and avoid adding user files, MIDI songs without redistribution rights, secrets or external network assets.
- Keep Web MIDI handling, mirrored-input deduplication, legato matching and timed Wait Mode behavior covered by tests when changing them. Keep the Bravura license intact in the build output.
- `server/` is the host-mode server (zero runtime npm dependencies; it reuses the browser MIDI core and fingerer via `src/core.js` and `src/fingering.js`, so keep both loadable as CommonJS — their trailing `module.exports` guards do that). The server marks hosted HTML before first paint; only a successful `GET api/session` unlocks hosted views. The `piano:open-score` event returns the parse/open result; only then should `src/app.js` record a play. Never commit `data/`. See [the deployment guide](docs/deployment.md) for storage, readiness, migration and the single-writer rule.
- Use the [development guide](docs/entwicklung.md) for build and test commands and the [showcase recipe](docs/showcase/README.md#screenshots-neu-erzeugen) for screenshots. Never capture live user data.
