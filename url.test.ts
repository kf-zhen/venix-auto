import { describe, expect, it } from "vitest";
import { greenhouseJobRef } from "./url";

const ref = (url: string) => greenhouseJobRef(new URL(url));

describe("Greenhouse job URLs", () => {
  it("given a job board URL, then it names the board and the job", () => {
    expect(ref("https://job-boards.greenhouse.io/acme/jobs/4012345?gh_src=x")).toEqual({ board: "acme", jobId: "4012345" });
    expect(ref("https://boards.greenhouse.io/acme/jobs/4012345")).toEqual({ board: "acme", jobId: "4012345" });
  });

  it("given an embedded application URL, then it names the board and the job", () => {
    expect(ref("https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345")).toEqual({ board: "acme", jobId: "4012345" });
  });

  it("given a company careers page with a Greenhouse job id, then it names the job and leaves the board to be found", () => {
    expect(ref("https://careers.acme.com/positions/4012345?t=gh_src=&gh_jid=4012345")).toEqual({ jobId: "4012345" });
  });

  it("given a URL with no Greenhouse job, then there is none", () => {
    expect(ref("https://jobs.lever.co/acme/1234-abcd")).toBeNull();
    expect(ref("https://job-boards.greenhouse.io/acme")).toBeNull();
  });
});
