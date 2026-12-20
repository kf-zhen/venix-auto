import { describe, expect, it } from "vitest";
import { isDark, nextChoice, savedChoice } from "./theme";

describe("theme", () => {
  it("follows the system when the user hasn't chosen", () => {
    expect(isDark("system", true)).toBe(true);
    expect(isDark("system", false)).toBe(false);
  });

  it("uses the user's choice over the system", () => {
    expect(isDark("dark", false)).toBe(true);
    expect(isDark("light", true)).toBe(false);
  });

  it("treats a missing or unknown saved choice as following the system", () => {
    expect(savedChoice(null)).toBe("system");
    expect(savedChoice("purple")).toBe("system");
    expect(savedChoice("dark")).toBe("dark");
  });

  it("cycles through every choice and back", () => {
    const seen = ["system", nextChoice("system"), nextChoice(nextChoice("system"))];
    expect(new Set(seen).size).toBe(3);
    expect(nextChoice(nextChoice(nextChoice("system")))).toBe("system");
  });
});
