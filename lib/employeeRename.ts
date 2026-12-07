// Renaming a team member (e.g. a last-name change in Rippling). The app has no employee id:
// every per-person record is keyed by the exact Rippling full name, so a rename has to rewrite
// the name everywhere it is stored. This module is the in-memory version (fixture mode, and the
// client's state after a successful database rename); supabase/migrations/*_rename_employee.sql
// is the database version and must follow the same rules:
//
// - Rippling and manual rows, scorecards, individual goals, goal assignments, scorecard
//   settings and overrides move to the new name; anyone whose Manager is the old name follows.
// - Actuals keys that embed the name ("Goal::Name" individual slots and their __target__/__min__/
//   __monthly_inactive__ meta keys, and the __inactive_month__/__inactive_from__/__prorate_day__/
//   __prorate_qday__ "|Name" flags) are rewritten.
// - An app user linked to the old name is relinked, keeping the old name as an alternate name.
// - Blocking: the old and new name both have a Rippling row, a manual row or a scorecard for the
//   same period — that looks like two different people, so nothing is changed.
// - Otherwise, where a setting already exists under the new name (it was set after the change),
//   the new name's row is kept and the old name's duplicate is dropped.

import type { ActualsByKey, AppData, Employee, ManagerProfile } from "./types";

export type RenameArea =
  | "rippling"
  | "manualEmployees"
  | "scorecards"
  | "goals"
  | "goalAssignments"
  | "scorecardSettings"
  | "overrides"
  | "actuals"
  | "managerReferences"
  | "users";

export type RenameSummary = {
  counts: Record<RenameArea, number>;
  // Old-name rows dropped because the new name already had the same record.
  replaced: number;
  // Reasons the rename can't go ahead. Non-empty means nothing was changed.
  blocking: string[];
};

export const RENAME_AREA_LABELS: Record<RenameArea, string> = {
  rippling: "Rippling upload rows",
  manualEmployees: "Manually added rows",
  scorecards: "Scorecards",
  goals: "Individual goals",
  goalAssignments: "Goal assignments",
  scorecardSettings: "Scorecard settings",
  overrides: "Department/manager overrides",
  actuals: "Saved actuals, targets & flags",
  managerReferences: "Teammates' Manager column",
  users: "Linked app users"
};

export function emptyRenameCounts(): Record<RenameArea, number> {
  return { rippling: 0, manualEmployees: 0, scorecards: 0, goals: 0, goalAssignments: 0, scorecardSettings: 0, overrides: 0, actuals: 0, managerReferences: 0, users: 0 };
}

export function cleanName(name: unknown): string {
  return typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
}

export function validateRenameNames(oldName: unknown, newName: unknown): { ok: true; oldName: string; newName: string } | { ok: false; error: string } {
  const from = cleanName(oldName);
  const to = cleanName(newName);
  if (!from || !to) return { ok: false, error: "Enter both the current name and the new name." };
  if (from === to) return { ok: false, error: "The new name is the same as the current name." };
  if (to.length > 200) return { ok: false, error: "The new name is too long." };
  if (/[|]|::/.test(to)) return { ok: false, error: "Names can't contain \"|\" or \"::\"." };
  return { ok: true, oldName: from, newName: to };
}

const NAME_FLAG_PREFIXES = ["__inactive_month__|", "__inactive_from__|", "__prorate_day__|", "__prorate_qday__|"];

// The actuals key with oldName swapped for newName, or null when the key isn't about oldName.
export function renameActualKey(key: string, oldName: string, newName: string): string | null {
  if (key.endsWith(`::${oldName}`)) return key.slice(0, key.length - oldName.length) + newName;
  if (key.endsWith(`|${oldName}`) && NAME_FLAG_PREFIXES.some((p) => key.startsWith(p))) {
    return key.slice(0, key.length - oldName.length) + newName;
  }
  return null;
}

function renameActuals(actuals: ActualsByKey, oldName: string, newName: string, summary: RenameSummary): ActualsByKey {
  let changed = false;
  const next: ActualsByKey = {};
  const moved: [string, number | null][] = [];
  for (const [key, value] of Object.entries(actuals)) {
    const renamed = renameActualKey(key, oldName, newName);
    if (renamed === null) next[key] = value;
    else { moved.push([renamed, value]); changed = true; }
  }
  for (const [key, value] of moved) {
    if (key in next) summary.replaced += 1;
    else { next[key] = value; summary.counts.actuals += 1; }
  }
  return changed ? next : actuals;
}

