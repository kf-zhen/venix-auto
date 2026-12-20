import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { isDark, nextChoice, savedChoice, THEME_KEY, type ThemeChoice } from "../theme";

const SYSTEM_DARK = "(prefers-color-scheme: dark)";

const SHOWN: Record<ThemeChoice, { label: string; Icon: typeof Sun }> = {
  system: { label: "Theme: same as the system", Icon: Monitor },
  light: { label: "Theme: light", Icon: Sun },
  dark: { label: "Theme: dark", Icon: Moon },
};

function apply(choice: ThemeChoice) {
  const dark = isDark(choice, matchMedia(SYSTEM_DARK).matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function ThemeToggle() {
  const [choice, setChoice] = useState(() => savedChoice(localStorage.getItem(THEME_KEY)));

  useEffect(() => {
    apply(choice);
    if (choice !== "system") return;
    const system = matchMedia(SYSTEM_DARK);
    const follow = () => apply(choice);
    system.addEventListener("change", follow);
    return () => system.removeEventListener("change", follow);
  }, [choice]);

  const choose = () => {
    const next = nextChoice(choice);
    localStorage.setItem(THEME_KEY, next);
    setChoice(next);
  };

  const { label, Icon } = SHOWN[choice];
  return (
    <Button variant="ghost" size="icon" onClick={choose} aria-label={label} title={label}>
      <Icon />
    </Button>
  );
}
