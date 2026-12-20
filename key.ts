import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { err, ok, type Result } from "../result";

export type KeyCheckError = "rejected" | "unreachable";
export type KeyCheck = (key: string) => Promise<Result<void, KeyCheckError>>;

/** What the page may know about the key: never the key itself, only its last four characters. */
export type AiStatus =
  | { state: "missing" }
  | { state: "live" | KeyCheckError; source: "env" | "saved"; hint: string };

export type KeyStore = {
  get(): Promise<string | null>;
  save(key: string): Promise<void>;
  remove(): Promise<void>;
};

/**
 * The Anthropic key in data/secrets.json; the data folder is git-ignored. On macOS and Linux the file is
 * readable only by its owner; on Windows it has the data folder's permissions.
 */
export function createKeyStore(dataDir: string): KeyStore {
  const path = join(dataDir, "secrets.json");
  return {
    async get() {
      const saved: unknown = await readFile(path, "utf8")
        .then(JSON.parse)
        .catch(() => null);
      const key = (saved as { anthropicApiKey?: unknown } | null)?.anthropicApiKey;
      return typeof key === "string" && key ? key : null;
    },
    async save(key) {
      await mkdir(dataDir, { recursive: true });
      await writeFile(path, JSON.stringify({ anthropicApiKey: key }, null, 2) + "\n", { mode: 0o600 });
      // The mode above applies only when the file is created.
      await chmod(path, 0o600);
    },
    async remove() {
      await rm(path, { force: true });
    },
  };
}

const CHECK_TIMEOUT_MS = 10_000;

/** Asks Anthropic whether it accepts the key by listing models, which costs nothing. */
export async function checkAnthropicKey(key: string, fetchFn: typeof fetch = fetch): Promise<Result<void, KeyCheckError>> {
  try {
    const response = await fetchFn("https://api.anthropic.com/v1/models?limit=1", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (response.ok) return ok(undefined);
    return err(response.status === 401 || response.status === 403 ? "rejected" : "unreachable");
  } catch {
    return err("unreachable");
  }
}

export type AiKey = {
  /** The key to call Anthropic with: the environment's first, then the saved one. */
  key(): Promise<string | null>;
  /** Checks the current key with Anthropic. */
  status(): Promise<AiStatus>;
  /** Saves the key only if Anthropic accepts it. */
  save(key: string): Promise<Result<AiStatus, KeyCheckError | "from-env">>;
  remove(): Promise<Result<AiStatus, "from-env">>;
};

const hint = (key: string) => key.slice(-4);
/** A key as pasted, perhaps copied from a .env file: without the spaces and quotes around it. */
const cleaned = (pasted: string) => pasted.trim().replace(/^(["'])(.*)\1$/s, "$2").trim();

export function createAiKey({ store, envKey, check }: { store: KeyStore; envKey?: string; check: KeyCheck }): AiKey {
  const fromEnv = (envKey && cleaned(envKey)) || null;
  const key = async () => fromEnv ?? (await store.get());

  return {
    key,
    async status() {
      const current = await key();
      if (!current) return { state: "missing" };
      const checked = await check(current);
      return { state: checked.ok ? "live" : checked.error, source: fromEnv ? "env" : "saved", hint: hint(current) };
    },
    async save(raw) {
      if (fromEnv) return err("from-env");
      const pasted = cleaned(raw);
      const checked = await check(pasted);
      if (!checked.ok) return checked;
      await store.save(pasted);
      return ok({ state: "live", source: "saved", hint: hint(pasted) });
    },
    async remove() {
      if (fromEnv) return err("from-env");
      await store.remove();
      return ok({ state: "missing" });
    },
  };
}
