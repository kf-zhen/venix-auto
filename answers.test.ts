import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS, effectiveAnswers, workAuthorization } from "./answers";

describe("a profile's answers", () => {
  it("given no overrides, then the profile answers with the common answers", () => {
    expect(effectiveAnswers(DEFAULT_ANSWERS, {})).toEqual(DEFAULT_ANSWERS);
  });

  it("given an override, then that answer is the profile's own and the rest stay common", () => {
    const answers = effectiveAnswers(DEFAULT_ANSWERS, { workAuthorization: "h1b", salaryExpectation: 180000 });
    expect(answers).toEqual({ ...DEFAULT_ANSWERS, workAuthorization: "h1b", salaryExpectation: 180000 });
  });
});

describe("work authorization questions", () => {
  it("given a citizen or a green card, then authorized and no sponsorship needed", () => {
    expect(workAuthorization("us-citizen")).toEqual({ authorized: true, needsSponsorship: false });
    expect(workAuthorization("permanent-resident")).toEqual({ authorized: true, needsSponsorship: false });
  });

  it("given a work visa, then authorized but sponsorship needed", () => {
    expect(workAuthorization("h1b")).toEqual({ authorized: true, needsSponsorship: true });
    expect(workAuthorization("opt")).toEqual({ authorized: true, needsSponsorship: true });
  });

  it("given no right to work yet, then not authorized and sponsorship needed", () => {
    expect(workAuthorization("needs-visa")).toEqual({ authorized: false, needsSponsorship: true });
  });

  it("given declining, then neither is answered", () => {
    expect(workAuthorization("decline")).toBeNull();
  });
});
