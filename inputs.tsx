import { useEffect, useId, useState, type ComponentProps } from "react";
import type { Period, YearMonth } from "../../../core/profiles/details";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { NOT_ENTERED_BOX, notEntered } from "@/profile-edit";

export function TextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  className?: string;
  hint?: string;
  /** Left blank on purpose, as an answer that follows the common one: not marked as not entered. */
  blankIsFine?: boolean;
} & Pick<ComponentProps<"input">, "type" | "placeholder" | "autoFocus" | "inputMode" | "maxLength" | "min" | "step">) {
  const id = useId();
  const { label, value, onChange, multiline, className, hint, blankIsFine, ...rest } = props;
  const box = cn(!blankIsFine && notEntered(value) && NOT_ENTERED_BOX);
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea id={id} className={box} value={value} onChange={(e) => onChange(e.target.value)} rows={4} />
      ) : (
        <Input id={id} className={box} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A fixed set of choices: [value, label] pairs. */
export function SelectField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <select id={id} className={cn(selectClass, "w-full")} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

const split = (text: string, separator: "\n" | ",") =>
  text
    .split(separator)
    .map((s) => s.trim())
    .filter(Boolean);

/** A list edited as text: one item per line, or comma separated. */
export function ListField(props: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  separator: "\n" | ",";
  hint?: string;
  rows?: number;
}) {
  const id = useId();
  const join = (items: string[]) => items.join(props.separator === "," ? ", " : "\n");
  const [draft, setDraft] = useState(() => join(props.value));

  // Follow changes made outside this field (for example a resume sync), but keep what the user is typing.
  useEffect(() => {
    if (JSON.stringify(split(draft, props.separator)) !== JSON.stringify(props.value)) setDraft(join(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Textarea
        id={id}
        className={cn(notEntered(draft) && NOT_ENTERED_BOX)}
        value={draft}
        rows={props.rows ?? 3}
        onChange={(e) => {
          setDraft(e.target.value);
          props.onChange(split(e.target.value, props.separator));
        }}
      />
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

function MonthYear(props: { label: string; value: YearMonth | null; onChange: (v: YearMonth | null) => void; disabled?: boolean }) {
  // Kept locally so a month picked before the year is not lost.
  const [yearText, setYearText] = useState(props.value ? String(props.value.year) : "");
  const [month, setMonth] = useState(props.value?.month ?? null);
  useEffect(() => {
    if (!props.value) return;
    setYearText(String(props.value.year));
    setMonth(props.value.month);
  }, [props.value?.year, props.value?.month]);

  const emit = (year: string, m: number | null) => props.onChange(/^\d{4}$/.test(year) ? { year: Number(year), month: m } : null);

  return (
    <fieldset className="space-y-1.5" disabled={props.disabled}>
      <legend className="text-sm font-medium">{props.label}</legend>
      <div className="flex gap-2">
        <select
          aria-label={`${props.label} month`}
          className={selectClass}
          value={month ?? ""}
          onChange={(e) => {
            const m = e.target.value ? Number(e.target.value) : null;
            setMonth(m);
            emit(yearText, m);
          }}
        >
          <option value="">—</option>
          {MONTHS.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </select>
        <Input
          aria-label={`${props.label} year`}
          className="w-24"
          inputMode="numeric"
          placeholder="Year"
          value={yearText}
          onChange={(e) => {
            setYearText(e.target.value);
            emit(e.target.value, month);
          }}
        />
      </div>
    </fieldset>
  );
}

export function PeriodField(props: { value: Period; onChange: (p: Period) => void; currentLabel: string }) {
  const id = useId();
  const { value, onChange } = props;
  return (
    <div className="flex flex-wrap items-end gap-4">
      <MonthYear label="Start" value={value.start} onChange={(start) => onChange({ ...value, start })} />
      <MonthYear label="End" value={value.end} onChange={(end) => onChange({ ...value, end })} disabled={value.current} />
      <div className="flex h-9 items-center gap-2">
        <Checkbox
          id={id}
          checked={value.current}
          onCheckedChange={(checked) => onChange({ ...value, current: checked === true, end: checked === true ? null : value.end })}
        />
        <Label htmlFor={id}>{props.currentLabel}</Label>
      </div>
    </div>
  );
}
