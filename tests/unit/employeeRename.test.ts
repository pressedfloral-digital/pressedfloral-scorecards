import { describe, expect, it } from "vitest";
import { renameActualKey, renameEmployeeInAppData, renameSummaryFromResult, suggestRenames, validateRenameNames } from "../../lib/employeeRename";
import type { AppData, Employee, Scorecard } from "../../lib/types";

const emp = (name: string, extra: Partial<Employee> = {}): Employee => ({ id: name, name, role: "Designer", department: "Design", location: "Utah", payType: "hourly", ...extra });
const card = (employeeName: string, scorecardMonth: string, extra: Partial<Scorecard> = {}): Scorecard => ({
  id: `${employeeName}-${scorecardMonth}`, employeeName, role: "Designer", department: "Design", location: "Utah", payType: "hourly",
  baseEarnings: 1000, bonusPotentialPct: 10, scorecardMonth, periodType: "monthly", weightedAchievement: 1, bonusAmount: 100,
  scorecardCapped: false, flag120: false, goals: [], ...extra
});

function baseData(): AppData {
  return {
    profile: { id: "u-admin", email: "admin@example.com", role: "admin", departments: [], locations: [], knownProfiles: [{ id: "u-jane", linkedEmployeeName: "Jane Smith", linkedNameAliases: ["Janie Smith"] }] },
    goals: [
      { id: "g1", goalTier: "individual", department: "Design", location: "Utah", employeeName: "Jane Smith", name: "Frames", goalValue: 10, minValue: 5, lowerBetter: false, capped: "no", capPct: 0, active: true },
      { id: "g2", goalTier: "department", department: "Design", location: "Utah", name: "Dept", goalValue: 10, minValue: 5, lowerBetter: false, capped: "no", capPct: 0, active: true }
    ],
    actuals: {
      "November 2026": {
        "individual|Utah|Design|Frames::Jane Smith": 12,
        "__target__individual|Utah|Design|Frames::Jane Smith": 10,
        "__prorate_day__|Jane Smith": 15,
        "__inactive_month__|2026-11|Jane Smith": 1,
        "department|Utah|Design|Dept": 8,
        "individual|Utah|Design|Frames::Joanne Smith": 3
      },
      "December 2026": {
        "__prorate_day__|Jane Smith": 2,
        "__prorate_day__|Jane Jones": 9
      }
    },
    rippling: {
      "2026-10": [emp("Jane Smith", { manager: "Pat Lee" }), emp("Sam Ray", { manager: "Jane Smith" })],
      "2026-11": [emp("Jane Jones", { manager: "Pat Lee" }), emp("Sam Ray", { manager: "Jane Smith", uploaded: { department: "Design", manager: "Jane Smith" } })]
    },
    scorecards: [card("Jane Smith", "October 2026"), card("Sam Ray", "October 2026", { manager: "Jane Smith" })],
    goalAssignments: [
      { id: "a1", goalId: "g9", employeeName: "Jane Smith", startMonth: "2026-09" },
      { id: "a2", goalId: "g8", employeeName: "Jane Smith", startMonth: "2026-09" },
      { id: "a3", goalId: "g8", employeeName: "Jane Jones", startMonth: "2026-09" }
    ],
    employeeScorecardSettings: [{ id: "s1", employeeName: "Jane Smith", periodType: "monthly", excludedGoalIds: ["g2"], addedGoalIds: [], weightOverrides: {} }],
    employeeOverrides: [
      { employeeName: "Jane Smith", department: "Fulfillment", effectiveFrom: "2026-10" },
      { employeeName: "Sam Ray", managerId: "u-jane", managerName: "Jane Smith", effectiveFrom: "2026-10" }
    ],
    manualEmployees: { "2026-09": [emp("Jane Smith", { id: "manual:Jane Smith", manual: true })] }
  };
}

describe("validateRenameNames", () => {
  it("trims and collapses whitespace", () => {
    expect(validateRenameNames("  Jane   Smith ", "Jane  Jones")).toEqual({ ok: true, oldName: "Jane Smith", newName: "Jane Jones" });
  });
  it("rejects blanks, no-op renames and key separators", () => {
    expect(validateRenameNames("", "Jane Jones").ok).toBe(false);
    expect(validateRenameNames("Jane Smith", " Jane Smith ").ok).toBe(false);
    expect(validateRenameNames("Jane Smith", "Jane|Jones").ok).toBe(false);
    expect(validateRenameNames("Jane Smith", "Jane::Jones").ok).toBe(false);
  });
});

