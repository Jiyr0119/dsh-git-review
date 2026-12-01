/**
 * dsh-git-review — Host half.
 *
 * One persisted `Config` and one service (`gitReview`, a Typert Remote): status,
 * per-file diffs, and the three safe writes (stage, unstage, commit). Every write
 * re-resolves the worktree root and re-checks the allowlist before git runs.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { GitReviewService } from './host/remote'
import type { ConfigField } from './host/settings'

/** Resolved settings (volatile fields arrive as live getters). */
export interface GitReviewConfig {
  /** Byte budget for one rendered patch. */
  readonly maxDiffBytes?: ConfigField<number>
  /** Whether untracked files are listed. */
  readonly showUntracked?: ConfigField<boolean>
}

/** Persisted settings. Order here is the order in the settings form. */
export const Config = z.object({
  maxDiffBytes: z.number().min(16 * 1024).max(2 * 1024 * 1024).default(256 * 1024).volatile(),
  showUntracked: z.boolean().default(true).volatile(),
})

/** Plugin entry consumed by the Cordis Loader. */
export default {
  Config,
  /**
   * Mount the `gitReview` Remote service.
   * @param ctx - the plugin's Cordis context; the service is disposed with it.
   * @param config - resolved settings from `Config`.
   */
  apply(ctx: Context, config: GitReviewConfig): void {
    new GitReviewService(ctx, config)
  },
}
