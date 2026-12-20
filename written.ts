import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WriteResult } from "../core/apply/write";
import type { SavedWritten } from "../core/jobs/store";
import { api } from "@/api";
import { sseEvents } from "@/sse";

const WRITE_ERRORS: Record<string, string> = {
  "ai-not-configured": "Writing answers is off: there is no Anthropic key. Reload the page to connect one.",
  "not-found": "The job or the profile wasn't found.",
  "not-supported": "PingPong can't read jobs from this site yet.",
  unavailable: "The job couldn't be read just now. Try again in a moment.",
};

const writeError = (body: { error?: string; message?: string }) =>
  new Error(WRITE_ERRORS[body.error ?? ""] ?? `Could not write the answers${body.message ? `: ${body.message}` : "."}`);

/**
 * The job analysis and answers the AI wrote for a profile on a job: the saved ones, or the ones streaming in while it writes.
 * Writing again replaces the saved answers once it finishes; a cancel or failure keeps them.
 */
export function useWrittenAnswers(postingKey: string, profileId: string | undefined) {
  const queryClient = useQueryClient();
  const queryKey = ["written", postingKey, profileId];
  const saved = useQuery({
    queryKey,
    enabled: !!profileId,
    queryFn: async (): Promise<SavedWritten | null> => {
      const res = await api.jobs[":key"].written[":profileId"].$get({ param: { key: postingKey, profileId: profileId! } });
      return res.ok ? ((await res.json()) as SavedWritten) : null;
    },
  });
  const [partial, setPartial] = useState<WriteResult | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const controller = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setPartial(null);
  }, []);
  // A different job or profile stops the writing for the old one.
  useEffect(() => cancel, [cancel, postingKey, profileId]);

  const write = useCallback(
    async (url: string) => {
      if (!profileId) return;
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setError(null);
      setPartial({ analysis: "", coverLetter: "", answers: {} });
      try {
        const res = await api.jobs.write.$post({ json: { url, profileId } }, { init: { signal: abort.signal } });
        if (!res.ok || !res.body) throw writeError((await res.json().catch(() => ({}))) as { error?: string });
        for await (const { event, data } of sseEvents(res.body)) {
          if (event === "partial") setPartial(JSON.parse(data));
          else if (event === "done") {
            queryClient.setQueryData(["written", postingKey, profileId], JSON.parse(data) as SavedWritten);
            return;
          } else if (event === "error") throw writeError(JSON.parse(data));
        }
        throw writeError({});
      } catch (e) {
        if (!abort.signal.aborted) setError(e instanceof Error ? e : new Error(String(e)));
      } finally {
        if (controller.current === abort) {
          controller.current = null;
          setPartial(null);
        }
      }
    },
    [postingKey, profileId, queryClient],
  );

  return {
    /** What to show: the answers streaming in while writing, else the saved ones. */
    answers: partial?.answers ?? saved.data?.answers ?? null,
    /** The job analysis (the prompt's Step 1), streaming in or saved. */
    analysis: partial?.analysis ?? saved.data?.analysis ?? null,
    /** The cover letter, also kept when the form has no field for it. */
    coverLetter: partial?.coverLetter ?? saved.data?.coverLetter ?? null,
    writtenAt: partial ? null : (saved.data?.writtenAt ?? null),
    writing: partial !== null,
    error,
    write,
    cancel,
  };
}
