import { describe, expect, it } from "vitest";
import { deleteConfirmed, notEntered, stopsEnter, unsaved } from "./profile-edit";

describe("profile editing", () => {
  it("deletes a profile only once its full name is typed", () => {
    expect(deleteConfirmed("", "Jane Doe")).toBe(false);
    expect(deleteConfirmed("Jane", "Jane Doe")).toBe(false);
    expect(deleteConfirmed(" Jane Doe ", "Jane Doe")).toBe(true);
  });

  it("doesn't save on Enter in a one-line box, but leaves Enter alone on buttons and in multi-line boxes", () => {
    expect(stopsEnter("INPUT")).toBe(true);
    expect(stopsEnter("BUTTON")).toBe(false);
    expect(stopsEnter("TEXTAREA")).toBe(false);
  });

  it("has unsaved changes when a value differs from the saved one, but not once it is put back", () => {
    const saved = { name: "Jane", skills: ["Go"], address: { zip: "" } };
    expect(unsaved(saved, { ...saved })).toBe(false);
    expect(unsaved(saved, { ...saved, address: { zip: "10001" } })).toBe(true);
    expect(unsaved(saved, { ...saved, skills: ["Go", "Rust"] })).toBe(true);
    expect(unsaved(saved, { address: { zip: "" }, skills: ["Go"], name: "Jane" })).toBe(false);
  });

  it("counts a field as not entered when it is blank or only spaces, or a list with nothing in it", () => {
    expect(notEntered("")).toBe(true);
    expect(notEntered("   ")).toBe(true);
    expect(notEntered([])).toBe(true);
    expect(notEntered("jane@example.com")).toBe(false);
    expect(notEntered(["Go"])).toBe(false);
  });
});