function renameEmployeeRow(emp: Employee, oldName: string, newName: string, area: "rippling" | "manualEmployees", summary: RenameSummary): Employee {
  let next = emp;
  if (emp.name === oldName) {
    next = { ...next, name: newName, id: emp.id === oldName ? newName : emp.id === `manual:${oldName}` ? `manual:${newName}` : emp.id };
    summary.counts[area] += 1;
  }
  if (emp.manager === oldName || emp.uploaded?.manager === oldName) {
    next = {
      ...next,
      ...(emp.manager === oldName ? { manager: newName } : {}),
      ...(emp.uploaded?.manager === oldName ? { uploaded: { ...emp.uploaded, manager: newName } } : {})
    };
    summary.counts.managerReferences += 1;
  }
  return next;
}

// Blocking problems: periods where the old and new name are both present (two people?).
export function renameBlockers(data: Pick<AppData, "rippling" | "manualEmployees" | "scorecards">, oldName: string, newName: string): string[] {
  const blocking: string[] = [];
  for (const [period, rows] of Object.entries(data.rippling)) {
    if (rows.some((e) => e.name === oldName) && rows.some((e) => e.name === newName)) {
      blocking.push(`Both names are in the ${period} Rippling upload.`);
    }
  }
  for (const [period, rows] of Object.entries(data.manualEmployees || {})) {
    if (rows.some((e) => e.name === oldName) && rows.some((e) => e.name === newName)) {
      blocking.push(`Both names were added by hand for ${period}.`);
    }
  }
  const newMonths = new Set(data.scorecards.filter((s) => s.employeeName === newName).map((s) => s.scorecardMonth));
  for (const sc of data.scorecards) {
    if (sc.employeeName === oldName && newMonths.has(sc.scorecardMonth)) {
      blocking.push(`Both names have a ${sc.scorecardMonth} scorecard.`);
    }
  }
  return blocking;
}

function renameProfile<T extends Pick<ManagerProfile, "linkedEmployeeName" | "linkedNameAliases">>(profile: T, oldName: string, newName: string): T {
  if (profile.linkedEmployeeName !== oldName) return profile;
  const aliases = (profile.linkedNameAliases || []).filter((a) => a !== newName && a !== oldName);
  return { ...profile, linkedEmployeeName: newName, linkedNameAliases: [...aliases, oldName] };
}