describe("renameActualKey", () => {
  it("rewrites individual slots and their meta keys", () => {
    expect(renameActualKey("individual|Utah|Design|Frames::Jane Smith", "Jane Smith", "Jane Jones")).toBe("individual|Utah|Design|Frames::Jane Jones");
    expect(renameActualKey("__min__individual|Utah|Design|Frames::Jane Smith", "Jane Smith", "Jane Jones")).toBe("__min__individual|Utah|Design|Frames::Jane Jones");
    expect(renameActualKey("__monthly_inactive__individual|||Frames::Jane Smith", "Jane Smith", "Jane Jones")).toBe("__monthly_inactive__individual|||Frames::Jane Jones");
  });
  it("rewrites the name flags", () => {
    expect(renameActualKey("__inactive_from__|Jane Smith", "Jane Smith", "Jane Jones")).toBe("__inactive_from__|Jane Jones");
    expect(renameActualKey("__inactive_month__|2026-11|Jane Smith", "Jane Smith", "Jane Jones")).toBe("__inactive_month__|2026-11|Jane Jones");
    expect(renameActualKey("__prorate_qday__|Jane Smith", "Jane Smith", "Jane Jones")).toBe("__prorate_qday__|Jane Jones");
  });
  it("leaves other people and unrelated keys alone", () => {
    expect(renameActualKey("individual|Utah|Design|Frames::Joanne Smith", "Anne Smith", "Anne Jones")).toBeNull();
    expect(renameActualKey("__prorate_day__|Joanne Smith", "Anne Smith", "Anne Jones")).toBeNull();
    expect(renameActualKey("department|Utah|Design|Jane Smith", "Jane Smith", "Jane Jones")).toBeNull();
  });
});

describe("renameEmployeeInAppData", () => {
  it("moves everything stored under the old name", () => {
    const { data, summary } = renameEmployeeInAppData(baseData(), "Jane Smith", "Jane Jones");
    expect(summary.blocking).toEqual([]);

    expect(data.rippling["2026-10"].map((e) => e.name)).toEqual(["Jane Jones", "Sam Ray"]);
    expect(data.rippling["2026-10"][1].manager).toBe("Jane Jones");
    expect(data.rippling["2026-11"][1]).toMatchObject({ manager: "Jane Jones", uploaded: { manager: "Jane Jones" } });
    expect(data.manualEmployees!["2026-09"][0]).toMatchObject({ name: "Jane Jones", id: "manual:Jane Jones" });
    expect(data.scorecards.map((s) => [s.employeeName, s.manager])).toEqual([["Jane Jones", undefined], ["Sam Ray", "Jane Jones"]]);
    expect(data.goals[0].employeeName).toBe("Jane Jones");
    expect(data.employeeScorecardSettings[0].employeeName).toBe("Jane Jones");
    expect(data.employeeOverrides!.map((o) => [o.employeeName, o.managerName])).toEqual([["Jane Jones", undefined], ["Sam Ray", "Jane Jones"]]);
    expect(data.profile.knownProfiles![0]).toMatchObject({ linkedEmployeeName: "Jane Jones", linkedNameAliases: ["Janie Smith", "Jane Smith"] });

    expect(data.actuals["November 2026"]).toEqual({
      "individual|Utah|Design|Frames::Jane Jones": 12,
      "__target__individual|Utah|Design|Frames::Jane Jones": 10,
      "__prorate_day__|Jane Jones": 15,
      "__inactive_month__|2026-11|Jane Jones": 1,
      "department|Utah|Design|Dept": 8,
      "individual|Utah|Design|Frames::Joanne Smith": 3
    });
  });

  it("keeps what's already saved under the new name and drops the old duplicate", () => {
    const { data, summary } = renameEmployeeInAppData(baseData(), "Jane Smith", "Jane Jones");
    expect(data.actuals["December 2026"]).toEqual({ "__prorate_day__|Jane Jones": 9 });
    expect(data.goalAssignments.map((a) => a.id)).toEqual(["a1", "a3"]);
    expect(summary.replaced).toBe(2);
    expect(summary.counts).toMatchObject({ rippling: 1, manualEmployees: 1, scorecards: 1, goals: 1, goalAssignments: 1, scorecardSettings: 1, overrides: 1, actuals: 4 });
  });

  it("refuses when both names have a scorecard for the same month", () => {
    const original = baseData();
    original.scorecards.push(card("Jane Jones", "October 2026"));
    const { data, summary } = renameEmployeeInAppData(original, "Jane Smith", "Jane Jones");
    expect(summary.blocking).toEqual(["Both names have a October 2026 scorecard."]);
    expect(data).toBe(original);
  });

  it("refuses when both names are in the same upload", () => {
    const original = baseData();
    original.rippling["2026-10"].push(emp("Jane Jones"));
    expect(renameEmployeeInAppData(original, "Jane Smith", "Jane Jones").summary.blocking).toEqual(["Both names are in the 2026-10 Rippling upload."]);
  });
});

describe("suggestRenames", () => {
  it("pairs someone missing from the latest upload with a newcomer of the same first name and location", () => {
    expect(suggestRenames(baseData().rippling)).toEqual([{ oldName: "Jane Smith", newName: "Jane Jones", period: "2026-11" }]);
  });
  it("skips ambiguous matches", () => {
    const rippling = baseData().rippling;
    rippling["2026-11"].push(emp("Jane Park"));
    expect(suggestRenames(rippling)).toEqual([]);
  });
});

describe("renameSummaryFromResult", () => {
  it("reads the database result, defaulting missing counts to 0", () => {
    const summary = renameSummaryFromResult({ counts: { scorecards: 3 }, replaced: 1, blocking: ["x"] });
    expect(summary.counts.scorecards).toBe(3);
    expect(summary.counts.rippling).toBe(0);
    expect(summary.replaced).toBe(1);
    expect(summary.blocking).toEqual(["x"]);
  });
});
