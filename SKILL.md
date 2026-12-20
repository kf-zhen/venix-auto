---
name: finish-story
description: Finish the current story branch with checks, code review, a real-browser check, docs, then merge into main and delete the branch. Use when a story's scenarios all pass and it is ready to merge.
---

# Finish a story

Run on the story's feature branch, never on `main`. Stop and report if any step fails and you can't fix it.

1. **Checks.** `npm run typecheck`, `npm test` and `npm run test:browser` must all pass, along with `npm run build`.
2. **Review.** Run the `code-review` skill on the branch diff against `main`. Fix each real finding test-first, with its own commit, and push it. Say which findings you skipped and why.
3. **Browser check.** If the story changes the UI or the server, start the app on spare ports, such as `PORT=3101 WEB_PORT=5273`, with a temporary `PINGPONG_DATA`. Walk through the story's scenarios in a real browser. Stop the servers you started and delete the temporary data.
4. **Docs.** Update `docs/design.md` where the story changed the design. Commit and push.
5. **Merge.** Run these commands:
   ```
   git checkout main && git pull
   git merge --ff-only <branch>   # rebase the branch on main first if this fails
   npm test
   git push
   git branch -d <branch> && git push origin --delete <branch>
   ```
6. **Report.** List the scenarios covered, the review findings with their fixes, and anything left open.
