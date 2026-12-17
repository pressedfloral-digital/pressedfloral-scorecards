import { describe, expect, it } from "vitest";
import {
  monthsInRange,
  nameAliasesFromProfiles,
  reviewScorecardFromRow,
  scorecardLabelsForMonths,
} from "../../lib/reviewScorecards";

describe("monthsInRange", () => {
  it("lists a review period's months across a year end", () => {
    expect(monthsInRange("2025-12", "2026-05")).toEqual([
      "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05",
    ]);
  });

  it("refuses malformed or reversed ranges, and caps the length", () => {
    expect(monthsInRange("2026-13", "2026-14")).toEqual([]);
    expect(monthsInRange("2026-06", "2026-01")).toEqual([]);
    expect(monthsInRange("June", "2026-01")).toEqual([]);
    expect(monthsInRange("2020-01", "2026-01")).toHaveLength(24);
  });
});

describe("scorecardLabelsForMonths", () => {
  it("covers monthly and overlapping quarterly scorecards", () => {
    expect(scorecardLabelsForMonths(["2026-06", "2026-07"]).sort()).toEqual(
      ["July 2026", "June 2026", "Q2 2026", "Q3 2026"].sort(),
    );
  });
});

describe("reviewScorecardFromRow", () => {
  it("keeps only name, period, department, achievement and status", () => {
    const row = {
      id: 7,
      employee_name: "Jordan Lee",
      scorecard_month: "Q3 2026",
      period_type: "quarterly",
      department: " Fulfillment ",
      weighted_achievement: "104.5",
      review_status: "approved",
      base_earnings: 9000,
      bonus_amount: 450,
    };
    expect(reviewScorecardFromRow(row)).toEqual({
      employeeName: "Jordan Lee",
      scorecardMonth: "Q3 2026",
      months: ["2026-07", "2026-08", "2026-09"],
      periodType: "quarterly",
      department: "Fulfillment",
      weightedAchievement: 104.5,
      status: "approved",
    });
  });

  it("treats a scorecard with no review status as an older final submission", () => {
    expect(
      reviewScorecardFromRow({ employee_name: "A B", scorecard_month: "June 2026", weighted_achievement: 90 })?.status,
    ).toBe("submitted");
    expect(
      reviewScorecardFromRow({ employee_name: "A B", scorecard_month: "June 2026", weighted_achievement: null })
        ?.weightedAchievement,
    ).toBeNull();
    expect(
      reviewScorecardFromRow({ employee_name: "A B", scorecard_month: "June 2026", department: "  " })?.department,
    ).toBeNull();
    expect(reviewScorecardFromRow({ employee_name: "", scorecard_month: "June 2026" })).toBeNull();
  });
});

describe("nameAliasesFromProfiles", () => {
  it("maps alternate names to the linked employee", () => {
    expect(
      nameAliasesFromProfiles([
        { linked_employee_name: "Cydnei Gay", linked_name_aliases: ["Cyd G", "Cydnei Gay"] },
        { linked_employee_name: null, linked_name_aliases: ["Nobody"] },
      ]),
    ).toEqual({ "Cyd G": "Cydnei Gay" });
  });
});
