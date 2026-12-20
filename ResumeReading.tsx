import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** Shown while a resume is being read: a spinner, the elapsed time, and a way out. */
export function ResumeReading(props: { fileName: string; what: string; onCancel: () => void }) {
  const [started] = useState(() => Date.now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [started]);

  return (
    <div className="flex w-full items-center gap-3 text-sm" role="status" aria-live="polite">
      <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />
      <span className="flex-1">
        Reading {props.fileName}… {props.what}
      </span>
      <span className="text-muted-foreground tabular-nums">{seconds}s</span>
      <Button type="button" variant="ghost" size="sm" onClick={props.onCancel}>
        Cancel
      </Button>
    </div>
  );
}
