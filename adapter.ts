import type { AtsAdapter } from "../../jobs/adapter";
import type { ReadJobError } from "../../jobs/posting";
import { err } from "../../result";
import { greenhousePosting } from "./posting";
import { greenhouseJobRef, greenhouseKey } from "./url";

const TIMEOUT_MS = 15_000;
const MAX_HOPS = 3;

class Failed extends Error {
  constructor(readonly reason: ReadJobError) {
    super(reason);
  }
}

export function createGreenhouseAdapter(fetch: typeof globalThis.fetch = globalThis.fetch): AtsAdapter {
  async function get(url: string, redirect: RequestRedirect = "follow") {
    try {
      return await fetch(url, { redirect, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new Failed("unavailable");
    }
  }

  /** Greenhouse redirects a bare job id, in a hop or two, to a URL that names the board that owns it. */
  async function boardOf(jobId: string): Promise<string> {
    let url = new URL(`https://boards.greenhouse.io/embed/job_app?token=${jobId}`);
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const response = await get(String(url), "manual");
      const location = response.headers.get("location");
      if (response.status === 404) throw new Failed("not-found");
      if (response.status < 300 || response.status >= 400 || !location) throw new Failed("unavailable");
      if (!URL.canParse(location, url)) throw new Failed("unavailable");
      url = new URL(location, url);
      if (!url.hostname.endsWith(".greenhouse.io")) throw new Failed("not-found");
      const board = greenhouseJobRef(url)?.board;
      if (board) return board;
    }
    throw new Failed("not-found");
  }

  return {
    jobKey(url) {
      const ref = greenhouseJobRef(url);
      return ref ? greenhouseKey(ref.jobId) : null;
    },

    async readPosting(url) {
      const ref = greenhouseJobRef(url);
      if (!ref) return err("not-supported");
      try {
        const board = ref.board ?? (await boardOf(ref.jobId));
        const response = await get(
          `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${ref.jobId}?questions=true`,
        );
        if (response.status === 404) return err("not-found");
        if (!response.ok) return err("unavailable");
        return greenhousePosting(await response.json().catch(() => null), board);
      } catch (e) {
        if (e instanceof Failed) return err(e.reason);
        throw e;
      }
    },
  };
}
