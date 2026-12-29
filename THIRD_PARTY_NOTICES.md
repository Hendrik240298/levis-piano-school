# Third-party notices

## Bravura music font

The single-file build embeds a subset of music-symbol outlines from **Bravura 1.392**.

- Copyright © 2019 Steinberg Media Technologies GmbH, with Reserved Font Name "Bravura".
- License: SIL Open Font License, Version 1.1. The complete license is included in the built page and in [`src/assets/Bravura-LICENSE.txt`](src/assets/Bravura-LICENSE.txt).
- Source: <https://github.com/steinbergmedia/bravura> (tag `bravura-1.392`, commit `301087ca0b0d30b65d81bc3e718ff64b613e2a9a`).

Only rendered SVG path outlines for clefs, note heads, flags, rests, accidentals and fingering digits are embedded; the font file itself is not served with the page.

## opentype.js

- Copyright © 2020 Frederik De Bleser.
- License: MIT.
- Used only at build time to read the Bravura font and extract glyph outlines. It is not included in the published page.
- Source: <https://github.com/opentypejs/opentype.js> (version 1.3.4).
