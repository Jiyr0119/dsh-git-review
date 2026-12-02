# dsh-git-review

**[English](README.md)** | [中文](README.zh.md)

**Git 变更审阅** for the DeepSeek Harness Web UI — a native right-sidebar tab that lists the working
tree's changes and shows each file's unified diff, served by a Typert Remote that runs `git` through the
platform subprocess seam.

> Status: **review + stage/commit**. Nothing is pushed. The panel can stage, unstage and commit, but never
> bypasses hooks (`--no-verify` is not used) and never touches the network.

## Screenshots

The tab lives in the right sidebar: the changed-file list on top, the selected file's unified diff
below it, and the commit box at the bottom. The collapsed line under the header is the latest commits —
the same read that gives amend its subject.

<p align="center">
  <img width="420" alt="Git Review panel: six changed files with status badges, a selected CSS patch with a Stage hunk button per hunk, and a commit message ready to send"
       src="docs/screenshots/review-en-dark.png">
</p>

| Light theme | Read-only comparison |
|:---:|:---:|
| <img width="340" alt="The same panel on the light theme, reviewing a staged file with the Unstage button" src="docs/screenshots/review-en-light.png"> | <img width="340" alt="Reviewing against HEAD~3, where the list carries A/M/D/R letters and the stage and commit controls are gone" src="docs/screenshots/compare-en-dark.png"> |
| A staged file: `git diff --cached`, with the worktree/staged switch | Comparing against `HEAD~3`: no write actions |

