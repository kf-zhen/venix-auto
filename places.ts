import { isUsCountry } from "../profiles/private";

export const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  PR: "Puerto Rico",
};

const exactly = (text: string) => new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");

/** A state as a form may list it: by name or by its two-letter code, whichever way the profile has it. */
export function stateMatchers(state: string): RegExp[] {
  const trimmed = state.trim();
  if (!trimmed) return [];
  const code = Object.entries(US_STATES).find(([c, name]) => c === trimmed.toUpperCase() || name.toLowerCase() === trimmed.toLowerCase())?.[0];
  return code ? [exactly(US_STATES[code]!), exactly(code), new RegExp(`^\\s*${US_STATES[code]}\\b`, "i")] : [exactly(trimmed)];
}

/** "US" or "USA" in capitals, U.S., or United States; "us" or "Us" is just a word. */
export const mentionsUs = (text: string) => /\bUSA?\b|\bU\.S\./.test(text) || /united states/i.test(text);

/**
 * State codes that are also country codes ("Berlin, DE", "Bangalore, IN"). After a comma they don't
 * show the job is in the US, so such a job is left as depending on its country. CA is kept: Canadian
 * jobs name the province instead.
 */
const COUNTRY_CODES = new Set(["AL", "AR", "AZ", "CO", "DE", "GA", "ID", "IL", "IN", "LA", "MA", "MD", "ME", "MN", "MO", "MS", "MT", "NC", "NE", "PA", "PR", "SC", "SD", "TN", "VA"]);

/** A job is in the US when any of its locations is: the country named, or a US state code after a comma. */
export function isUsLocation(location: string): boolean {
  if (mentionsUs(location)) return true;
  return [...location.matchAll(/,\s*([A-Z]{2})\b/g)].some((m) => m[1]! in US_STATES && !COUNTRY_CODES.has(m[1]!));
}

/** Words that say a job is remote, or open anywhere, without naming a place. */
const ANYWHERE = /\b(remote|anywhere|worldwide|global|fully|100%|work from home|wfh)\b|[-–—,()/|&]/gi;

/** A remote job naming no country or city, so the person works from where they live: "Remote", "Remote (Worldwide)". */
export const isRemoteAnywhere = (location: string) => /\bremote\b/i.test(location) && !location.replace(ANYWHERE, "").trim();

const norm = (s: string) => s.trim().toLowerCase();
const stateCode = (s: string) =>
  Object.entries(US_STATES).find(([code, name]) => code === s.trim().toUpperCase() || norm(name) === norm(s))?.[0];
/** Two ways of naming one region: the same words, one US state by name or code, or the US by any of its names. */
const sameRegion = (a: string, b: string) =>
  norm(a) === norm(b) || (stateCode(a) !== undefined && stateCode(a) === stateCode(b)) || (isUsCountry(a) && isUsCountry(b));

/** A place's parts, city first, without ZIP codes or other numbers ("Austin, TX 78701"). */
const partsOf = (place: string) =>
  place
    .split(",")
    .map((p) => p.replace(/\d[\d-]*/g, "").trim())
    .filter(Boolean);

/** 2 for the same city, 1 when the other extends it ("New York City" for "New York"), 0 otherwise. */
const cityMatch = (typed: string, other: string) => (norm(other) === norm(typed) ? 2 : norm(other).startsWith(`${norm(typed)} `) ? 1 : 0);

/** A region this code can check: a US state or the US. Others ("ON", "Bavaria") may be named differently. */
const checkable = (region: string) => stateCode(region) !== undefined || isUsCountry(region);

const agrees = (region: string, others: string[]) => others.some((o) => sameRegion(region, o));

/**
 * The suggestion for a typed place ("San Jose, CA"), or -1: its city must match, and a US state or the US typed
 * must be named after it, so a same-named city elsewhere is never picked. The more typed regions it names, and an
 * exact city, the better.
 */
export function pickPlace(typed: string, suggestions: string[]): number {
  const [city = "", ...regions] = partsOf(typed);
  let best = -1;
  let bestScore = 0;
  suggestions.forEach((suggestion, i) => {
    const [suggestedCity = "", ...suggestedRegions] = partsOf(suggestion);
    const match = cityMatch(city, suggestedCity);
    if (!match || regions.some((r) => checkable(r) && !agrees(r, suggestedRegions))) return;
    const score = regions.filter((r) => agrees(r, suggestedRegions)).length * 3 + match;
    if (score > bestScore) [best, bestScore] = [i, score];
  });
  return best;
}

/**
 * Whether the picked location reads back as the place typed. The page may show less than the suggestion did, so
 * the city must match, and where both name a state or country, at least one of them agrees.
 */
export function readsBackAs(typed: string, shown: string): boolean {
  const [city = "", ...regions] = partsOf(typed);
  const [shownCity = "", ...shownRegions] = partsOf(shown);
  if (!cityMatch(city, shownCity)) return false;
  return regions.length === 0 || shownRegions.length === 0 || regions.some((r) => agrees(r, shownRegions));
}
