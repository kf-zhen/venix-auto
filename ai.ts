import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiStatus } from "../core/ai/key";
import { api } from "@/api";

const KEY_ERRORS: Record<string, string> = {
  rejected: "Anthropic didn't accept this key. Check it and paste it again.",
  unreachable: "Couldn't reach Anthropic to check the key. Check your connection and try again.",
  "from-env": "The key comes from ANTHROPIC_API_KEY in the environment; change it there.",
  forbidden: "This request came from another website and was refused.",
};

const keyError = ({ error }: { error?: unknown }) =>
  new Error((typeof error === "string" && KEY_ERRORS[error]) || "Couldn't save the key.");

/** The Anthropic key's state, checked with Anthropic once per page load. */
export function useAiStatus() {
  return useQuery({
    queryKey: ["ai"],
    queryFn: async (): Promise<AiStatus> => (await api.ai.$get()).json(),
    staleTime: Infinity,
    retry: false,
  });
}

export function useSaveKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (key: string): Promise<AiStatus> => {
      const res = await api.ai.key.$put({ json: { key } });
      const body = await res.json();
      if ("error" in body) throw keyError(body);
      return body;
    },
    onSuccess: (status) => queryClient.setQueryData(["ai"], status),
  });
}

export function useRemoveKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<AiStatus> => {
      const res = await api.ai.key.$delete();
      const body = await res.json();
      if ("error" in body) throw keyError(body);
      return body;
    },
    onSuccess: (status) => queryClient.setQueryData(["ai"], status),
  });
}
