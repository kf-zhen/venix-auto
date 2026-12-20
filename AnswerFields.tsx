import {
  ANSWER_CHOICES,
  ANSWER_LABELS,
  answerText,
  effectiveAnswers,
  workAuthorization,
  type AnswerOverrides,
  type Answers,
  type ChoiceQuestion,
} from "../../core/answers/answers";
import { SelectField, TextField } from "@/components/profile-form/inputs";

const CHOICE_QUESTIONS = Object.keys(ANSWER_CHOICES) as ChoiceQuestion[];

const yesNo = (b: boolean) => (b ? "Yes" : "No");

/** What the usual yes/no work authorization questions will be answered. */
function authorizationHint(status: Answers["workAuthorization"]) {
  const a = workAuthorization(status);
  return a ? `Authorized to work in the US: ${yesNo(a.authorized)}. Needs sponsorship: ${yesNo(a.needsSponsorship)}.` : undefined;
}

type Props =
  | { value: Answers; onChange: (v: Answers) => void; common?: undefined }
  /** A profile's own answers: any question left on "Common answer" follows the common answers. */
  | { value: AnswerOverrides; onChange: (v: AnswerOverrides) => void; common: Answers };

export function AnswerFields(props: Props) {
  const { value, common } = props;
  const shown = common ? effectiveAnswers(common, value) : (value as Answers);

  const set = <Q extends keyof Answers>(q: Q, v: Answers[Q] | undefined) => {
    if (common) {
      const { [q]: _, ...rest } = value;
      (props.onChange as (v: AnswerOverrides) => void)(v === undefined ? rest : { ...rest, [q]: v });
    } else (props.onChange as (v: Answers) => void)({ ...(value as Answers), [q]: v });
  };

  const commonOption = (q: keyof Answers) => (common ? [["", `Common answer: ${answerText(q, common[q])}`] as const] : []);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {CHOICE_QUESTIONS.map((q) => (
        <SelectField
          key={q}
          label={ANSWER_LABELS[q]}
          value={value[q] ?? ""}
          onChange={(v) => set(q, (v || undefined) as Answers[typeof q] | undefined)}
          options={[...commonOption(q), ...Object.entries(ANSWER_CHOICES[q])]}
          hint={q === "workAuthorization" ? authorizationHint(shown.workAuthorization) : undefined}
        />
      ))}
      <TextField
        blankIsFine
        label={ANSWER_LABELS.noticePeriod}
        value={value.noticePeriod ?? ""}
        placeholder={common ? `Common answer: ${common.noticePeriod}` : undefined}
        onChange={(v) => set("noticePeriod", common && !v ? undefined : v)}
      />
      <TextField
        blankIsFine
        label={ANSWER_LABELS.salaryExpectation}
        type="number"
        min={0}
        step={1000}
        value={value.salaryExpectation === undefined ? "" : String(value.salaryExpectation)}
        placeholder={common ? `Common answer: ${answerText("salaryExpectation", common.salaryExpectation)}` : undefined}
        onChange={(v) => set("salaryExpectation", v === "" ? (common ? undefined : 0) : Math.max(0, Math.round(Number(v))))}
      />
    </div>
  );
}