export function renameEmployeeInAppData(data: AppData, oldName: string, newName: string): { data: AppData; summary: RenameSummary } {
  const summary: RenameSummary = { counts: emptyRenameCounts(), replaced: 0, blocking: renameBlockers(data, oldName, newName) };
  if (summary.blocking.length > 0) return { data, summary };

  const rippling: AppData["rippling"] = {};
  for (const [period, rows] of Object.entries(data.rippling)) {
    rippling[period] = rows.map((e) => renameEmployeeRow(e, oldName, newName, "rippling", summary));
  }
  let manualEmployees: AppData["manualEmployees"];
  if (data.manualEmployees) {
    manualEmployees = {};
    for (const [period, rows] of Object.entries(data.manualEmployees)) {
      manualEmployees[period] = rows.map((e) => renameEmployeeRow(e, oldName, newName, "manualEmployees", summary));
    }
  }

  const scorecards = data.scorecards.map((sc) => {
    let next = sc;
    if (sc.employeeName === oldName) { next = { ...next, employeeName: newName }; summary.counts.scorecards += 1; }
    if (sc.manager === oldName) { next = { ...next, manager: newName }; summary.counts.managerReferences += 1; }
    return next;
  });

  const goals = data.goals.map((g) => {
    if (g.employeeName !== oldName) return g;
    summary.counts.goals += 1;
    return { ...g, employeeName: newName };
  });

  const assignmentKey = (a: { goalId: string; startMonth: string }) => `${a.goalId}|${a.startMonth}`;
  const newAssignments = new Set(data.goalAssignments.filter((a) => a.employeeName === newName).map(assignmentKey));
  const goalAssignments = data.goalAssignments.flatMap((a) => {
    if (a.employeeName !== oldName) return [a];
    if (newAssignments.has(assignmentKey(a))) { summary.replaced += 1; return []; }
    summary.counts.goalAssignments += 1;
    return [{ ...a, employeeName: newName }];
  });

  const newSettingTypes = new Set(data.employeeScorecardSettings.filter((s) => s.employeeName === newName).map((s) => s.periodType));
  const employeeScorecardSettings = data.employeeScorecardSettings.flatMap((s) => {
    if (s.employeeName !== oldName) return [s];
    if (newSettingTypes.has(s.periodType)) { summary.replaced += 1; return []; }
    summary.counts.scorecardSettings += 1;
    return [{ ...s, employeeName: newName }];
  });

  let employeeOverrides = data.employeeOverrides;
  if (employeeOverrides) {
    const hasNew = employeeOverrides.some((o) => o.employeeName === newName);
    employeeOverrides = employeeOverrides.flatMap((o) => {
      let next = o;
      if (o.managerName === oldName) { next = { ...next, managerName: newName }; summary.counts.managerReferences += 1; }
      if (o.employeeName !== oldName) return [next];
      if (hasNew) { summary.replaced += 1; return []; }
      summary.counts.overrides += 1;
      return [{ ...next, employeeName: newName }];
    });
  }

  const actuals: AppData["actuals"] = {};
  for (const [period, byKey] of Object.entries(data.actuals)) actuals[period] = renameActuals(byKey, oldName, newName, summary);

  let profile = data.profile;
  if (profile.linkedEmployeeName === oldName) { profile = renameProfile(profile, oldName, newName); summary.counts.users += 1; }
  if (profile.knownProfiles) profile = { ...profile, knownProfiles: profile.knownProfiles.map((p) => renameProfile(p, oldName, newName)) };

  return {
    data: { ...data, profile, goals, actuals, rippling, scorecards, goalAssignments, employeeScorecardSettings, employeeOverrides, manualEmployees },
    summary
  };
}

// Database function result → summary. Unknown/missing counts read as 0.
export function renameSummaryFromResult(result: unknown): RenameSummary {
  const raw = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
  const counts = emptyRenameCounts();
  const rawCounts = (raw.counts && typeof raw.counts === "object" ? raw.counts : {}) as Record<string, unknown>;
  for (const area of Object.keys(counts) as RenameArea[]) {
    const n = Number(rawCounts[area]);
    counts[area] = Number.isFinite(n) ? n : 0;
  }
  const replaced = Number(raw.replaced);
  const blocking = Array.isArray(raw.blocking) ? raw.blocking.filter((b): b is string => typeof b === "string") : [];
  return { counts, replaced: Number.isFinite(replaced) ? replaced : 0, blocking };
}

export function renameTotal(summary: RenameSummary): number {
  return Object.values(summary.counts).reduce((a, b) => a + b, 0);
}

export type RenameSuggestion = { oldName: string; newName: string; period: string };

function firstName(name: string): string {
  return cleanName(name).toLowerCase().split(" ")[0] || "";
}

// Likely last-name changes in the newest upload: someone missing from it who was in the upload
// before, and exactly one newcomer with the same first name and location (and vice versa).
export function suggestRenames(rippling: Record<string, Employee[]>): RenameSuggestion[] {
  const months = Object.keys(rippling).filter((m) => (rippling[m] || []).length > 0).sort();
  if (months.length < 2) return [];
  const latest = months[months.length - 1];
  const previous = months[months.length - 2];
  const latestNames = new Set(rippling[latest].map((e) => e.name));
  const previousNames = new Set(rippling[previous].map((e) => e.name));
  const gone = rippling[previous].filter((e) => !latestNames.has(e.name));
  const arrived = rippling[latest].filter((e) => !previousNames.has(e.name));
  const sameish = (a: Employee, b: Employee) => !!firstName(a.name) && firstName(a.name) === firstName(b.name) && (a.location || "") === (b.location || "");
  const suggestions: RenameSuggestion[] = [];
  for (const before of gone) {
    const matches = arrived.filter((after) => sameish(before, after));
    if (matches.length !== 1) continue;
    if (gone.filter((other) => sameish(other, matches[0])).length !== 1) continue;
    suggestions.push({ oldName: before.name, newName: matches[0].name, period: latest });
  }
  return suggestions;
}
