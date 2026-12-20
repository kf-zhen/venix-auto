export type ThemeChoice = "system" | "light" | "dark";

export const THEME_KEY = "pingpong-theme";

const ORDER: ThemeChoice[] = ["system", "light", "dark"];

export function isDark(choice: ThemeChoice, systemDark: boolean): boolean {
  return choice === "system" ? systemDark : choice === "dark";
}

export function savedChoice(stored: string | null): ThemeChoice {
  return ORDER.find((c) => c === stored) ?? "system";
}

export function nextChoice(choice: ThemeChoice): ThemeChoice {
  return ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length] ?? "system";
}
