import { useState, type ReactNode } from "react";
import type { AiStatus } from "../../core/ai/key";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAiStatus, useRemoveKey, useSaveKey } from "@/ai";

const KEYS_URL = "https://console.anthropic.com/settings/keys";

/** Shows the app only once Anthropic accepts the key; until then, the page to connect it. */
export function AiKeyGate({ children }: { children: ReactNode }) {
  const status = useAiStatus();
  if (status.isPending) return <p className="text-muted-foreground">Checking your Anthropic key…</p>;
  if (status.data?.state === "live") return children;
  return <ConnectPage status={status.data} retry={() => status.refetch()} retrying={status.isFetching} />;
}

function ConnectPage({ status, retry, retrying }: { status?: AiStatus; retry: () => void; retrying: boolean }) {
  const fromEnv = status && status.state !== "missing" && status.source === "env";
  return (
    <section className="mx-auto max-w-md space-y-6 pt-16">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Connect Anthropic</h1>
        <p className="text-sm text-muted-foreground">
          PingPong uses Claude to read resumes and write answers. Paste an Anthropic API key to start. It is checked with
          Anthropic, saved on this computer only, and never shown again.
        </p>
      </div>
      <Problem status={status} />
      {status === undefined || status.state === "unreachable" ? (
        <Button variant="outline" onClick={retry} disabled={retrying}>
          {retrying ? "Checking…" : "Check again"}
        </Button>
      ) : null}
      {fromEnv ? null : <KeyForm />}
    </section>
  );
}

function Problem({ status }: { status?: AiStatus }) {
  if (!status) return <p className="text-sm text-destructive">Couldn't reach the PingPong server. Is it running?</p>;
  if (status.state === "missing") return null;
  const where = status.source === "env" ? "The key in ANTHROPIC_API_KEY" : "The saved key";
  const text =
    status.state === "rejected"
      ? `${where} (ending ${status.hint}) is no longer accepted by Anthropic.`
      : `${where} (ending ${status.hint}) couldn't be checked: Anthropic didn't answer.`;
  const fix = status.source === "env" && status.state === "rejected" ? " Change it in the environment and restart the app." : "";
  return (
    <p className="text-sm text-destructive">
      {text}
      {fix}
    </p>
  );
}

function KeyForm({ onDone }: { onDone?: () => void }) {
  const [key, setKey] = useState("");
  const save = useSaveKey();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(key, {
          onSuccess: () => {
            setKey("");
            onDone?.();
          },
        });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="anthropic-key">Anthropic API key</Label>
        <Input
          id="anthropic-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="sk-ant-…"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Create one at{" "}
          <a href={KEYS_URL} target="_blank" rel="noreferrer" className="underline">
            console.anthropic.com
          </a>
          .
        </p>
      </div>
      {save.error && <p className="text-sm text-destructive">{save.error.message}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={!key.trim() || save.isPending}>
          {save.isPending ? "Checking with Anthropic…" : "Connect"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** The connected key, by its last four characters, with ways to replace or remove it. */
export function AiKeyLine() {
  const status = useAiStatus();
  const remove = useRemoveKey();
  const [replacing, setReplacing] = useState(false);
  const s = status.data;
  if (s?.state !== "live") return null;

  if (replacing) return <KeyForm onDone={() => setReplacing(false)} />;
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <span>
        Anthropic key ending <span className="font-mono">{s.hint}</span>
        {s.source === "env" ? ", from ANTHROPIC_API_KEY" : ""}
      </span>
      {s.source === "saved" && (
        <>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setReplacing(true)}>
            Replace
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="link" size="sm" className="h-auto p-0 text-destructive">
                Remove
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove the Anthropic key?</AlertDialogTitle>
                <AlertDialogDescription>
                  PingPong can't read resumes or write answers without it. You'll need to paste a key again to continue.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
                  Remove key
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
      {remove.error && <span className="text-destructive">{remove.error.message}</span>}
    </div>
  );
}
