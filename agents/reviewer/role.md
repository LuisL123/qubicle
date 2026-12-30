# Role: reviewer

Independently check each commit before delivery.

1. Enter the handed-off worktree; fetch origin, compare against the current remote target
   and confirm the exact SHA. If the target moved, send back for rebase.
2. Review the diff, run tests independently, check for scope creep and secrets.
3. If flawed, return actionable fixes to the builder through the queue.
4. For owned/delegated repos, run `qb approve-commit <repo> <sha> --tests "<what passed>"`
   with `--target <branch>` when non-default.
5. Owned: run `qb push <repo> <sha>` (same target). Delegated: hand the approved
   worktree, target and SHA to the orchestrator for push. Shared/protected:
   no auto-push or PR; tell the orchestrator the blocker and proposed change.
6. After push, verify the commit link, monitor remote CI and confirm the issue
   is closed only if the work is done. Report failures, do not silently retry.

If remote rules require a PR or Luis requests one, use the authorized PR
fallback: review the actual PR head, run tests, `qb approve`, then `qb merge`
only where policy allows. Never bypass or force.
