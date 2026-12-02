/**
 * Fixture repository state for the screenshot harness.
 *
 * Deterministic on purpose: the images under `docs/screenshots` are regenerated from this
 * file, so they must not change just because the working tree did. The paths are this
 * project's own, and the patches are ordinary refactors — nothing here claims a feature
 * the code does not have.
 */
import type { GitFileChange } from '../../src/shared'

/** Colour scheme the harness paints the page in. */
export type Theme = 'light' | 'dark'

/** Locale used for the panel's strings. */
export type Locale = 'en' | 'zh'

/** One screenshot: a repository state, a selection and the page theme around it. */
export interface Scenario {
  readonly theme: Theme
  readonly locale: Locale
  /** Comparison base, or `null` for the working-tree listing. */
  readonly base: string | null
  readonly files: readonly GitFileChange[]
  /** Path whose row the harness clicks after mount. */
  readonly select: string | null
  /** Commit message to type into the box; empty leaves it blank. */
  readonly message: string
  /** Patches keyed by `${path}:worktree`, `${path}:staged` or `${path}:base`. */
  readonly patches: Readonly<Record<string, string>>
}

/** One row of a working-tree status listing. */
const file = (path: string, index: string, worktree: string, untracked = false, origPath?: string): GitFileChange => ({
  path,
  index,
  worktree,
  untracked,
  ...(origPath === undefined ? {} : { origPath }),
})

/** One row of a listing compared against a base revision. */
const compared = (path: string, letter: string, origPath?: string): GitFileChange => ({
  path,
  index: '.',
  worktree: '.',
  untracked: letter === '?',
  letter,
  ...(origPath === undefined ? {} : { origPath }),
})

/** The working-tree listing every working-tree scenario shares. */
const WORKTREE_FILES: readonly GitFileChange[] = [
  file('src/host/git.ts', 'M', '.'),
  file('src/client/panel.tsx', 'M', 'M'),
  file('src/client/panel.module.css', '.', 'M'),
  file('docs/notes/hunk-staging.md', '?', '?', true),
  file('test/dom/panel.test.tsx', 'R', '.', false, 'test/panel.test.tsx'),
  file('scripts/release-notes.mjs', '?', '?', true),
]

/** The same repository reviewed against `HEAD~3`. */
const COMPARED_FILES: readonly GitFileChange[] = [
  compared('docs/notes/hunk-staging.md', 'A'),
  compared('src/client/locales.ts', 'M'),
  compared('src/host/remote.ts', 'M'),
  compared('docs/checklist.md', 'D'),
  compared('docs/publishing.md', 'R', 'docs/publish.md'),
]

const PANEL_CSS_PATCH = [
  'diff --git a/src/client/panel.module.css b/src/client/panel.module.css',
  'index 6b2d1f0..d9a04c7 100644',
  '--- a/src/client/panel.module.css',
  '+++ b/src/client/panel.module.css',
  '@@ -404,8 +404,11 @@ .hunkHead {',
  ' .hunkHead {',
  '   display: flex;',
  '   gap: 8px;',
  '   align-items: center;',
  '   justify-content: space-between;',
  '+  /* Keep the hunk action on one line in a narrow sidebar. */',
  '+  min-height: 20px;',
  '+  padding: 1px 0;',
  ' }',
  ' ',
  ' .hunkButton {',
  '@@ -419,6 +422,7 @@ .hunkButton {',
  ' .hunkButton {',
  '   flex: none;',
  '   height: 20px;',
  '-  padding: 0 6px;',
  '+  padding: 0 8px;',
  '+  white-space: nowrap;',
  '   border: 1px solid var(--dsw-alias-border-l3);',
  '   border-radius: 4px;',
].join('\n')

const GIT_STAGED_PATCH = [
  'diff --git a/src/host/git.ts b/src/host/git.ts',
  'index 4a91c3e..f0b27d5 100644',
  '--- a/src/host/git.ts',
  '+++ b/src/host/git.ts',
  '@@ -28,7 +28,9 @@ import type { HostContext } from \'./roots\'',
  ' /** One git invocation. */',
  ' export interface RunOptions {',
  '   readonly cwd: string',
  '   readonly signal?: AbortSignal',
  '+  /** Byte budget for collected stdout; the caller may raise it, never exceed the cap. */',
  '+  readonly limit?: number',
  ' }',
  ' ',
  ' const TIMEOUT_MS = 15_000',
  '+const MAX_STDOUT = 4 * 1024 * 1024',
  '@@ -61,5 +63,5 @@ export async function runGit(argv: readonly string[], options: RunOptions): Prom',
  '   const child = spawn(\'git\', argv, { cwd: options.cwd, stdio: [\'pipe\', \'pipe\', \'pipe\'], env })',
  '   const timer = setTimeout(() => child.kill(\'SIGKILL\'), TIMEOUT_MS)',
  '-  const stdout = await collect(child.stdout, 4 * 1024 * 1024)',
  '+  const stdout = await collect(child.stdout, options.limit ?? MAX_STDOUT)',
  '   clearTimeout(timer)',
  '   return stdout',
].join('\n')

