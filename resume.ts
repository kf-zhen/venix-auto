import { useCallback, useEffect, useRef, useState } from "react";
import type { ProfileDetails } from "../core/profiles/details";
import { api } from "@/api";
import { sseEvents } from "@/sse";

const READ_ERRORS: Record<string, string> = {
  "ai-not-configured": "Reading resumes is off: there is no Anthropic key. Reload the page to connect one.",
  "not-a-pdf": "That file is not a PDF.",
  "too-large": "That file is larger than 10 MB.",
};

const readError = (body: { error?: string; message?: string }) =>
  new Error(
    READ_ERRORS[body.error ?? ""] ?? `Could not read the resume${body.message ? `: ${body.message}` : "."}`,
  );

type Handlers = { onPartial?: (details: ProfileDetails) => void; onDone: (details: ProfileDetails) => void };

/**
 * Reads a resume PDF, passing on the details as they are found. Nothing is saved.
 * `file` is the one being read; reading stops on cancel or when the page goes away.
 */
export function useResumeReader() {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const cancel = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setFile(null);
  }, []);

  const read = useCallback(async (picked: File, handlers: Handlers) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setFile(picked);
    setError(null);
    try {
      const res = await api.resume.read.$post({ form: { file: picked } }, { init: { signal: abort.signal } });
      if (!res.ok || !res.body) throw readError((await res.json().catch(() => ({}))) as { error?: string });
      for await (const { event, data } of sseEvents(res.body)) {
        if (event === "partial") handlers.onPartial?.(JSON.parse(data));
        else if (event === "done") return handlers.onDone(JSON.parse(data));
        else if (event === "error") throw readError(JSON.parse(data));
      }
      throw readError({});
    } catch (e) {
      if (abort.signal.aborted) return;
      setError(e instanceof Error ? e : new Error(String(e)));
      throw e;
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        setFile(null);
      }
    }
  }, []);

  return { read, cancel, file, reading: file !== null, error };
}

export async function attachResume(profileId: string, file: File): Promise<void> {
  const res = await api.profiles[":id"].resume.$put({ param: { id: profileId }, form: { file } });
  if (!res.ok) throw new Error("The profile was saved, but the resume file could not be attached.");
}

export const resumeUrl = (profileId: string) => `/api/profiles/${profileId}/resume`;
