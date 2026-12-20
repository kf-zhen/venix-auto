import { useEffect, useState } from "react";
import type { Change, ChangeSection } from "../../core/profiles/sync";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const SECTION: Record<ChangeSection, string> = {
  personal: "Personal details",
  summary: "Summary",
  skills: "Skills",
  experience: "Experience",
  education: "Education",
};

/** Lines only in `before` are shown struck out, lines only in `after` highlighted. */
function LineDiff({ before, after }: { before: string; after: string }) {
  const old = before.split("\n");
  const next = after.split("\n");
  const rows = [
    ...old.filter((l) => l && !next.includes(l)).map((l) => ({ l, kind: "removed" as const })),
    ...next.filter((l) => l).map((l) => ({ l, kind: old.includes(l) ? ("same" as const) : ("added" as const) })),
  ];
  return (
    <div className="space-y-0.5 rounded-md bg-muted/50 p-2 text-xs whitespace-pre-wrap">
      {rows.map((r, i) => (
        <div
          key={i}
          className={cn(
            r.kind === "removed" && "text-destructive line-through",
            r.kind === "added" && "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
            r.kind === "same" && "text-muted-foreground",
          )}
        >
          {r.l}
        </div>
      ))}
    </div>
  );
}

export function SyncDialog(props: {
  fileName: string;
  changes: Change[] | null;
  onApply: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => setPicked(new Set(props.changes?.map((c) => c.id))), [props.changes]);
  const changes = props.changes ?? [];

  return (
    <Dialog open={props.changes !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Changes in {props.fileName}</DialogTitle>
          <DialogDescription>
            {changes.length
              ? "Tick the changes to take into the form. Nothing is saved until you press Save."
              : "This resume has nothing new. It will still replace the attached resume when you save."}
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-3">
          {changes.map((c) => (
            <li key={c.id} className="flex gap-3">
              <Checkbox
                id={c.id}
                checked={picked.has(c.id)}
                onCheckedChange={(on) =>
                  setPicked((s) => {
                    const next = new Set(s);
                    if (on === true) next.add(c.id);
                    else next.delete(c.id);
                    return next;
                  })
                }
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <label htmlFor={c.id} className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {c.label || SECTION[c.section]}
                  <Badge variant="secondary">{SECTION[c.section]}</Badge>
                  <Badge variant={c.kind === "removed" ? "destructive" : "outline"}>{c.kind}</Badge>
                </label>
                <LineDiff before={c.before} after={c.after} />
              </div>
            </li>
          ))}
        </ul>

        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button onClick={() => props.onApply([...picked])}>
            {changes.length ? `Apply ${picked.size} of ${changes.length}` : "OK"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
