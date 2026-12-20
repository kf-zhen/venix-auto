import type { AvatarColor } from "../../core/profiles/avatar";
import { cn } from "@/lib/utils";

// Full class names so Tailwind sees them.
const BG: Record<AvatarColor, string> = {
  slate: "bg-slate-500",
  red: "bg-red-500",
  orange: "bg-orange-500",
  amber: "bg-amber-500",
  lime: "bg-lime-600",
  emerald: "bg-emerald-500",
  teal: "bg-teal-500",
  sky: "bg-sky-500",
  blue: "bg-blue-500",
  violet: "bg-violet-500",
  fuchsia: "bg-fuchsia-500",
  rose: "bg-rose-500",
};

const SIZE = { sm: "size-10 text-sm", md: "size-14 text-lg", lg: "size-20 text-2xl" } as const;

export function ProfileAvatar(props: {
  initials: string;
  color: AvatarColor;
  size?: keyof typeof SIZE;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none",
        BG[props.color],
        SIZE[props.size ?? "md"],
        props.className,
      )}
    >
      {props.initials || "?"}
    </span>
  );
}

export const avatarBg = BG;
