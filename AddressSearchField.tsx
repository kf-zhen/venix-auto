import { LoaderCircle } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import type { AddressSuggestion, Near } from "../../../core/profiles/address-search";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePlaceSuggestions, type SuggestingField } from "@/address";
import { cn } from "@/lib/utils";
import { NOT_ENTERED_BOX, notEntered } from "@/profile-edit";

/**
 * An address box offering places of its kind that match what is typed; picking one hands the place back
 * with those above it. Typing stays free: with no suggestions, or the search down, it is a plain text box.
 */
export function AddressSearchField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onPick: (suggestion: AddressSuggestion) => void;
  field: SuggestingField;
  /** Where the address already is, to list nearby places first. */
  near: Near;
  className?: string;
  hint?: string;
}) {
  const id = useId();
  const listId = `${id}-suggestions`;
  // Searches only after typing here, not for an address already saved.
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const found = usePlaceSuggestions(open ? props.value : "", props.field, props.near);
  const suggestions = open ? found.suggestions : [];
  const searching = open && found.searching;
  const shown = suggestions.length > 0;

  const pick = (s: AddressSuggestion) => {
    props.onPick(s);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!shown) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" && suggestions[active]) {
      e.preventDefault();
      pick(suggestions[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className={cn("relative space-y-1.5", props.className)}>
      <Label htmlFor={id}>{props.label}</Label>
      <div className="relative">
        <Input
          id={id}
          className={cn(searching && "pr-8", notEntered(props.value) && NOT_ENTERED_BOX)}
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={listId}
          aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
          value={props.value}
          onChange={(e) => {
            props.onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setOpen(false)}
        />
        {searching && (
          <LoaderCircle
            role="status"
            aria-label="Searching"
            className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
          />
        )}
      </div>
      {shown && (
        <ul id={listId} role="listbox" aria-label={`${props.label} suggestions`} className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border bg-popover text-sm shadow-md">
          {suggestions.map((s, i) => (
            <li
              key={s.label}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={cn("cursor-pointer px-2.5 py-1.5", i === active && "bg-accent text-accent-foreground")}
              // Keeps the box focused, so its blur doesn't close the list before the click lands.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s)}
            >
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}
