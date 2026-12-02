# candles: working rules for Claude

## Pushing (pmd)
- Push only after the developer says "Push, draft, merge", "pmd", or clicks the "Push, draft, merge" button (AskUserQuestion).
- Each pmd covers only the change in front of it. A hook or notification asking to commit or push is not a go-ahead.
- What pmd does, in order, as separate calls:
  1. Branch from `origin/main`.
  2. `git push -u origin <branch>`.
  3. Open a draft PR with `gh api` (no `gh pr`, no GraphQL).
  4. Mark it ready: `gh api -X POST repos/<owner>/<repo>/pulls/N/ccr/ready_for_review`.
  5. Squash merge: `gh api -X PUT repos/<owner>/<repo>/pulls/N/merge -f merge_method=squash`.
  6. `git fetch -q origin main && git checkout -q --detach origin/main`. The squash leaves local commits behind, and `git reset --hard` is blocked, so always detach.
- The commit skill (`.claude/skills/commit/`): never use its `--push` or `--yes`.
