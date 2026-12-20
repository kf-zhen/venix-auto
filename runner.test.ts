import { describe, expect, it } from "vitest";
import type { JobPosting, ReadJobError } from "../jobs/posting";
import { err, ok, type Result } from "../result";
import type { BatchMode, JobFailure, JobOutcome, OnStage } from "./apply";
import { canStop, createBatchRunner, type BatchItem } from "./runner";

/** A stage the test ends when it chooses. */
type Pending<T, A> = A & { done: (r: T) => void };
type Read = Pending<Result<JobPosting, ReadJobError>, { url: string }>;
type Prepare = Pending<Result<JobPosting, JobFailure>, { key: string; profileId: string; onStage: OnStage; stopped: () => boolean }>;
type Finish = Pending<Result<JobOutcome, JobFailure>, { key: string; profileId: string; mode: BatchMode; onStage: OnStage }>;

const job = (n: number) => ({ url: `https://job-boards.greenhouse.io/acme/jobs/${n}`, key: `greenhouse-${n}` });
const posting = (n: number): JobPosting => ({ ...job(n), ats: "greenhouse", formUrl: job(n).url, title: `Engineer ${n}`, company: "Acme", location: "", description: "", fields: [] });
const outcome = (key: string): JobOutcome => ({ postingKey: key, title: "", company: "", filled: 1, notFilled: 0, leftForYou: 0 });

/** A runner whose reads, writes and fills each wait until the test ends them. The prepared job is the posting itself. */
function setup() {
  const reads: Read[] = [];
  const prepares: Prepare[] = [];
  const finishes: Finish[] = [];
  const runner = createBatchRunner<JobPosting>({
    read: (url) => new Promise((done) => void reads.push({ url, done })),
    prepare: (p, profileId, onStage, stopped) => new Promise((done) => void prepares.push({ key: p.key, profileId, onStage, stopped, done })),
    finish: (p, profileId, onStage, mode) => new Promise((done) => void finishes.push({ key: p.key, profileId, mode, onStage, done })),
  });
  return { runner, reads, prepares, finishes };
}

const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const statuses = (items: BatchItem[]) => items.map((i) => `${i.profileId}:${i.key}:${i.status}`);
const states = (items: BatchItem[]) => items.map((i) => i.status);
const num = (r: { url: string }) => Number(r.url.split("/").at(-1));

/** Ends each read with its job, in turn, until no read is left. */
async function readAll(reads: Read[]) {
  for (let i = 0; i < reads.length; i++) {
    reads[i]!.done(ok(posting(num(reads[i]!))));
    await tick();
  }
}
const prepared = (p: Prepare) => p.done(ok(posting(Number(p.key.split("-")[1]))));

