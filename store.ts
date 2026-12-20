import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { answersSchema, DEFAULT_ANSWERS, type Answers } from "./answers";

export type AnswersStore = {
  get(): Promise<Answers>;
  save(answers: Answers): Promise<Answers>;
};

/** The common answers, in data/answers.json; questions not saved yet, or no longer valid, take their defaults. */
export function createAnswersStore(dataDir: string): AnswersStore {
  const path = join(dataDir, "answers.json");
  return {
    async get() {
      const saved: Record<string, unknown> = await readFile(path, "utf8").then(JSON.parse, () => ({}));
      const valid = Object.entries(answersSchema.shape).filter(([key, schema]) => schema.safeParse(saved[key]).success);
      return { ...DEFAULT_ANSWERS, ...Object.fromEntries(valid.map(([key]) => [key, saved[key]])) };
    },
    async save(answers) {
      await mkdir(dataDir, { recursive: true });
      await writeFile(path, JSON.stringify(answers, null, 2) + "\n");
      return answers;
    },
  };
}