These are captured from the shipped `Panel` component against a fixture repository state — no hand-drawn
markup. Regenerate them with `pnpm screenshots` (see [Develop](#develop)).

## What it does

- **Changes list** — `git status --porcelain=v2 --branch`, one row per changed path, with the index/worktree
  status letters (`M`, `A`, `D`, `R`, `U`, `??`) and the current branch (`↑ahead ↓behind`).
- **Per-file diff** — click a row to load `git diff` (worktree) or `git diff --cached` (staged) as a unified
  patch, colored by line kind and capped at a configurable byte budget.
- **Untracked files** are listed and labelled, and rendered as all-addition patches through
  `git diff --no-index -- /dev/null <path>`; `-uall` expands a new directory into its files, so a new folder is
  reviewable too. When the command produces nothing (binary or unreadable), the panel says so instead of showing
  an empty pane.
- **Stage / unstage / commit** — the selected file can be staged (`git add -- <path>`) or moved back out of the
  index (`git restore --staged -- <path>`); the commit box commits whatever is staged with `git commit -m`.
  Every write returns the fresh status, so the list never shows a stale badge.
- **Amend with context** — a checkbox rewrites the previous commit (`git commit --amend -m …`). Arming it
  prefills the previous subject and names the commit being rewritten (`Amends abc1234 …`); a blank message keeps
  the existing one (`--amend --no-edit`). The switch resets after the commit, so the next one is ordinary.
- **Recent commits** — the header carries a collapsed line with the newest commits (short hash + subject), read
  through the same `log` Remote as the amend context. It is bounded: the Host clamps the count to 20.
- **Large diffs** — a patch cut at `maxDiffBytes` grows on demand: "Show more" doubles the byte budget (up to
  the Host's 4 MiB stdout cap) and raises the rendered line budget (up to 20 000 lines).
- **Hunk-level staging** — each hunk in the patch carries its own button: the Host re-reads the diff, slices the
  hunk the client asked for and pipes it to `git apply --cached` (or `--reverse` to unstage). The client only
  ever sends an index, never patch text.
- **Discard** — throw away the worktree side of one path (`git restore --worktree`, or `git clean -f` for an
  untracked file) behind a two-step confirmation; the index is never touched.
- **Compare against a base** — switch the comparison from the working tree to a branch or `HEAD~n`: the list
  shows every change since then (committed, staged and untracked) and the diff is read-only. The working-tree
  view keeps the write actions.
- **Branches** — the header lists the local branches and checks one out with `git switch`; when uncommitted
  changes are in the way git's own refusal is shown verbatim.
- **Filters, search and keyboard** — slice the list by side (all / staged / unstaged), narrow it by path, and
  move between rows with the arrow keys.
- **Live** — while the tab is on screen the panel re-reads the repository every few seconds, so a change made in
  another window shows up without pressing Refresh. The re-read is quiet: the open patch stays mounted, so its
  scroll position and its "show more" budget survive the refresh, and a branch checked out elsewhere is picked up.
  An edit that does not change the file's status letter still needs Refresh to re-read that patch.
- **Live settings** — `maxDiffBytes` and `showUntracked` are `Config` fields, editable in DSH settings without
  remounting the plugin.

## Install

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-git-review
```

Then, in the Web UI: right sidebar → guide page → **Git Review**, or type `/git`.
(The desktop app owns its profile; install through its plugin manager instead of the CLI.)

## Safety model

The Host refuses to look outside the workspaces it knows, and writes are validated the same way:

| Layer | Behaviour |
|---|---|
| Root allowlist | registered workspaces ∪ deployed workspace root ∪ calling session cwd, compared on **real** paths; anything else is `git-review/root-not-allowed` |
| Symlinks | both sides are resolved with `realpath` first: a link inside a workspace cannot point at a repository outside it, and a workspace opened through a link still works |
| Path validation | repository-relative only: no absolute paths, no `.`/`..`, no NUL, no `\` on Windows, ≤ 4096 chars |
| No shell | argv arrays only — a path is never interpolated into a command string |
| No pathspec magic | every invocation runs with `--literal-pathspecs`, so a wire path is a file name; `:(glob)**` cannot stage the whole tree |
| Bounded | 15 s per invocation, 4 MiB collected stdout, patch cut at `maxDiffBytes`, history clamped to 20 commits |
| Cancellable | the caller's `AbortSignal` terminates the managed process |
| Odd paths | `-z` output with `-uall`, so spaces and newlines survive and an untracked directory is listed file by file |
| Write scope | every write re-resolves the worktree root and re-checks the allowlist; commit messages are validated (1–4000 chars, no control characters) and passed as one argv value |
| Hunk patches | the client sends a hunk **index**; the Host re-reads the diff and rebuilds the patch itself, then pipes it to `git apply --cached` over stdin |
| Revision input | a comparison base or branch name is a positional argument and may not start with `-`, so `--output=<file>` cannot be smuggled in |
| Hooks | `git commit` runs the repository's own hooks; `--no-verify` is deliberately not used |
| Worktree scope | the worktree root is resolved with `git rev-parse --show-toplevel` and must stay inside an allowed workspace; a workspace that is a subdirectory of a larger repository is refused rather than allowed to read its parent |
| History read | `git log -n <1…20>` with a fixed `--format=%h%x00%s`; the count is clamped on the Host, and a repository without commits is an empty list, not an error |

## Architecture

```
src/
  shared.ts            constants + wire types (GitStatus, DiffPayload, …)
  index.ts             Config (maxDiffBytes, showUntracked) + service wiring
  host/git.ts          runGit, porcelain v2 parser, path validation, patch limiter
  host/roots.ts        real-path allowlist (workspaces ∪ sandbox ∪ session cwd)
  host/remote.ts       gitReview Remote: status / diff / log / writes / branches
  host/settings.ts     live reads of volatile settings
  client/index.tsx     right-sidebar tab, guide entry, /git command, Remote mount
  client/remote.ts     handwritten host-for-client contribution (status, diff, log, writes)
  client/panel.tsx     list + diff view, hunks, history/amend context, compare/branch selectors, live refresh (DOM tested)
  client/locales.ts    zh/en/ja/es/fr/de/ru/pt
test/                  porcelain grammar, path guards, patch limits, locales, DOM
```

## Develop

```bash
pnpm install
pnpm test        # unit + DOM
pnpm typecheck
pnpm build       # lib/index.js + lib/client.js + lib/types
pnpm smoke       # loads the built bundle, calls apply() against a stub context
pnpm screenshots # rebuild docs/screenshots from the real panel (needs Google Chrome)
```

## Roadmap

See [ROADMAP.md](ROADMAP.md). The 0.4 iteration hardens the review loop (amend context, recent commits, keeping
the patch in place across a write, localized failures) before widening the write surface: hunk-level discard is
queued behind user evidence, and the panel still never pushes or touches the network.

## License

MIT © 2026 Jiyr0119