describe("Running jobs in stages", () => {
  it("given several jobs, then they are read one at a time, and each read job shows its title", async () => {
    const { runner, reads } = setup();
    runner.add([job(1), job(2)], ["ann"], "review");
    await tick();
    expect(reads.map(num)).toEqual([1]);
    reads[0]!.done(ok(posting(1)));
    await tick();
    expect(reads.map(num)).toEqual([1, 2]);
    expect(runner.items()[0]).toMatchObject({ title: "Engineer 1", company: "Acme" });
  });

  it("given the same job for two profiles, then it is read once and both profiles go on with it", async () => {
    const { runner, reads, prepares } = setup();
    runner.add([job(1)], ["ann", "bob"], "review");
    await tick();
    reads[0]!.done(ok(posting(1)));
    await tick();
    expect(reads).toHaveLength(1);
    expect(prepares.map((p) => p.profileId)).toEqual(["ann", "bob"]);
  });

  it("given several jobs for one profile, then up to 3 are written at once while one fills, and the rest wait", async () => {
    const { runner, reads, prepares, finishes } = setup();
    runner.add([1, 2, 3, 4, 5].map(job), ["ann"], "review");
    await tick();
    await readAll(reads);
    expect(prepares.map((p) => p.key)).toEqual(["greenhouse-1", "greenhouse-2", "greenhouse-3"]);

    prepared(prepares[0]!);
    await tick();
    expect(finishes.map((f) => f.key)).toEqual(["greenhouse-1"]);
    expect(prepares.map((p) => p.key)).toContain("greenhouse-4");

    prepared(prepares[1]!);
    await tick();
    expect(finishes).toHaveLength(1);
    expect(states(runner.items()).slice(0, 2)).toEqual(["filling", "ready"]);
  });

  it("given a profile's Chrome becomes free, then it fills whichever job was ready first", async () => {
    const { runner, reads, prepares, finishes } = setup();
    runner.add([1, 2, 3].map(job), ["ann"], "review");
    await tick();
    await readAll(reads);
    prepared(prepares[0]!);
    await tick();
    prepared(prepares[2]!);
    await tick();
    prepared(prepares[1]!);
    await tick();
    finishes[0]!.done(ok(outcome("greenhouse-1")));
    await tick();
    expect(finishes.map((f) => f.key)).toEqual(["greenhouse-1", "greenhouse-3"]);
    expect(runner.items()[0]).toMatchObject({ status: "filled", outcome: outcome("greenhouse-1") });
  });

  it("given two profiles, then each fills its own jobs at the same time", async () => {
    const { runner, reads, prepares, finishes } = setup();
    runner.add([job(1), job(2)], ["ann", "bob"], "review");
    await tick();
    await readAll(reads);
    for (const p of prepares) prepared(p);
    await tick();
    expect(finishes.map((f) => f.profileId).sort()).toEqual(["ann", "bob"]);
  });

  it("given a job that can't be read, written or filled, then it shows why and the others go on", async () => {
    const { runner, reads, prepares, finishes } = setup();
    runner.add([1, 2, 3].map(job), ["ann"], "review");
    await tick();
    reads[0]!.done(err("not-found"));
    await tick();
    for (let i = 1; i < reads.length; i++) {
      reads[i]!.done(ok(posting(num(reads[i]!))));
      await tick();
    }
    prepares[0]!.done(err({ error: "write-failed", message: "overloaded" }));
    prepared(prepares[1]!);
    await tick();
    finishes[0]!.done(err({ error: "fill-failed", message: "Chrome closed" }));
    await tick();
    expect(runner.items().map((i) => i.failure?.error)).toEqual(["not-found", "write-failed", "fill-failed"]);
  });

  it("given a job the profile applied to before, then it shows as skipped, not failed", async () => {
    const { runner, reads, prepares } = setup();
    runner.add([job(1)], ["ann"], "review");
    await tick();
    await readAll(reads);
    prepares[0]!.done(err({ error: "applied-before", at: "2026-12-19T10:00:00.000Z", confirmed: true }));
    await tick();
    expect(statuses(runner.items())).toEqual(["ann:greenhouse-1:skipped"]);
  });

  it("given stop, then jobs waiting or ready to fill stop, writes running finish and stop, and the fill running finishes", async () => {
    const { runner, reads, prepares, finishes } = setup();
    runner.add([1, 2, 3, 4, 5].map(job), ["ann"], "review");
    await tick();
    await readAll(reads);
    prepared(prepares[0]!);
    await tick();
    prepared(prepares[1]!);
    prepares[2]!.onStage("writing");
    await tick();
    expect(runner.items().filter(canStop)).toHaveLength(4);
    runner.stop();
    expect(runner.items().filter(canStop)).toHaveLength(0);
    expect(states(runner.items())).toEqual(["filling", "stopped", "writing", "stopped", "stopped"]);
    expect(prepares.slice(3).map((p) => p.stopped())).toEqual([true, true]);

    prepared(prepares[2]!);
    finishes[0]!.done(ok(outcome("greenhouse-1")));
    await tick();
    expect(finishes).toHaveLength(1);
    expect(states(runner.items())).toEqual(["filled", "stopped", "stopped", "stopped", "stopped"]);
  });

  it("given a job already waiting or running for a profile, then adding it again for that profile is skipped", async () => {
    const { runner } = setup();
    runner.add([job(1), job(2)], ["ann"], "review");
    runner.add([job(2), job(3)], ["ann", "bob"], "review");
    await tick();
    expect(statuses(runner.items()).map((s) => s.replace(/:[a-z]+$/, ""))).toEqual([
      "ann:greenhouse-1",
      "ann:greenhouse-2",
      "ann:greenhouse-3",
      "bob:greenhouse-2",
      "bob:greenhouse-3",
    ]);
  });

  it("given a job stopped while it is still being written, then it can be added again at once", async () => {
    const { runner, reads, prepares } = setup();
    runner.add([job(1)], ["ann"], "review");
    await tick();
    await readAll(reads);
    prepares[0]!.onStage("writing");
    runner.stop();
    runner.add([job(1)], ["ann"], "review");
    expect(states(runner.items())).toEqual(["writing", "reading"]);
  });

  it("given a change to any job, then listeners hear the whole list", async () => {
    const { runner, reads } = setup();
    const heard: string[][] = [];
    runner.subscribe((items) => heard.push(statuses(items)));
    runner.add([job(1)], ["ann"], "review");
    await tick();
    reads[0]!.done(err("not-found"));
    await tick();
    expect(heard.flat()).toContain("ann:greenhouse-1:reading");
    expect(heard.at(-1)).toEqual(["ann:greenhouse-1:failed"]);
  });

  it("given auto mode, then each job is filled in auto mode, and a sent form shows as submitted", async () => {
    const { runner, reads, prepares, finishes } = setup();
    runner.add([job(1), job(2)], ["ann"], "auto");
    await tick();
    await readAll(reads);
    for (const p of prepares) prepared(p);
    await tick();
    expect(finishes[0]!.mode).toBe("auto");
    finishes[0]!.done(ok({ ...outcome("greenhouse-1"), submit: { submitted: true, confirmation: "Thanks" } }));
    await tick();
    finishes[1]!.done(ok({ ...outcome("greenhouse-2"), submit: { submitted: false, reason: "captcha", detail: "", clicked: true } }));
    await tick();
    expect(statuses(runner.items())).toEqual(["ann:greenhouse-1:submitted", "ann:greenhouse-2:filled"]);
  });
});