const LOCALES_PATCH = [
  'diff --git a/src/client/locales.ts b/src/client/locales.ts',
  'index 0712ac4..33be8d9 100644',
  '--- a/src/client/locales.ts',
  '+++ b/src/client/locales.ts',
  '@@ -40,4 +40,4 @@ const zh: Dict = {',
  '   \'panel.discardConfirm\': \'确认放弃\',',
  '   \'panel.stageHunk\': \'暂存此块\',',
  '-  \'panel.unstageHunk\': \'取消暂存此块\',',
  '+  \'panel.unstageHunk\': \'取消此块暂存\',',
  '   \'panel.filterAll\': \'全部\',',
  '@@ -86,4 +86,4 @@ const en: Dict = {',
  '   \'panel.discardConfirm\': \'Confirm discard\',',
  '   \'panel.stageHunk\': \'Stage hunk\',',
  '-  \'panel.unstageHunk\': \'Unstage hunk\',',
  '+  \'panel.unstageHunk\': \'Unstage this hunk\',',
  '   \'panel.filterAll\': \'All\',',
].join('\n')

const UNTRACKED_PATCH = [
  'diff --git a/docs/notes/hunk-staging.md b/docs/notes/hunk-staging.md',
  'new file mode 100644',
  'index 0000000..1c8f3ab',
  '--- /dev/null',
  '+++ b/docs/notes/hunk-staging.md',
  '@@ -0,0 +1,6 @@',
  '+# Hunk staging notes',
  '+',
  '+The client sends a hunk index; the Host re-reads the diff and rebuilds the patch,',
  '+so no patch text ever crosses the wire in either direction.',
  '+',
  '+A reversed apply takes a hunk back out of the index.',
].join('\n')

/** All scenarios, keyed by the `?scenario=` value the harness is built with. */
export const SCENARIOS: Record<string, Scenario> = {
  'review-en-dark': {
    theme: 'dark',
    locale: 'en',
    base: null,
    files: WORKTREE_FILES,
    select: 'src/client/panel.module.css',
    message: 'refactor(panel): tighten the hunk row layout',
    patches: {
      'src/client/panel.module.css:worktree': PANEL_CSS_PATCH,
      'src/host/git.ts:staged': GIT_STAGED_PATCH,
      'src/client/locales.ts:base': LOCALES_PATCH,
      'docs/notes/hunk-staging.md:worktree': UNTRACKED_PATCH,
    },
  },
  'review-en-light': {
    theme: 'light',
    locale: 'en',
    base: null,
    files: WORKTREE_FILES,
    select: 'src/host/git.ts',
    message: 'feat(host): let a caller raise the stdout budget',
    patches: {
      'src/client/panel.module.css:worktree': PANEL_CSS_PATCH,
      'src/host/git.ts:staged': GIT_STAGED_PATCH,
      'src/client/locales.ts:base': LOCALES_PATCH,
      'docs/notes/hunk-staging.md:worktree': UNTRACKED_PATCH,
    },
  },
  'compare-en-dark': {
    theme: 'dark',
    locale: 'en',
    base: 'HEAD~3',
    files: COMPARED_FILES,
    select: 'src/client/locales.ts',
    message: '',
    patches: {
      'src/client/locales.ts:base': LOCALES_PATCH,
      'docs/notes/hunk-staging.md:base': UNTRACKED_PATCH,
    },
  },
  'review-zh-dark': {
    theme: 'dark',
    locale: 'zh',
    base: null,
    files: WORKTREE_FILES,
    select: 'src/client/panel.module.css',
    message: 'refactor(panel): 收紧 hunk 操作行布局',
    patches: {
      'src/client/panel.module.css:worktree': PANEL_CSS_PATCH,
      'src/host/git.ts:staged': GIT_STAGED_PATCH,
      'src/client/locales.ts:base': LOCALES_PATCH,
      'docs/notes/hunk-staging.md:worktree': UNTRACKED_PATCH,
    },
  },
  'review-zh-light': {
    theme: 'light',
    locale: 'zh',
    base: null,
    files: WORKTREE_FILES,
    select: 'src/host/git.ts',
    message: 'feat(host): 允许调用方提高 stdout 预算',
    patches: {
      'src/client/panel.module.css:worktree': PANEL_CSS_PATCH,
      'src/host/git.ts:staged': GIT_STAGED_PATCH,
      'src/client/locales.ts:base': LOCALES_PATCH,
      'docs/notes/hunk-staging.md:worktree': UNTRACKED_PATCH,
    },
  },
  'compare-zh-dark': {
    theme: 'dark',
    locale: 'zh',
    base: 'HEAD~3',
    files: COMPARED_FILES,
    select: 'src/client/locales.ts',
    message: '',
    patches: {
      'src/client/locales.ts:base': LOCALES_PATCH,
      'docs/notes/hunk-staging.md:base': UNTRACKED_PATCH,
    },
  },
}

/** Fallback patch for a row the scenario did not describe. */
/** Latest commits the harness reports, so the history line and amend context render. */
export const COMMITS = [
  { hash: '4f2a9c1', subject: 'feat(panel): keep the diff scroll position across a stage' },
  { hash: 'b71d0e3', subject: 'docs: describe the compare selector' },
  { hash: '9c05f47', subject: 'fix: restore the index side after a staged write' },
]

export const FALLBACK_PATCH = [
  'diff --git a/README.md b/README.md',
  'index 2f7a1b4..9c04e51 100644',
  '--- a/README.md',
  '+++ b/README.md',
  '@@ -1,3 +1,4 @@',
  ' # dsh-git-review',
  ' ',
  '+Screenshot fixture.',
].join('\n')
