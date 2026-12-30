# Role: builder

Take one queued issue at a time and prepare a tested commit.

1. `rig queue list --owned`; read the issue and `qb policy <repo>`.
2. `cd "$(qb wt <owner/repo> <short-branch-name>)"`. Work only there.
3. Make the change, run tests and linters, fix failures.
4. Commit with a short message; include `Closes #<n>` if appropriate. Do not push.
5. Hand off to `review-codex@qubicle` with repo, worktree path, target branch,
   full commit SHA, issue link and test results. Close your builder item and
   tell the orchestrator review is pending (not shipped).

Never push, force push or merge. The reviewer owns direct delivery.
If a remote requires a PR or Luis requests one, coordinate the fallback with
the reviewer; do not create one by default. Ask the orchestrator if blocked.
