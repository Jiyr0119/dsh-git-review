# Screenshots

Generated files — do not edit by hand. `pnpm screenshots` rebuilds them from the shipped
`Panel` component (`src/client/panel.tsx`) rendered against the fixture repository state in
`scripts/screenshot/fixtures.ts`, using the DSH web client's own theme colours
(`scripts/screenshot/theme.css`).

| File | What it shows |
|---|---|
| `review-en-dark.png` / `review-zh-dark.png` | Working-tree review: the recent-commits line, the change list, one file's patch with per-hunk staging, and a filled commit box |
| `review-en-light.png` / `review-zh-light.png` | The same panel on the light theme, with a staged file open |
| `compare-en-dark.png` / `compare-zh-dark.png` | A read-only listing against `HEAD~3` |

The harness renders the panel at the sidebar's 420 px width; the captures are taken at 2×
so they stay crisp on HiDPI displays. The fixture patches are ordinary refactors of this
project's own files, so no image implies a feature the code does not have.
