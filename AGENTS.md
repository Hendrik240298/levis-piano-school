# Working on Levi's Piano School

Start with [README.md](README.md). The public app is a single, self-contained HTML file built from `src/` into `dist/index.html`.

- Edit `src/core.js` for MIDI parsing, score timing, practice matching and progress rules; `src/score.js` for notation; `src/ui.js` for browser interaction; `src/styles.css` and `src/index.html` for the interface.
- Do not edit `dist/index.html` by hand. Run `npm run build` after source changes and include the rebuilt file.
- Run `npm test` (build plus Node tests) before committing. Keep fixtures synthetic and avoid adding user files, MIDI songs without redistribution rights, secrets or external network assets.
- Keep Web MIDI handling, mirrored-input deduplication, legato matching and timed Wait Mode behavior covered by tests when changing them. Keep the Bravura license intact in the build output.
