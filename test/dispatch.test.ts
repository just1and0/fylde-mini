import { describe, expect, it } from "vitest";
import { nextDispatchDate } from "../src/lib/dispatch";

const XMAS = [
  "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28",
  "2026-12-31", "2027-01-01", "2027-01-02",
];

describe("nextDispatchDate (Part 2)", () => {
  it("same day when approved on a weekday morning (winter, GMT)", () => {
    expect(nextDispatchDate(new Date("2027-01-11T09:00:00Z"))).toBe("2027-01-11");
  });
  it("next day when approved in the afternoon", () => {
    expect(nextDispatchDate(new Date("2027-01-11T12:30:00Z"))).toBe("2027-01-12");
  });
  it("Friday afternoon goes out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-15T13:00:00Z"))).toBe("2027-01-18");
  });
  it("weekend approvals go out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-16T09:00:00Z"))).toBe("2027-01-18");
  });
  it("skips closure dates", () => {
    expect(nextDispatchDate(new Date("2026-12-22T13:00:00Z"), XMAS)).toBe("2026-12-29");
  });
  // Add your own tests below (summer time, exactly 12:00, ...).
});

describe("dispatch boundary and calendar regressions", () => {
  it.each([
    ["2027-01-11T11:59:59.999Z", "2027-01-11"],
    ["2027-01-11T12:00:00.000Z", "2027-01-12"],
    ["2027-07-12T10:59:59.999Z", "2027-07-12"],
    ["2027-07-12T11:00:00.000Z", "2027-07-13"],
    // London is already on Monday while UTC is still Sunday.
    ["2027-07-11T23:30:00Z", "2027-07-12"],
    // London is already on Saturday while UTC is still Friday.
    ["2027-07-16T23:15:00Z", "2027-07-19"],
    ["2028-02-28T12:00:00Z", "2028-02-29"],
    ["2028-02-29T12:00:00Z", "2028-03-01"],
    ["2027-12-31T12:00:00Z", "2028-01-03"],
  ])("dispatches approval at %s on %s", (approval, expected) => {
    expect(nextDispatchDate(new Date(approval))).toBe(expected);
  });

  it("skips the approval date itself if the pharmacy is closed", () => {
    expect(nextDispatchDate(new Date("2027-07-12T08:30:00Z"), ["2027-07-12"]))
      .toBe("2027-07-13");
  });

  it("skips a weekend and consecutive unordered/duplicate closure dates", () => {
    const closures = ["2027-07-20", "2027-07-19", "2027-07-19", "2027-07-17"];
    expect(nextDispatchDate(new Date("2027-07-16T11:00:00Z"), closures))
      .toBe("2027-07-21");
  });

  it("handles the spring clock change while skipping a closed Monday", () => {
    expect(nextDispatchDate(new Date("2027-03-28T00:59:59Z"), ["2027-03-29"])).toBe("2027-03-30");
    expect(nextDispatchDate(new Date("2027-03-28T01:00:00Z"), ["2027-03-29"])).toBe("2027-03-30");
  });

  it("handles both occurrences of the autumn clock-change hour", () => {
    expect(nextDispatchDate(new Date("2027-10-31T00:30:00Z"))).toBe("2027-11-01");
    expect(nextDispatchDate(new Date("2027-10-31T01:30:00Z"))).toBe("2027-11-01");
  });
});
