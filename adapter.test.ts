import { describe, expect, it } from "vitest";
import { createGreenhouseAdapter } from "./adapter";
import { acmeJob } from "./fixtures";

const API = "https://boards-api.greenhouse.io/v1/boards/acme/jobs/4012345?questions=true";
const EMBED = "https://boards.greenhouse.io/embed/job_app?token=4012345";

/** A fetch that answers only the URLs it is given; any other URL is a 404. */
function fakeFetch(routes: Record<string, () => Response>) {
  const asked: string[] = [];
  const fetch = async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    return routes[url]?.() ?? new Response("not found", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, asked };
}

const read = (url: string, fetch: typeof globalThis.fetch) => createGreenhouseAdapter(fetch).readPosting(new URL(url));
const jobFound = () => Response.json(acmeJob());

describe("reading a Greenhouse job", () => {
  it("given a job board URL, then the job is read from the board's API", async () => {
    const { fetch } = fakeFetch({ [API]: jobFound });
    const result = await read("https://job-boards.greenhouse.io/acme/jobs/4012345", fetch);
    expect(result.ok && result.value.title).toBe("Senior Robot Wrangler");
  });

  it("given a careers page URL, then Greenhouse is asked which board the job is on first", async () => {
    const { fetch, asked } = fakeFetch({
      [EMBED]: () => new Response(null, { status: 301, headers: { location: "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=4012345" } }),
      [API]: jobFound,
    });
    const result = await read("https://careers.acme.com/jobs?gh_jid=4012345", fetch);
    expect(result.ok).toBe(true);
    expect(asked).toEqual([EMBED, API]);
  });

  it("given Greenhouse redirects through more than one hop, or to a board's own job URL, then the board is still found", async () => {
    const redirect = (location: string) => () => new Response(null, { status: 301, headers: { location } });
    const { fetch } = fakeFetch({
      [EMBED]: redirect("https://job-boards.greenhouse.io/embed/job_app?token=4012345"),
      "https://job-boards.greenhouse.io/embed/job_app?token=4012345": redirect("/acme/jobs/4012345"),
      [API]: jobFound,
    });
    expect((await read("https://careers.acme.com/jobs?gh_jid=4012345", fetch)).ok).toBe(true);
  });

  it("given Greenhouse redirects somewhere unreadable, then it is unavailable rather than an error", async () => {
    const { fetch } = fakeFetch({ [EMBED]: () => new Response(null, { status: 301, headers: { location: "http://[broken" } }) });
    expect(await read("https://careers.acme.com/jobs?gh_jid=4012345", fetch)).toEqual({ ok: false, error: "unavailable" });
  });

  it("given a closed or unknown job, then it is not found", async () => {
    const { fetch } = fakeFetch({});
    expect(await read("https://job-boards.greenhouse.io/acme/jobs/4012345", fetch)).toEqual({ ok: false, error: "not-found" });
    expect(await read("https://careers.acme.com/jobs?gh_jid=4012345", fetch)).toEqual({ ok: false, error: "not-found" });
  });

  it("given Greenhouse can't be reached or fails, then it is unavailable", async () => {
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof globalThis.fetch;
    expect(await read("https://job-boards.greenhouse.io/acme/jobs/4012345", offline)).toEqual({ ok: false, error: "unavailable" });
    const { fetch } = fakeFetch({ [API]: () => new Response("oops", { status: 503 }) });
    expect(await read("https://job-boards.greenhouse.io/acme/jobs/4012345", fetch)).toEqual({ ok: false, error: "unavailable" });
    const limited = fakeFetch({ [EMBED]: () => new Response("slow down", { status: 429 }) }).fetch;
    expect(await read("https://careers.acme.com/jobs?gh_jid=4012345", limited)).toEqual({ ok: false, error: "unavailable" });
  });

  it("handles only URLs that point at a Greenhouse job, naming the job as its posting will be named", () => {
    const adapter = createGreenhouseAdapter(fakeFetch({}).fetch);
    expect(adapter.jobKey(new URL("https://careers.acme.com/jobs?gh_jid=4012345"))).toBe("greenhouse-4012345");
    expect(adapter.jobKey(new URL("https://jobs.lever.co/acme/1234"))).toBeNull();
  });
});
