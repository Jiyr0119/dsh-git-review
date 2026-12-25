# dsh-git-review

**[English](https://github.com/Jiyr0119/dsh-git-review/blob/main/README.md)** | [中文](https://github.com/Jiyr0119/dsh-git-review/blob/main/docs/README.zh.md)

<!-- badges:start -->
[![License](https://img.shields.io/github/license/Jiyr0119/dsh-git-review)](LICENSE)
[![CI](https://github.com/Jiyr0119/dsh-git-review/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiyr0119/dsh-git-review/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@jiyr0119/dsh-git-review)](https://www.npmjs.com/package/@jiyr0119/dsh-git-review)
[![npm downloads](https://img.shields.io/npm/dt/@jiyr0119/dsh-git-review)](https://www.npmjs.com/package/@jiyr0119/dsh-git-review)
![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.x-4c8dff)
[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)
<!-- badges:end -->

<p align="center">
  ⭐ If you find this useful, give it a Star — it makes the author's day &nbsp;·&nbsp; <a href="https://github.com/Jiyr0119/dsh-git-review">★ Give a Star</a>
</p>

**Git 变更审阅** for the DeepSeek Harness Web UI — a native right-sidebar tab that lists the working
tree's changes and shows each file's unified diff, served by a Typert Remote that runs `git` through the
platform subprocess seam.

> Status: **review + stage/commit**. Nothing is pushed. The panel can stage, unstage and commit, but never
> bypasses hooks (`--no-verify` is not used) and never touches the network.

## Live panel

![Live panel: the Git Review tab docked in DSH's right sidebar at v0.7.2](https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/live-panel-dsh-0.3.0-rc.3-v0.7.2.png)

*Real run — not a fixture: DSH **0.3.0-rc.3** Web captured in an isolated profile (1280×800, dark theme, Chinese UI). The right sidebar holds this plugin's v0.7.2 「Git 变更」 tab; the label on the shot names the package and version. The images below are historical screenshots.*

## Historical screenshots

The tab lives in the right sidebar: the changed-file list on top, the selected file's unified diff
below it, and the commit box at the bottom. The diff has dual line-number gutters, tinted add/remove
rows with per-file `+N −M` totals, and a wrap toggle. The collapsed line under the header is the latest
commits — the same read that gives amend its subject.

<p align="center">
  <img width="420" alt="Git Review panel: six changed files with tinted status badges, a selected CSS patch with line numbers and a Stage hunk button per hunk, and a commit message ready to send"
       src="https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/review-en-dark.png">
</p>

| Light theme | Read-only comparison |
|:---:|:---:|
| <img width="340" alt="The same panel on the light theme, reviewing a staged file with the Unstage button" src="https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/review-en-light.png"> | <img width="340" alt="Reviewing against HEAD~3, where the list carries A/M/D/R letters and the stage and commit controls are gone" src="https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/compare-en-dark.png"> |
| A staged file: `git diff --cached`, with the worktree/staged switch | Comparing against `HEAD~3`: no write actions |

These are historical captures rendered from the shipped `Panel` component against a fixture repository
state — no hand-drawn markup, and not the live run above. Regenerate them with `pnpm screenshots`
(see [Develop](#develop)).

## What it does

- **Changes list** — `git status --porcelain=v2 --branch`, one row per changed path, with the index/worktree
  status letters (`M`, `A`, `D`, `R`, `U`, `??`) and the current branch (`↑ahead ↓behind`).
- **Per-file diff** — click a row to load `git diff` (worktree) or `git diff --cached` (staged) as a unified
  patch with old/new line-number gutters, tinted full-width add/remove rows and `+N −M` totals, capped at a
  configurable byte budget. A wrap toggle keeps long lines readable without a horizontal scroll.
- **Honest read-only mode** — comparing against a commit, branch or `HEAD~n` turns the write controls off and
  says so; one button returns to the working tree and restores stage, unstage, discard and commit.
- **Keyboard** — arrow keys move between changed files, `/` focuses the file filter, and `⌘/Ctrl+Enter` sends
  the commit from the message box.
- **Untracked files** are listed and labelled, and rendered as all-addition patches through
  `git diff --no-index -- /dev/null <path>`; `-uall` expands a new directory into its files, so a new folder is
  reviewable too. When the command produces nothing (binary or unreadable), the panel says so instead of showing
  an empty pane.
- **Stage / unstage / commit** — the selected file can be staged (`git add -- <path>`) or moved back out of the
  index (`git restore --staged -- <path>`); the commit box commits whatever is staged with `git commit -m`.
  Every write returns the fresh status, so the list never shows a stale badge.
- **Fresh diffs** — every poll re-reads the open file, not just the status letters: an edit that keeps the same
  `M` sign still shows up within a few seconds. A poll that fails leaves the last known state and says so instead
  of pretending it is current; repeated failures retry with a 4 s → 20 s → 60 s backoff, and the stale banner
  offers a manual retry.
- **Conflicts** — an unmerged path is tagged and its combined diff is read-only: staging marks the file resolved,
  and the panel says so rather than offering hunk buttons that cannot apply.
- **Amend with context** — a checkbox rewrites the previous commit (`git commit --amend -m …`). Arming it
  prefills the previous subject and names the commit being rewritten (`Amends abc1234 …`); a blank message keeps
  the existing one (`--amend --no-edit`). The switch resets after the commit, so the next one is ordinary.
- **Recent commits** — the header carries a collapsed line with the newest commits (short hash + subject), read
  through the same `log` Remote as the amend context. It is bounded: the Host clamps the count to 20.
- **Large diffs** — a patch cut at `maxDiffBytes` grows on demand: "Show more" doubles the byte budget (up to
  the Host's 4 MiB stdout cap) and raises the rendered line budget (up to 20 000 lines).
- **Hunk-level staging** — each hunk in the patch carries its own button: the Host re-reads the diff, slices the
  hunk the client asked for and pipes it to `git apply --cached` (or `--reverse` to unstage). The client only
  ever sends an index and the displayed hunk's digest, never patch text.
- **Discard** — throw away the worktree side of one path (`git restore --worktree`, or `git clean -f` for an
  untracked file) behind a two-step confirmation; the index is never touched.
- **Compare against a base** — switch the comparison from the working tree to a branch, `HEAD~n` or any recent
  commit (click a row in the history list): the list shows every change since then (committed, staged and
  untracked) and the diff is read-only. The working-tree view keeps the write actions.
- **Branches** — the header lists the local branches and checks one out with `git switch`; when uncommitted
  changes are in the way git's own refusal is shown verbatim.
- **Filters and search** — slice the list by side (all / staged / unstaged) and narrow it by path with `/`;
  a clear button restores the full list.
- **Narrow layout** — the list and the patch scroll inside their own boxes and the commit area never leaves the
  screen, so a 420 px sidebar with 200 changed files still ends with a visible Commit button.
- **Live** — while the tab is on screen the panel re-reads the repository and the open patch every few seconds,
  so a change made in another window shows up without pressing Refresh. The re-read is quiet: the patch stays
  mounted, so its scroll position and its "show more" budget survive, and a branch or commit made elsewhere is
  picked up (HEAD is tracked, not just the branch name). The cadence adapts: an idle list with no file open slows
  to one check every 20 s after two quiet rounds **only while the window is unfocused**; a focused, visible panel
  keeps the 4 s cadence. A change, window focus, opening a file or returning to a hidden tab checks again right
  away; a hidden tab is not polled at all. An open diff always keeps the 4 s cadence; a failing read backs off
  through 4 s → 20 s → 60 s.
- **Live settings** — `maxDiffBytes` and `showUntracked` are `Config` fields, editable in DSH settings without
  remounting the plugin.
- **Recovery and guidance** — a failed status read offers an inline Retry; a list with nothing selected says to
  pick a file for its diff, and background list updates are announced to screen readers through a hidden live
  region.

## Install

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-git-review
```

Requires DSH `0.3.0-rc.1` or newer in the 0.3 line (the manifest's `engines.dsh` is `^0.3.0-rc.1`)
on Node 24.22.3+ — older DSH releases refuse the plugin as incompatible and skip it.

Then, in the Web UI: right sidebar → guide page → **Git Review**, or type `/git`.
(The desktop app owns its profile; install through its plugin manager instead of the CLI.)

Plugin Manager reads this bundle's display metadata without activating it: `icon.svg`, `locale/en.json` /
`locale/zh.json` (`meta.title`, `meta.description`, `meta.detail`) and the one-image detail page in
`docs/DETAIL.md` / `docs/DETAIL.zh.md`, so the row shows the plugin's own icon and localized title instead of
the package name.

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
| Mutable targets | `stage`/`unstage`/`discard`/`stageHunk`/`unstageHunk` accept only a regular file (or a path that no longer exists, such as a tracked deletion); a directory, symlink, FIFO, socket or device — and any path that leaves the worktree through a symlink — is refused locally before `git add`/`restore`/`clean`/`apply` runs |
| Hunk patches | the client sends a hunk **index** plus the digest of the hunk it displayed; the digest is **required** (missing/malformed → `bad-request` before any git process). The Host re-reads the diff, rebuilds that hunk itself and refuses the write with `stale-hunk` when the text changed, then pipes it to `git apply --cached` over stdin |
| Environment | every inherited `GIT_*` variable (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_CONFIG_*`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, …) is stripped from the git child environment; read-only verbs (`status`, `diff`, `log`, `for-each-ref`, `rev-parse`, `branch`, `ls-files`) run with `-c core.fsmonitor=false`, so repository config cannot launch a monitor command on a read |
| Revision input | a comparison base or branch name is a positional argument and may not start with `-`, so `--output=<file>` cannot be smuggled in |
| Hooks | `git commit` runs the repository's own hooks; `--no-verify` is deliberately not used |
| Worktree scope | the worktree root is resolved with `git rev-parse --show-toplevel` and must stay inside an allowed workspace; a workspace that is a subdirectory of a larger repository is refused rather than allowed to read its parent |
| History read | `git log -n <1…20>` with a fixed `--format=%h%x00%s`; the count is clamped on the Host, and a repository without commits is an empty list, not an error |

**Caller identity (residual, owner-only).** The platform's Remote invocation carries only the
connection-level Peer/principal (the local owner, or a paired device's access bindings) — it does not carry
the calling session. The wire `sessionId` is therefore used only to add that session's cwd to the root
allowlist, and (for non-owner callers) as the gateway's `session` resource for access control. An owner
client can name any session, so treat these Remote methods as **owner-only**: do not expose them to model
tools or untrusted clients until the platform provides a server-derived session identity on the invocation.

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
  client/live.ts       live-refresh cadence policy (fast / idle / failure backoff), pure functions
  client/locales.ts    zh/en/ja/es/fr/de/ru/pt
locale/                display metadata for Plugin Manager: en/zh title, description, detail pointer
icon.svg               36×36 Plugin Manager icon (ink line art + one brand-blue accent)
docs/DETAIL*.md        one-image detail page; docs/preview.svg is the illustration
test/                  porcelain grammar, path guards, patch limits, locales, metadata, DOM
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

See [ROADMAP.md](ROADMAP.md). 0.5 makes the loop trustworthy (fresh patches, hunk identity, conflict and
double-click guards, HEAD tracking) without adding destructive writes; hunk-level discard and bulk staging wait
for real usage evidence. The panel still never pushes or touches the network.

0.7.0 unifies how the plugin appears in Plugin Manager (own icon, localized title and description, a one-image
detail page) and makes live refresh adaptive: a quiet list with nothing open backs off to a 20 s check while the
window is unfocused (a focused, visible panel stays at 4 s), while a change, focus or returning to a hidden tab
checks again right away; hidden tabs are not polled. It also adds an
inline Retry for a failed status read, a "pick a file" hint and a screen-reader announcement for background
updates. No write operation was added: the panel still never pushes or touches the network.

0.6.1 fixes the npm package page: npm's readme detection had picked the Chinese README, so the page now
publishes `README.md`, and its screenshots load from absolute URLs.

0.6.0 is the craft release: the panel follows DSH's own file-diff and changed-file design (tinted status
badges, dual line numbers, `+N −M` totals, always-visible hunk actions, a long-line wrap toggle), and adds
keyboard shortcuts, a one-click exit from read-only comparison, and transient success notices. No write
operation was added: the panel still never pushes or touches the network.

0.5.1 is a platform move: the same feature set on DSH 0.3 (React 19 client runtime, Cordis 4.2, the
0.3 Typert/subprocess packages).

## Feedback

Bugs and feature requests: <https://github.com/Jiyr0119/dsh-git-review/issues>. There is no telemetry; the
decision to add a write operation is driven by issues and observed usage, not by silent analytics.

<!-- family:start -->
## More DSH plugins by @jiyr0119

GitHub · npm:

- [Mission Deck](https://github.com/Jiyr0119/dsh-mission-deck) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-mission-deck) — session-level mission card: freeze acceptance, record evidence, stale checks, verified close
- [Workspace Explorer](https://github.com/Jiyr0119/dsh-workspace-explorer) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-workspace-explorer) — right-sidebar file tree, search, @ references and conflict-checked editing
- [Service Console](https://github.com/Jiyr0119/dsh-service-console) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-service-console) — discover local services and ports, inspect/stop/restart safely
- [Write Gate](https://github.com/Jiyr0119/dsh-write-gate) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-write-gate) — human approval before write/edit/apply_patch runs
- [Plugin Starter](https://github.com/Jiyr0119/dsh-plugin-starter) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-plugin-starter) — native plugin Host/Client scaffold with build and test tooling
<!-- family:end -->

## License

MIT © 2026 Jiyr0119
