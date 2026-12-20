// Compares models and effort levels for reading resumes.
//   npx tsx scripts/eval-resume-reader.ts <resume.pdf>...
// Every config reads every resume. Each answer is checked against the PDF text (copied text must be
// found there) and against the reference config. Answers go to data/evals/ (git-ignored: resume content).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { anthropic } from "@ai-sdk/anthropic";
import type { ProfileDetails } from "../src/core/profiles/details";
import { formatPeriod } from "../src/core/profiles/sync";
import { pdfText } from "../src/core/resume/pdf";
import { readResume, type ResumeReader } from "../src/core/resume/parse";

try {
  process.loadEnvFile();
} catch {}

type Config = { model: string; effort: NonNullable<ResumeReader["effort"]> };
const REFERENCE: Config = { model: "claude-opus-5-5", effort: "high" };
const CONFIGS: Config[] = (process.env.EVAL_CONFIGS ?? "claude-opus-5-5/medium,claude-opus-5-5/low,claude-sonnet-5-5/low,claude-haiku-5-5/medium,claude-haiku-5-5/low")
  .split(",")
  .map((s) => {
    const [model, effort] = s.split("/") as [string, Config["effort"]];
    return { model, effort };
  });
CONFIGS.unshift(REFERENCE);
/** How many times each config reads each resume, to see how stable it is. */
const REPEAT = Number(process.env.EVAL_REPEAT ?? 1);
/** USD per million input / output tokens. */
const PRICE: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const label = (c: Config) => `${c.model.replace("claude-", "")}/${c.effort}`;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[•▪◦·]/g, " ")
    .replace(/-\s+/g, "-")
    .replace(/\s+/g, " ")
    .trim();

/** Strings that must be copied from the resume. */
function copiedText(d: ProfileDetails): string[] {
  return [
    d.summary,
    ...d.skills.flatMap((g) => [g.category, ...g.items]),
    ...d.experience.flatMap((e) => [e.company, e.title, ...e.projects.flatMap((p) => [p.name, p.description, ...p.bullets])]),
    ...d.education.flatMap((e) => [e.college]),
  ].filter(Boolean);
}

/** One line per fact, for comparing two answers. */
function facts(d: ProfileDetails): Set<string> {
  const out: string[] = Object.entries(d.personal).map(([k, v]) => `personal.${k}=${norm(v)}`);
  out.push(`summary=${norm(d.summary)}`);
  for (const g of d.skills) for (const i of g.items) out.push(`skill[${norm(g.category)}]=${norm(i)}`);
  for (const e of d.experience) {
    const key = `job[${norm(e.company)}]`;
    out.push(`${key}.title=${norm(e.title)}`, `${key}.location=${norm(e.location)}`, `${key}.period=${formatPeriod(e.period)}`);
    for (const p of e.projects) {
      out.push(`${key}.project=${norm(p.name)} | ${norm(p.description)}`);
      for (const b of p.bullets) out.push(`${key}.bullet=${norm(b)}`);
    }
  }
  for (const e of d.education) {
    const key = `school[${norm(e.college)}]`;
    out.push(`${key}=${norm(e.degree)} | ${norm(e.major)} | ${norm(e.location)} | ${formatPeriod(e.period)}`);
  }
  return new Set(out);
}

type Run = { config: Config; resume: string; details?: ProfileDetails; error?: string; firstMs: number; totalMs: number; cost: number };

async function run(config: Config, resume: string, text: string): Promise<Run> {
  const t0 = performance.now();
  let firstMs = NaN;
  try {
    for await (const e of readResume(text, { model: anthropic(config.model), effort: config.effort })) {
      if (e.type === "partial" && Number.isNaN(firstMs) && e.details.personal.firstName) firstMs = performance.now() - t0;
      if (e.type === "done") {
        const [i, o] = PRICE[config.model]!;
        const cost = (e.usage.inputTokens * i + e.usage.outputTokens * o) / 1e6;
        return { config, resume, details: e.details, firstMs, totalMs: performance.now() - t0, cost };
      }
    }
    throw new Error("no result");
  } catch (e) {
    return { config, resume, error: e instanceof Error ? e.message : String(e), firstMs, totalMs: performance.now() - t0, cost: 0 };
  }
}

async function pool<T>(tasks: (() => Promise<T>)[], size: number): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < tasks.length) {
        const i = next++;
        results[i] = await tasks[i]!();
      }
    }),
  );
  return results;
}

const files = process.argv.slice(2);
const texts = new Map<string, string>();
for (const f of files) {
  const t = await pdfText(new Uint8Array(await readFile(f)));
  if (!t.ok) throw new Error(`${f}: not a PDF`);
  texts.set(basename(f), t.value);
}

const runs = await pool(
  CONFIGS.flatMap((c) =>
    [...texts].flatMap(([name, text]) => Array.from({ length: c === REFERENCE ? 1 : REPEAT }, () => () => run(c, name, text))),
  ),
  6,
);

const outDir = join("data", "evals", new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, "runs.json"), JSON.stringify(runs, null, 2));

const report: string[] = [];
for (const config of CONFIGS) {
  const mine = runs.filter((r) => r.config === config);
  let notFound = 0;
  let missing = 0;
  let extra = 0;
  let refFacts = 0;
  const notes: string[] = [];
  for (const r of mine) {
    if (!r.details) {
      notes.push(`  ${r.resume}: ERROR ${r.error}`);
      continue;
    }
    const source = norm(texts.get(r.resume)!);
    for (const s of copiedText(r.details))
      if (!source.includes(norm(s))) {
        notFound++;
        notes.push(`  ${r.resume}: not in PDF: ${s.slice(0, 90)}`);
      }
    const ref = runs.find((x) => x.config === REFERENCE && x.resume === r.resume)?.details;
    if (ref && config !== REFERENCE) {
      const [a, b] = [facts(ref), facts(r.details)];
      refFacts += a.size;
      for (const f of a) if (!b.has(f)) (missing++, notes.push(`  ${r.resume}: - ${f.slice(0, 110)}`));
      for (const f of b) if (!a.has(f)) (extra++, notes.push(`  ${r.resume}: + ${f.slice(0, 110)}`));
    }
  }
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(xs.length, 1);
  const ok = mine.filter((r) => r.details);
  report.push(
    `${label(config).padEnd(18)} first field ${(avg(ok.map((r) => r.firstMs)) / 1000).toFixed(1)}s  total ${(avg(ok.map((r) => r.totalMs)) / 1000).toFixed(1)}s  ` +
      `$${avg(ok.map((r) => r.cost)).toFixed(4)}/resume  errors ${mine.length - ok.length}  not-in-PDF ${notFound}` +
      (config === REFERENCE ? "  (reference)" : `  vs reference: -${missing} +${extra} of ${refFacts} facts`),
    ...notes,
  );
}
await writeFile(join(outDir, "report.txt"), report.join("\n") + "\n");
console.log(report.join("\n"));
console.log(`\nAnswers in ${outDir}`);
