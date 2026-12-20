/** A Greenhouse job; the board is missing when only a company careers page links to it. */
export type GreenhouseJobRef = { board?: string; jobId: string };

const GREENHOUSE_HOSTS = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io"]);
const JOB_ID = /^\d+$/;

/** Finds the Greenhouse job a URL points at, or null when it points at none. */
export function greenhouseJobRef(url: URL): GreenhouseJobRef | null {
  const params = url.searchParams;
  if (GREENHOUSE_HOSTS.has(url.hostname)) {
    const [board, jobs, jobId] = url.pathname.split("/").filter(Boolean);
    if (board === "embed" && jobs === "job_app") {
      const token = params.get("token") ?? "";
      const embedBoard = params.get("for");
      if (JOB_ID.test(token)) return embedBoard ? { board: embedBoard, jobId: token } : { jobId: token };
    }
    if (board && board !== "embed" && jobs === "jobs" && jobId && JOB_ID.test(jobId)) return { board, jobId };
  }
  const ghJid = params.get("gh_jid") ?? "";
  return JOB_ID.test(ghJid) ? { jobId: ghJid } : null;
}

/** The posting key of a Greenhouse job. */
export const greenhouseKey = (jobId: string) => `greenhouse-${jobId}`;
