import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Answers } from "../../core/answers/answers";
import { AnswerFields } from "@/components/AnswerFields";
import { useCommonAnswers } from "@/answers";
import { api } from "@/api";
import { SaveBar } from "./NewProfilePage";

export function AnswersPage() {
  const answers = useCommonAnswers();
  if (!answers.data) return null;
  return <AnswersForm initial={answers.data} />;
}

function AnswersForm({ initial }: { initial: Answers }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.answers.$put({ json: value });
      if (!res.ok) throw new Error("Could not save the answers.");
      return res.json();
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(["answers"], saved);
      navigate("/");
    },
  });

  return (
    <section className="space-y-8">
      <Link to="/" className="text-sm text-muted-foreground hover:underline">
        ← Profiles
      </Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Common answers</h1>
        <p className="text-sm text-muted-foreground">
          Every profile gives these answers on application forms, unless the profile has its own.
        </p>
      </div>
      <form
        className="space-y-8"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <AnswerFields value={value} onChange={setValue} />
        <SaveBar error={save.error?.message} pending={save.isPending} label="Save answers" onCancel={() => navigate("/")} />
      </form>
    </section>
  );
}
