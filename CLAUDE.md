# PingPong

Personal job-application tool. Design: `docs/design.md`, the only doc. No decision or progress logs: git log is the history.

## Commands
- `npm run dev`: server on `PORT` (3001) and web on `WEB_PORT` (5173). `PINGPONG_DATA` sets the data dir (default `data/`).
- `npm test` runs Vitest. `npm run typecheck`. `npm run test:browser` runs Playwright.

## Workflow
- Restate a story as BDD scenarios; ask questions before starting if anything is unclear.
- Branch off `main` before the first edit. TDD; one behaviour per commit; push after every commit.
- Every commit runs the typecheck, Vitest and Playwright (husky pre-commit hook); never skip it with `--no-verify`.
- Finish with `/finish-story`: checks, `/code-review`, docs, then merge into `main` with no PR and delete the branch.
- Commit messages have no Co-Authored-By trailer.
- Tests check behaviour, not wording. A few tests, one per rule.
- Style: a functional core with a `Result` type. Every LLM call goes through the Vercel AI SDK.

## Safety
- Never touch the user's everyday Chrome or their dev server on 5173/3001. For manual checks, use other ports and a temporary `PINGPONG_DATA`.
- Read resumes only; never copy them into the repo. Test data and outputs stay in git-ignored or temporary locations.
- Ask before sending third-party resumes to the API. Never open recovery-phrase PDFs.
- Review before submitting is the default. Never submit a real application without the user's go-ahead.
