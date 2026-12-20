import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { listedPlaces } from "../core/profiles/address-lists";
import { MIN_QUERY, stillSearching, type AddressSuggestion, type Near, type SearchedField } from "../core/profiles/address-search";
import type { Address } from "../core/profiles/private";
import { api } from "@/api";

/** Waits this long after the last keystroke before searching, so typing doesn't send a search per letter. */
const TYPING_PAUSE_MS = 300;

/** The address fields that suggest places; line 2 (apartment, suite) is the person's own. */
export type SuggestingField = Exclude<keyof Address, "line2">;

function useSettled(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

export type PlaceSuggestions = { suggestions: AddressSuggestion[]; searching: boolean };

/** Places found online once typing pauses on `text`; none while it is short, typing goes on or the search fails. */
function useOnlineSearch(text: string, field: SearchedField, near: Near, enabled: boolean): PlaceSuggestions {
  const query = useSettled(text);
  const search = useQuery({
    queryKey: ["address-search", field, query, near.state ?? "", near.country ?? ""],
    queryFn: async (): Promise<AddressSuggestion[]> => {
      const res = await api["address-search"].$get({
        query: { q: query, field, ...(near.state && { state: near.state }), ...(near.country && { country: near.country }) },
      });
      const body = await res.json();
      if ("error" in body) throw new Error("Address search is unavailable.");
      return body;
    },
    // Only once typing has paused on what is in the box now; a closed box (text "") never searches.
    enabled: enabled && query.length >= MIN_QUERY && query === text,
    staleTime: Infinity,
    retry: false,
  });
  return {
    suggestions: search.isSuccess && query === text ? search.data : [],
    searching: enabled && stillSearching({ typed: text, settled: query, fetching: search.isFetching }),
  };
}

/**
 * Places for an address field matching what is in it, those near the profile's place first. States and
 * countries come from the built-in lists at once; the rest are searched online, sending only the text.
 */
export function usePlaceSuggestions(text: string, field: SuggestingField, near: Near): PlaceSuggestions {
  const typed = text.trim();
  const listed = field === "state" || field === "country";
  const online = useOnlineSearch(typed, listed ? "line1" : field, near, !listed);
  return listed ? { suggestions: listedPlaces(field, typed, near), searching: false } : online;
}
