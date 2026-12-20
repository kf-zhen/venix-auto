import { describe, expect, it } from "vitest";
import { isUsLocation, mentionsUs, pickPlace, readsBackAs } from "./places";

describe("whether a job is in the US", () => {
  it("given a US city with its state, the country named, or several locations with one in the US, then it is", () => {
    for (const location of ["San Francisco, CA", "Remote - US", "New York City, NY; London, UK", "Austin, Texas, United States", "Remote (U.S.)"])
      expect(isUsLocation(location), location).toBe(true);
  });

  it("given a place outside the US, or just Remote, then it is not", () => {
    for (const location of ["London, United Kingdom", "Toronto, ON", "Remote", "Dublin, Ireland; Remote, EMEA", "São Paulo, Latin America", "Berlin, DE", "Bangalore, IN", "Tel Aviv, IL"])
      expect(isUsLocation(location), location).toBe(false);
  });
});

describe("whether a question names the US", () => {
  it("given US in capitals, U.S. or United States, then it does; the word us in any case does not", () => {
    expect(["Are you authorized to work in the US?", "in the U.S.?", "in the United States"].map(mentionsUs)).toEqual([true, true, true]);
    expect(["Why join us?", "Are You Legally Authorized To Work For Us?"].map(mentionsUs)).toEqual([false, false]);
  });
});

describe("picking the suggestion for a typed place", () => {
  const pick = (typed: string, suggestions: string[]) => suggestions[pickPlace(typed, suggestions)];

  it("given the same city in the same state, by name or code, then that one is picked over a same-named city elsewhere", () => {
    expect(pick("San Jose, CA", ["San Jose, Camarines Sur, Philippines", "San Jose, California, United States"])).toBe("San Jose, California, United States");
    expect(pick("Springfield, IL", ["Springfield, Missouri, United States", "Springfield, Illinois, United States"])).toBe("Springfield, Illinois, United States");
    expect(pick("San Jose, CA, United States", ["San Jose, California, USA"])).toBe("San Jose, California, USA");
    expect(pick("London, United Kingdom", ["London, Ontario, Canada", "London, England, United Kingdom"])).toBe("London, England, United Kingdom");
  });

  it("given a US state that no suggestion has, then nothing is picked", () => {
    expect(pick("San Jose, CA", ["San Jose, Camarines Sur, Philippines", "San Jose del Monte, Bulacan, Philippines"])).toBeUndefined();
  });

  it("given a city the suggestion extends, a ZIP after the state, or a region it can't check, then the city still finds it", () => {
    expect(pick("New York, NY", ["New York City, New York, United States"])).toBe("New York City, New York, United States");
    expect(pick("San Jose, CA", ["San Jose del Monte, California", "San Jose, California, United States"])).toBe("San Jose, California, United States");
    expect(pick("Austin, TX 78701", ["Austin, Minnesota, United States", "Austin, Texas, United States"])).toBe("Austin, Texas, United States");
    expect(pick("Toronto, ON", ["Toronto, Ontario, Canada"])).toBe("Toronto, Ontario, Canada");
    expect(pick("San Jose", ["San Jose, Camarines Sur, Philippines"])).toBe("San Jose, Camarines Sur, Philippines");
  });
});

describe("whether the location reads back as the place typed", () => {
  it("given the same city with what the page shows of its state or country agreeing, then it does", () => {
    expect(readsBackAs("San Jose, CA, United States", "San Jose, California")).toBe(true);
    expect(readsBackAs("San Jose, CA", "San Jose, California, United States")).toBe(true);
    expect(readsBackAs("New York, NY", "New York City, New York, United States")).toBe(true);
  });

  it("given another city, or the same city in a place that disagrees, then it doesn't", () => {
    expect(readsBackAs("San Jose, CA", "London, England, United Kingdom")).toBe(false);
    expect(readsBackAs("San Jose, CA", "San Jose, Camarines Sur, Philippines")).toBe(false);
  });
});
