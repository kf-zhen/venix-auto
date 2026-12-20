import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS } from "./answers";
import { createAnswersStore } from "./store";

let dataDir: string;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "pingpong-answers-"));
});
afterEach(() => rm(dataDir, { recursive: true, force: true }));

describe("common answers store", () => {
  it("given nothing saved, then the common answers are the defaults", async () => {
    expect(await createAnswersStore(dataDir).get()).toEqual(DEFAULT_ANSWERS);
  });

  it("when the common answers are saved, then they survive a restart", async () => {
    const answers = { ...DEFAULT_ANSWERS, relocate: "no" as const, salaryExpectation: 170000 };
    await createAnswersStore(dataDir).save(answers);
    expect(await createAnswersStore(dataDir).get()).toEqual(answers);
  });

  it("given answers saved before a question was added or a choice removed, then only those take their default", async () => {
    const { pronouns: _, ...older } = { ...DEFAULT_ANSWERS, gender: "decline", race: "removed-choice" };
    await writeFile(join(dataDir, "answers.json"), JSON.stringify(older));
    expect(await createAnswersStore(dataDir).get()).toEqual({ ...DEFAULT_ANSWERS, gender: "decline" });
  });
});
