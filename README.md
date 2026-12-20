<p align="center">
  <img src="assets/banner.png" alt="PingPong" width="100%">
</p>

# PingPong

A local web app that fills job application forms for you. Code drives the browser (Playwright); the LLM only writes the answers. Forms are left open for you to review and submit.

## Requirements

- Node 24+
- Google Chrome (Playwright drives the installed Chrome)
- An Anthropic API key (the first page asks for it)

## Run

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173 and paste your Anthropic API key. It is checked with Anthropic and saved in `data/secrets.json`, on this computer only. The API server runs on port 3001.

## Configuration

Optional, in a `.env` file (copy `.env.example`):

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Overrides the key saved from the page |
| `PINGPONG_MODEL` | `claude-sonnet-5-5` | Model that reads resumes |
| `PINGPONG_EFFORT` | `low` | `low`, `medium`, `high`, `xhigh`, `max` |
| `PINGPONG_DATA` | `data` | Profiles and browser profiles |
| `PORT` / `WEB_PORT` | `3001` / `5173` | Server / web ports |

## Scripts

| Command | |
|---|---|
| `npm run dev` | Server and web page with reload |
| `npm test` | Unit tests (Vitest) |
| `npm run test:browser` | Adapter tests against saved pages (Playwright) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Build the web page to `dist/web` |

## More

How it is built and why: [docs/design.md](docs/design.md).
