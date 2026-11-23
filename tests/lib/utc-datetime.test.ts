import { describe, expect, it } from "vitest";

import { isoToUtcInput, utcInputToIso } from "@/lib/admin/utc-datetime";

/**
 * The admin schedule fields are labelled UTC, so the wall clock in them is UTC whatever
 * zone the operator's browser is in. These run under the fixed non-UTC zone vitest.config
 * sets, where reading the field as local time moves the instant by five and a half hours.
 */
describe("UTC datetime-local conversion", () => {
  it("is running somewhere that would expose an offset bug", () => {
    expect(new Date().getTimezoneOffset()).not.toBe(0);
  });

  it("reads a typed 09:00 as 09:00 UTC", () => {
    expect(utcInputToIso("2026-11-24T09:00")).toBe("2026-11-24T09:00:00.000Z");
  });

  it("shows a stored instant as its UTC wall clock", () => {
    expect(isoToUtcInput("2026-11-24T18:00:00.000Z")).toBe("2026-11-24T18:00");
    expect(isoToUtcInput("2026-11-24T23:30:00+05:30")).toBe("2026-11-24T18:00");
  });

  it("round trips an instant without moving it", () => {
    const instant = "2026-09-13T04:15:00.000Z";
    expect(utcInputToIso(isoToUtcInput(instant))).toBe(instant);
  });

  it("keeps the seconds out of the field value", () => {
    expect(isoToUtcInput("2026-09-13T04:15:30.000Z")).toBe("2026-09-13T04:15");
  });

  it("accepts the seconds a browser may add with a step", () => {
    expect(utcInputToIso("2026-11-24T09:00:30")).toBe("2026-11-24T09:00:30.000Z");
  });

  it("treats an empty or unparseable value as no date", () => {
    expect(isoToUtcInput("")).toBe("");
    expect(isoToUtcInput(null)).toBe("");
    expect(isoToUtcInput("not a date")).toBe("");
    expect(utcInputToIso("")).toBe("");
    expect(utcInputToIso(undefined)).toBe("");
    expect(utcInputToIso("not a date")).toBe("");
    // Something that already names a zone is not a datetime-local value.
    expect(utcInputToIso("2026-11-24T09:00Z")).toBe("");
  });
});
