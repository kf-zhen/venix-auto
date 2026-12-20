import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "../result";
import { checkAnthropicKey, createAiKey, createKeyStore, type KeyCheck } from "./key";

const KEY = "sk-ant-api03-secret-a1B2";

let dataDir: string;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "pp-key-"));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("the key store", () => {
  it("keeps a saved key across restarts", async () => {
    await createKeyStore(dataDir).save(KEY);
    expect(await createKeyStore(dataDir).get()).toBe(KEY);
  });

  it("has no key once it is removed", async () => {
    const store = createKeyStore(dataDir);
    await store.save(KEY);
    await store.remove();
    expect(await store.get()).toBeNull();
  });

  it.skipIf(process.platform === "win32")("saves the key readable only by its owner", async () => {
    await createKeyStore(dataDir).save(KEY);
    const mode = (await stat(join(dataDir, "secrets.json"))).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it.skipIf(process.platform === "win32")("makes an existing key file readable only by its owner when the key is replaced", async () => {
    const { chmod, writeFile } = await import("node:fs/promises");
    await writeFile(join(dataDir, "secrets.json"), "{}");
    await chmod(join(dataDir, "secrets.json"), 0o644);
    await createKeyStore(dataDir).save(KEY);
    expect((await stat(join(dataDir, "secrets.json"))).mode & 0o777).toBe(0o600);
  });

  it("reads a damaged file as no key", async () => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dataDir, "secrets.json"), "{not json");
    expect(await createKeyStore(dataDir).get()).toBeNull();
  });
});

describe("checking a key with Anthropic", () => {
  const respond = (status: number) => vi.fn(async () => new Response("{}", { status }));

  it("accepts a key Anthropic answers for", async () => {
    expect(await checkAnthropicKey(KEY, respond(200))).toEqual(ok(undefined));
  });

  it("rejects a key Anthropic refuses", async () => {
    expect(await checkAnthropicKey(KEY, respond(401))).toEqual(err("rejected"));
    expect(await checkAnthropicKey(KEY, respond(403))).toEqual(err("rejected"));
  });

  it("calls Anthropic unreachable when it can't answer", async () => {
    expect(await checkAnthropicKey(KEY, respond(529))).toEqual(err("unreachable"));
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await checkAnthropicKey(KEY, offline)).toEqual(err("unreachable"));
  });

  it("sends the key only to Anthropic", async () => {
    const fetchFn = respond(200);
    await checkAnthropicKey(KEY, fetchFn);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).origin).toBe("https://api.anthropic.com");
    expect(new Headers(init.headers).get("x-api-key")).toBe(KEY);
  });
});

describe("the AI key", () => {
  const live: KeyCheck = async () => ok(undefined);
  const rejected: KeyCheck = async () => err("rejected");
  const aiKey = (check: KeyCheck, envKey?: string) => createAiKey({ store: createKeyStore(dataDir), envKey, check });

  it("is missing until one is saved", async () => {
    expect(await aiKey(live).status()).toEqual({ state: "missing" });
    expect(await aiKey(live).key()).toBeNull();
  });

  it("saves a key Anthropic accepts and shows only its last four characters", async () => {
    const result = await aiKey(live).save(KEY);
    expect(result).toEqual(ok({ state: "live", source: "saved", hint: "a1B2" }));
    expect(await aiKey(live).key()).toBe(KEY);
    expect(JSON.stringify(await aiKey(live).status())).not.toContain("secret");
  });

  it("doesn't save a key Anthropic refuses", async () => {
    expect(await aiKey(rejected).save(KEY)).toEqual(err("rejected"));
    expect(await aiKey(live).status()).toEqual({ state: "missing" });
  });

  it("trims spaces and quotes around a pasted key", async () => {
    await aiKey(live).save(`  ${KEY}\n`);
    expect(await aiKey(live).key()).toBe(KEY);
    await aiKey(live).save(`"${KEY}"`);
    expect(await aiKey(live).key()).toBe(KEY);
    await aiKey(live).save(`'${KEY}' `);
    expect(await aiKey(live).key()).toBe(KEY);
  });

  it("reports a saved key Anthropic no longer accepts", async () => {
    await aiKey(live).save(KEY);
    expect(await aiKey(rejected).status()).toEqual({ state: "rejected", source: "saved", hint: "a1B2" });
  });

  it("is missing again once removed", async () => {
    await aiKey(live).save(KEY);
    await aiKey(live).remove();
    expect(await aiKey(live).status()).toEqual({ state: "missing" });
  });

  it("uses a key from the environment over a saved one, and can't be changed here", async () => {
    await aiKey(live).save(KEY);
    const fromEnv = aiKey(live, "sk-ant-env-key-ZZ99");
    expect(await fromEnv.key()).toBe("sk-ant-env-key-ZZ99");
    expect(await fromEnv.status()).toEqual({ state: "live", source: "env", hint: "ZZ99" });
    expect(await fromEnv.save(KEY)).toEqual(err("from-env"));
    expect(await readFile(join(dataDir, "secrets.json"), "utf8")).toContain(KEY);
  });
});
