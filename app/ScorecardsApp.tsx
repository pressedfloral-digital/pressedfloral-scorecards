"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizeAdminUserPayload,
  parseNameAliases,
  scopeSummary,
  SCORECARD_DEPARTMENTS,
  SCORECARD_LOCATIONS,
  type AdminManagedUser,
  type AdminUserPayload
} from "../lib/adminUsers";
import { downloadCsv, parseRipplingEmployees, scorecardsToCsv, toCsv } from "../lib/csv";
import { fixtureData, fixtureManager, fixtureMonth } from "../lib/fixtures";
import { buildCanonicalNameMap } from "../lib/employeeIdentity";
import { RENAME_AREA_LABELS, renameEmployeeInAppData, renameSummaryFromResult, renameTotal, suggestRenames, validateRenameNames, type RenameArea, type RenameSummary } from "../lib/employeeRename";
import { lastDayStillApplies, manualEmployeesForPeriod } from "../lib/manualEmployees";
import { currentMonthValue, formatMonthLabel, monthValueFromLabel, monthsAwaitingUpload, nextMonthValue as nextIsoMonth } from "../lib/periods";
import { getReportingTree, latestRowInQuarter, profileNode } from "../lib/reportingTree";
import { activeOverride, applyEmployeeOverrides, applyEmployeeOverridesToAll, employeeOverrideFromRow, employeeOverrideToRow } from "../lib/employeeOverrides";
import { lockMonthStartProfiles, unlockMonthStartProfile } from "../lib/monthStartLock";
import { findMissingSalaried, withCarriedForward, type MissingSalaried, type MissingSalariedDecision } from "../lib/ripplingCarryForward";
import { LEAVE_UNASSIGNED, applyManagerChoices, describeIssue, normalizePersonName, resolveUploadManagers, type AssignableUser, type ManagerIssue } from "../lib/managerAssignment";
import { MIN_HOURS_FOR_SCORECARD, computeScorecardCompletion, expectsMonthlyScorecard, flagRipplingManagers, isBelowMinHours, isFinalizedForHistory, opsScorecardHours, personalActualKey, scorecardHours, type ScorecardCompletion, type ScorecardCompletionStatus } from "../lib/scorecardCompletion";
import { PAY_SKIP_LABELS, buildPayReport, changePct, entriesForMonth, entriesForYear, payTotals, payrollLookupFromRippling, reportYears, type PayReportEntry, type PaySkipReason, type PayTotals } from "../lib/payReport";
import { baseEarnings, bonusAchievement, buildScorecard, calculateGoal, formatCurrency, formatNumber, estimateQuarterlyEmployee, refreshScorecardEarnings, scorecardPayrollMonths, type EditableGoal } from "../lib/score";
import {
  DEFAULT_RATIO_TIER_TARGETS,
  MIN_SPLIT_SHARE,
  RATIO_TIERS,
  RATIO_TIER_LABELS,
  RATIO_TIER_TARGETS_SETTING_KEY,
  applyCrossDeptSplit,
  parseRatioTierTargets,
  readDeptHours,
  SPLIT_NOTE,
  splitSummary,
  type RatioTierTargets
} from "../lib/crossDeptRatio";
import {
  hydrateFromLocalStorage,
  persistActuals,
  persistGoals,
  persistRippling,
  removePersistedRippling,
  persistScorecard,
  PROFILE_EMAIL_KEY,
  PROFILE_ROLE_KEY
} from "../lib/storage";
import {
  actualsFromRows,
  configuredProfileFromRow,
  dataMode,
  employeeFromRow,
  manualEmployeeFromRow,
  manualEmployeeToRow,
  employeeToRow,
  employeeScorecardSettingsFromRow,
  goalAssignmentFromRow,
  goalFromRow,
  goalToRow,
  isSupabaseUuid,
  loadSetting,
  saveSetting,
  scorecardFromRow,
  scorecardToRow,
  supabaseClient
} from "../lib/supabase";
import type { ActualsByKey, AppData, Employee, EmployeeOverride, EmployeeScorecardSettings, Goal, GoalAssignment, GoalTier, HistoryFilters, ManagerProfile, PayType, ProfileRole, Scorecard, ScorecardGoal } from "../lib/types";
import { AppShell, type NavGroup } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  DollarSign,
  Download,
  FileText,
  History,
  Info,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  Lock,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Upload,
  UserCog,
  Users as UsersIcon,
  Wrench,
  X,
} from "lucide-react";

type Screen = "landing" | "setup" | "scorecard" | "history" | "pay" | "rippling" | "guide" | "todos" | "migrate" | "whatif" | "personal" | "users";
type HistoryView = "table" | "scorecard" | "grid" | "chart";

// A value the pf-dashboard KPI sync (app/api/cron/sync-pf-kpis) wrote into `actuals`.
// displayLocation/displayDepartment/displayGoalName/variant are set only for Goal/Min
// (meta) writes, whose goalName is an opaque metaKey string — they carry the
// human-readable goal/location/department so the UI doesn't have to decode the key.
type PfSyncWrite = {
  period: string; goalTier: string; location: string; department: string; goalName: string; value: number;
  displayLocation?: string; displayDepartment?: string; displayGoalName?: string; variant?: "goal" | "min";
};
// A cell that already had a manual value which disagrees with what pf-dashboard now
// computes — surfaced for a human to double-check, never auto-overwritten.
type PfSyncReviewItem = {
  period: string; goalTier: string; location: string; department: string; goalName: string;
  manualValue: number; computedValue: number; diffPct: number | null;
  displayLocation?: string; displayDepartment?: string; displayGoalName?: string; variant?: "goal" | "min";
};
// A pending-review scorecard whose frozen actual no longer matches what Ops Dashboard now
// computes — distinct from PfSyncReviewItem, which is about the shared actuals-table cell.
type PfSubmittedMismatch = {
  scorecardId: string; employeeName: string; goalTier: string; location: string; department: string;
  goalName: string; frozenValue: number; computedValue: number; diffPct: number | null;
};

/** Derive a "First Last" candidate name from an email like kanon.foote@domain.com */
function nameFromEmail(email: string): string {
  const local = (email || "").split("@")[0];
  const parts = local.split(/[._-]/);
  if (parts.length < 2) return "";
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(" ");
}

const departments = SCORECARD_DEPARTMENTS;
const locations = SCORECARD_LOCATIONS;

const rolesByDepartment: Record<string, string[]> = {
  "Client Care": ["Client Care Lead", "Client Care Manager", "Client Care Specialist", "Client Experience Manager", "Senior Client Care Specialist"],
  Design: ["Design Specialist", "Design Team Manager", "Master Design Specialist", "Senior Design Specialist"],
  Experience: ["Director of Product & Client Experience", "Product & Design Lead", "UX Design Specialist"],
  Fulfillment: ["Fulfillment Specialist", "Fulfillment Team Manager", "Master Fulfillment Specialist", "Senior Fulfillment Specialist"],
  "General & Administrative": ["Human Resources Manager"],
  Growth: ["Business Development Manager"],
  Marketing: ["Community Specialist", "Head of Marketing", "Social Media Manager", "Social Media Specialist"],
  Operations: ["Director of Operations", "General Manager", "Head of Preservation & Design"],
  Preservation: ["Master Preservation Specialist", "Preservation Specialist", "Preservation Team Manager", "Senior Preservation Specialist"],
  Resin: ["Resin Design Specialist", "Resin Team Manager", "Senior Resin Design Specialist"]
};

// De-duplicate settings rows: if the DB has multiple rows for the same
// (employeeName, periodType) — caused by a missing unique constraint —
// keep only the most recently updated one so goal removals don't reset.
function dedupeSettings(rows: EmployeeScorecardSettings[]): EmployeeScorecardSettings[] {
  const best = new Map<string, EmployeeScorecardSettings>();
  for (const row of rows) {
    const key = `${row.employeeName}|${row.periodType}`;
    const existing = best.get(key);
    if (!existing || (row.updatedAt ?? "") > (existing.updatedAt ?? "")) best.set(key, row);
  }
  return Array.from(best.values());
}

/** Is this goal visible and active for a given ISO month (YYYY-MM)? */
function goalActiveForMonth(goal: Goal, month: string): boolean {
  if (goal.startMonth && goal.startMonth > month) return false;
  if (goal.endMonth && goal.endMonth <= month) return false;
  return true;
}

const emptyGoal: Omit<Goal, "id"> = {
  goalTier: "individual",
  periodType: "monthly",
  location: "Utah",
  department: "Design",
  role: "Design Specialist",
  name: "",
  goalValue: 0,
  minValue: 0,
  lowerBetter: false,
  capped: "no",
  capPct: 100,
  active: true
};

const fixtureManagedUsers: AdminManagedUser[] = [
  {
    ...fixtureData.profile,
    hasProfile: true,
    status: "active",
    confirmedAt: "2026-05-01T12:00:00.000Z",
    createdAt: "2026-05-01T12:00:00.000Z"
  },
  {
    ...fixtureManager,
    hasProfile: true,
    status: "active",
    confirmedAt: "2026-05-02T12:00:00.000Z",
    createdAt: "2026-05-02T12:00:00.000Z"
  },
  {
    id: "fixture-viewer",
    email: "viewer@pressedfloral.com",
    role: "user",
    departments: [],
    locations: [],
    linkedEmployeeName: "Ava Jensen",
    hasProfile: true,
    status: "invited",
    invitedAt: "2026-05-03T12:00:00.000Z",
    createdAt: "2026-05-03T12:00:00.000Z"
  }
];

// Whether the viewer is this team member's direct manager: the manager matched at upload (or set
// by an admin override) when there is one, otherwise the Rippling Manager name.
function isDirectReportOf(employee: Pick<Employee, "manager" | "assignedManagerId">, profileId: string | undefined, profileNames: string[]): boolean {
  if (employee.assignedManagerId) return employee.assignedManagerId === profileId;
  return profileNames.some((n) => normalizePersonName(n) === normalizePersonName(employee.manager));
}

// Names of goals on a scorecard that have no actual yet; submission is blocked until empty.
function scorecardGoalsMissingActuals(scorecard: Pick<Scorecard, "goals">): string[] {
  return Array.from(new Set(scorecard.goals.filter((g) => g.actual == null || Number.isNaN(g.actual)).map((g) => g.name)));
}

// Duplicate Goals Bank entries (same tier/location/department/name/role or employee) share one
// target/min/actual slot, so a scorecard keeps only the first of them.
function dedupeGoalIds(ids: string[], goals: Goal[]): string[] {
  const seen = new Set<string>();
  return ids.filter((id) => {
    const goal = goals.find((g) => g.id === id);
    if (!goal) return true;
    const key = actualKey(goal);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function actualKey(goal: Pick<Goal, "goalTier" | "location" | "department" | "name" | "role" | "employeeName">) {
  // Individual-tier goals of the same name/department/location can be assigned per role or
  // per employee (e.g. "Individual Ratio" for Senior/Design/Master Design Specialist) — fold
  // that into the identity so siblings don't share one target/min/actual slot.
  const who = goal.employeeName || goal.role;
  const name = who ? `${goal.name}::${who}` : goal.name;
  return [goal.goalTier, goal.location || "", goal.department || "", name].join("|");
}

function metaKey(type: "target" | "min", goal: Pick<Goal, "goalTier" | "location" | "department" | "name" | "role" | "employeeName">) {
  // Location is always included so that same-named goals in different locations
  // (e.g. Design-Utah vs Design-Georgia) have independent targets and minimums.
  return `__${type}__${actualKey(goal)}`;
}

// Employees who worked fewer than MIN_HOURS_FOR_SCORECARD hours in the period don't need a
// scorecard — they're excluded from "not submitted" counts/todos and shown as "Not Eligible"
// rather than flagged as outstanding work. Their scorecard card is locked (can't be opened or
// edited). Production team members' hours come from Ops Dashboard, except managers', which come
// from the Rippling upload (see scorecardHours).

// Company-wide ratio targets by department × seniority (admin-editable in Users & Settings),
// used for the cross-department Individual Ratio split — see lib/crossDeptRatio.ts.
const RatioTierTargetsContext = React.createContext<RatioTierTargets>(DEFAULT_RATIO_TIER_TARGETS);

// Employee scorecard deactivation helpers — stored in actuals under a special sentinel period.
const DEACT_PERIOD = "__employee_settings__";
function deactMonthKey(employeeName: string, isoMonth: string) { return `__inactive_month__|${isoMonth}|${employeeName}`; }
function deactFromKey(employeeName: string) { return `__inactive_from__|${employeeName}`; }
function isoMonthToNum(isoMonth: string) { return Number(isoMonth.replace("-", "")); }
function isDeactivatedForMonth(allActuals: Record<string, ActualsByKey>, employeeName: string, isoMonth: string): boolean {
  const s = allActuals[DEACT_PERIOD] || {};
  if (s[deactMonthKey(employeeName, isoMonth)]) return true;
  const fromNum = s[deactFromKey(employeeName)];
  return fromNum != null && isoMonthToNum(isoMonth) >= Number(fromNum);
}

function quarterKeyForMonth(isoMonth: string): string {
  const [y, m] = isoMonth.split("-").map(Number);
  if (!y || !m) return "";
  return `Q${Math.ceil(m / 3)} ${y}`;
}

// First month ("YYYY-MM") of the quarter containing isoMonth.
function quarterStartMonth(isoMonth: string): string {
  const [y, m] = isoMonth.split("-").map(Number);
  if (!y || !m) return isoMonth;
  return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, "0")}`;
}

// Latest last day ("YYYY-MM-DD") set on any of the employee's scorecards — monthly cards store
// day-of-month under the month, quarterly cards day-of-quarter under the quarter.
function employeeLastDay(allActuals: Record<string, ActualsByKey>, employeeName: string): string | null {
  let latest: string | null = null;
  for (const [period, actuals] of Object.entries(allActuals)) {
    const quarterly = /^Q\d \d{4}$/.test(period);
    const day = actuals[`${quarterly ? "__prorate_qday__" : "__prorate_day__"}|${employeeName}`];
    if (day == null) continue;
    const startMonth = quarterly ? quarterToIsoMonth(period) : monthValueFromLabel(period);
    const [y, m] = startMonth.split("-").map(Number);
    if (!y || !m) continue;
    const d = new Date(y, m - 1, Math.round(day), 12);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!latest || iso > latest) latest = iso;
  }
  return latest;
}

// True when the employee's last day falls before this month starts, so they get no scorecard
// for it (or any later month/quarter) even while later views fall back to an older roster.
function leftBeforeMonth(allActuals: Record<string, ActualsByKey>, employeeName: string, isoMonth: string): boolean {
  const lastDay = employeeLastDay(allActuals, employeeName);
  return lastDay != null && lastDay < `${isoMonth}-01`;
}

function quarterToIsoMonth(quarter: string): string {
  const match = quarter.match(/^Q(\d) (\d{4})$/);
  if (!match) return currentMonthValue();
  const q = parseInt(match[1]);
  const y = parseInt(match[2]);
  return `${y}-${String((q - 1) * 3 + 1).padStart(2, "0")}`;
}

function quarterRangeLabel(isoMonth: string): string {
  const [y, m] = isoMonth.split("-").map(Number);
  if (!y || !m) return "";
  const q = Math.ceil(m / 3);
  const ranges = [["Jan","Mar"],["Apr","Jun"],["Jul","Sep"],["Oct","Dec"]];
  const [s, e] = ranges[q - 1];
  return `Q${q} ${y} · ${s} – ${e}`;
}

function cloneData(data: AppData): AppData {
  return JSON.parse(JSON.stringify(data)) as AppData;
}

const ROLE_RANK: Record<string, number> = { admin: 3, manager: 2, user: 1 };
function roleAtLeast(profile: ManagerProfile | null, minRole: "admin" | "manager" | "user") {
  return (ROLE_RANK[profile?.role ?? "user"] ?? 1) >= ROLE_RANK[minRole];
}

function scopedForProfile<T extends { department?: string; location?: string }>(items: T[], profile: ManagerProfile | null) {
  if (!profile || profile.role === "admin") return items;
  if (profile.role === "user") return items; // user filtering is done separately by employee name
  return items.filter((item) => {
    const deptOk = !profile.departments.length || !item.department || profile.departments.includes(item.department);
    const locOk = !profile.locations.length || !item.location || profile.locations.includes(item.location);
    return deptOk && locOk;
  });
}

// Everyone the profile manages: their Rippling name tree, plus team members the uploader
// assigned to them (or to anyone below them in the supervisor chain). Mirrors
// private.scorecards_manages_employee in the database.
function managedEmployeeNames(profile: ManagerProfile, allEmployees: Employee[]): Set<string> {
  const roots = [
    profile.linkedEmployeeName || "",
    ...(profile.linkedNameAliases || []),
    profileNode(profile.id),
    ...(profile.descendantProfileIds || []).map(profileNode),
  ];
  return getReportingTree(roots, allEmployees, profile.knownProfiles || []);
}

function scopedScorecardsForProfile(scorecards: import("../lib/types").Scorecard[], profile: ManagerProfile | null, allEmployees: Employee[] = []) {
  if (!profile || profile.role === "admin") return scorecards;
  if (profile.role === "user") {
    if (!profile.linkedEmployeeName) return [];
    return scorecards.filter((sc) => sc.employeeName === profile.linkedEmployeeName);
  }
  const managed = managedEmployeeNames(profile, allEmployees);
  if (profile.linkedEmployeeName) {
    return scorecards.filter((sc) => managed.has(sc.employeeName));
  }
  // An unlinked manager with no departments isn't set up yet, so scope grants nothing
  // (only people explicitly assigned to them). Mirrors private.scorecards_can_read_scorecard.
  return scorecards.filter((sc) => {
    if (managed.has(sc.employeeName)) return true;
    const deptOk = profile.departments.includes(sc.department || "");
    const locOk = !profile.locations.length || profile.locations.includes(sc.location || "");
    return deptOk && locOk;
  });
}

// The goals on someone's scorecard for a period: their role/department goals active that month,
// plus company goals individually assigned to them. Shared by Team Scorecards and the Users page.
function employeeGoalsForPeriod(employee: Employee, allGoals: Goal[], goalAssignments: GoalAssignment[], actuals: Record<string, number | null>, month: string): Goal[] {
  const regularGoals = allGoals.filter((goal) => {
    if (actuals["__monthly_inactive__" + actualKey(goal)]) return false;
    if (month && !goalActiveForMonth(goal, month)) return false;
    if (goal.goalTier === "company") return false;
    if (goal.goalTier === "department") return goal.department === employee.department && (!goal.location || goal.location === employee.location);
    return goal.role === employee.role && goal.department === employee.department && (!goal.location || goal.location === employee.location);
  });

  // Company goals individually assigned to this employee that are active for this month.
  // A goal can have more than one assignment row covering the same month (e.g. a
  // re-assignment that duplicated an existing one) — dedupe by goal id so it only
  // shows up once regardless of how many assignment rows reference it.
  const assignedCompanyGoalIds = new Set<string>();
  const assignedCompanyGoals = goalAssignments
    .filter((a) =>
      a.employeeName === employee.name &&
      goalActiveForMonth({ startMonth: a.startMonth, endMonth: a.endMonth } as Goal, month)
    )
    .map((a) => allGoals.find((g) => g.id === a.goalId))
    .filter((g): g is Goal => !!g && g.goalTier === "company" && goalActiveForMonth(g, month))
    .filter((g) => (assignedCompanyGoalIds.has(g.id) ? false : (assignedCompanyGoalIds.add(g.id), true)));

  // Deduplicate — avoid adding a goal already present via regular matching (unlikely for company goals but safe)
  const alreadyIncluded = new Set(regularGoals.map((g) => g.id));
  const extraGoals = assignedCompanyGoals.filter((g) => !alreadyIncluded.has(g.id));

  return [...regularGoals, ...extraGoals];
}

function scopedEmployeesForProfile(employees: Employee[], profile: ManagerProfile | null, allEmployees: Employee[] = []) {
  if (!profile || profile.role === "admin") return employees;
  if (profile.role === "user") return [];
  const managed = managedEmployeeNames(profile, allEmployees);
  // Team members the uploader explicitly assigned to this manager (or someone under them)
  // are always theirs, even outside the manager's department/location scope.
  const assignedRoots = new Set([profile.id, ...(profile.descendantProfileIds || [])]);
  const isAssigned = (e: Employee) => !!e.assignedManagerId && assignedRoots.has(e.assignedManagerId);
  if (profile.linkedEmployeeName) {
    const treeFiltered = employees.filter((e) => managed.has(e.name));
    // If the manager also has explicit department restrictions, intersect them
    if (profile.departments.length > 0) {
      return treeFiltered.filter((e) => isAssigned(e) || profile.departments.includes(e.department || ""));
    }
    return treeFiltered;
  }
  const scoped = new Set(scopedForProfile(employees, profile));
  return employees.filter((e) => scoped.has(e) || managed.has(e.name));
}

export default function ScorecardsApp() {
  const [mode, setMode] = useState<Screen>("landing");
  // Tracks which screens have been visited at least once so we can keep them mounted
  // after first visit (preserves local component state like live scorecard drafts).
  const [mountedScreens, setMountedScreens] = useState<Set<Screen>>(() => new Set(["landing"] as Screen[]));
  const mountScreen = (screen: Screen) => {
    setMode(screen);
    setMountedScreens((prev) => (prev.has(screen) ? prev : new Set([...prev, screen])));
  };
  const [profile, setProfile] = useState<ManagerProfile | null>(null);
  const [currentUserEmail, setCurrentUserEmail] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [sb, setSb] = useState<SupabaseClient | null>(null);
  const [appData, setAppData] = useState<AppData>(() => cloneData(fixtureData));
  // Full, unscoped goal set for the logged-in user's own Personal Scorecard tab. appData.goals
  // is scoped to what a manager profile is allowed to *manage* (profile.departments/locations),
  // which can exclude the manager's own department when they personally sit outside the team(s)
  // they manage (e.g. a GM who is personally in Operations but manages Design/Preservation/
  // Fulfillment/Resin) — that scoping is correct for team/goal-bank screens but must not also
  // hide goals from that person's own scorecard, so it's tracked separately here.
  const [myGoals, setMyGoals] = useState<Goal[]>(() => cloneData(fixtureData).goals);
  const [toast, setToast] = useState<{ message: string; type?: "success" | "error" } | null>(null);
  // A Rippling upload waiting on the uploader: salaried employees from the previous month are missing from it.
  const [pendingMissingSalaried, setPendingMissingSalaried] = useState<{ month: string; employees: Employee[]; missing: MissingSalaried[] } | null>(null);
  const [adminUsers, setAdminUsers] = useState<AdminManagedUser[]>([]);
  const [adminUsersLoading, setAdminUsersLoading] = useState(false);
  const [viewAsProfile, setViewAsProfile] = useState<ManagerProfile | null>(null);
  const [subordinateProfiles, setSubordinateProfiles] = useState<ManagerProfile[]>([]);
  // Every profile id anywhere below the current user in the supervisor chain — lets a manager
  // approve/return a scorecard assigned to a subordinate (at any depth) who's unavailable.
  const [reviewChainIds, setReviewChainIds] = useState<Set<string>>(new Set());
  // Display name of the current user's own supervisor — the person any scorecard the current
  // user submits (their own, or a direct report's) routes to for review/approval. Shown on
  // "Pending Review" cards in Team Scorecards so it's clear who a submission is waiting on.
  const [reviewerName, setReviewerName] = useState<string | null>(null);
  const [employeePeriodTypes, setEmployeePeriodTypes] = useState<Record<string, "monthly" | "quarterly">>({});
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [ratioTierTargets, setRatioTierTargets] = useState<RatioTierTargets>(DEFAULT_RATIO_TIER_TARGETS);
  // Resolved via /api/managers/company-goal-access for the real logged-in profile.
  // Only meaningful when adminUsers isn't loaded (i.e. not an admin session) — see resolveCompanyGoalAccess.
  const [hasCompanyGoalAccess, setHasCompanyGoalAccess] = useState(false);

  // When viewing as another user, all display/scoping uses this instead of the real profile.
  // Write operations always use the real `profile` so data is never saved under the wrong user.
  const baseEffectiveProfile = viewAsProfile ?? profile;
  // Attach the supervisor chain below this user so upload-assigned team members of their
  // sub-managers resolve into their reporting tree.
  const effectiveProfile = useMemo<ManagerProfile | null>(() => {
    if (!baseEffectiveProfile) return null;
    const known = adminUsers.length > 0
      ? adminUsers.map((u) => ({ id: u.id, linkedEmployeeName: u.linkedEmployeeName, linkedNameAliases: u.linkedNameAliases, supervisorId: u.supervisorId }))
      : subordinateProfiles.map((u) => ({ id: u.id, linkedEmployeeName: u.linkedEmployeeName, linkedNameAliases: u.linkedNameAliases, supervisorId: u.supervisorId }));
    return { ...baseEffectiveProfile, descendantProfileIds: [...reviewChainIds], knownProfiles: known };
  }, [baseEffectiveProfile, reviewChainIds, adminUsers, subordinateProfiles]);

  // Names of managers an admin has granted company-goal access to (cascades to their Rippling downline).
  const companyGoalGrantedNames = useMemo(
    () => new Set(adminUsers.filter((u) => u.companyGoalsGrant === true && u.linkedEmployeeName).map((u) => u.linkedEmployeeName as string)),
    [adminUsers]
  );

  const titleOverrideMap = useMemo(
    () => {
      const map: Record<string, string> = {};
      adminUsers.forEach((u) => {
        if (u.linkedEmployeeName && u.titleOverride) map[u.linkedEmployeeName] = u.titleOverride;
      });
      return map;
    },
    [adminUsers]
  );

  // Whether targetProfile (any profile, including an admin's "view as" target) can see/manage
  // company-tier goals: admin, granted directly, or a descendant of a granted manager in the
  // Rippling org chart. Falls back to the server-resolved flag for the real session when the
  // full manager list (adminUsers, admin-only) hasn't been loaded.
  function resolveCompanyGoalAccess(targetProfile: ManagerProfile | null): boolean {
    if (!targetProfile) return false;
    if (targetProfile.role === "admin") return true;
    if (targetProfile.companyGoalsGrant) return true;
    if (targetProfile.linkedEmployeeName && (adminUsers.length > 0 || companyGoalGrantedNames.size > 0)) {
      const allEmployees = Object.values(appData.rippling).flat();
      for (const managerName of companyGoalGrantedNames) {
        if (getReportingTree(managerName, allEmployees).has(targetProfile.linkedEmployeeName)) return true;
      }
      return false;
    }
    return targetProfile.id === profile?.id ? hasCompanyGoalAccess : false;
  }

  const [bankMonth, setBankMonth] = useState(currentMonthValue);
  const [bankFilters, setBankFilters] = useState({ types: ["company", "department", "individual"] as string[], location: "", departments: [...departments] as string[], sort: "goalTier", showInactive: false, search: "" });
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);

  // Rippling uploads always target the previous (completed) month

  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({
    period: "",
    search: "",
    location: "",
    departments: [],
    goal: "",
    employees: [],
    teamStatus: "current",
    periodType: "all",
    flaggedOnly: false
  });
  const [historyView, setHistoryView] = useState<HistoryView>("table");

  const [scorecardMonths, setScorecardMonths] = useState<string[]>([currentMonthValue()]);
  const [deleteModal, setDeleteModal] = useState<{ scorecardId: string; goalName: string } | null>(null);
  // Set when a to-do's "Go to scorecard" button is clicked — tells ScorecardsScreen which
  // employee card to auto-expand and scroll to. `nonce` changes on every click (even repeat
  // clicks on the same employee) so the scroll effect re-fires even if the target is unchanged.
  const [scorecardFocus, setScorecardFocus] = useState<{ employeeKey: string; periodType: "monthly" | "quarterly"; nonce: number } | null>(null);

  const isFixture = dataMode === "fixture";

  useEffect(() => {
    if (isFixture) {
      const stored = hydrateFromLocalStorage(cloneData(fixtureData));
      const hydrated = { ...stored, rippling: Object.fromEntries(Object.entries(stored.rippling).map(([period, rows]) => [period, flagRipplingManagers(rows)])) };
      setAppData(hydrated);
      setProfile(hydrated.profile);
      setCurrentUserEmail(hydrated.profile.email);
      setAuthenticated(true);
      localStorage.setItem(PROFILE_EMAIL_KEY, hydrated.profile.email);
      localStorage.setItem(PROFILE_ROLE_KEY, JSON.stringify(hydrated.profile));
      return;
    }

    // If Supabase drops an invite or recovery token on the root page (because redirectTo
    // was ignored), forward to /accept-invite so the password-setup page handles it.
    if (typeof window !== "undefined") {
      // PKCE flow: token arrives as ?code= query param
      const search = new URLSearchParams(window.location.search);
      const code = search.get("code");
      if (code) {
        window.location.replace("/accept-invite" + window.location.search);
        return;
      }
      // Implicit flow: token arrives as #access_token=...&type=invite|recovery
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const hashType = hash.get("type");
      if (hashType === "invite" || hashType === "recovery") {
        window.location.replace("/accept-invite" + window.location.hash);
        return;
      }
      // Surface any error Supabase drops into the URL hash (e.g. expired invite link).
      const hashError = hash.get("error_description") || hash.get("error");
      if (hashError) {
        const msg = decodeURIComponent(hashError).replace(/\+/g, " ");
        setAuthError(msg.includes("expired") || msg.includes("invalid")
          ? "This invite or reset link has expired. Ask an admin to send a new one."
          : msg);
        window.history.replaceState(null, "", window.location.pathname);
      }
    }

    let client: SupabaseClient;
    try {
      client = supabaseClient();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Supabase is not configured.");
      return;
    }
    setSb(client);
    client.auth.getSession().then(async ({ data }) => {
      if (data.session?.user) await loadSupabaseProfile(client, data.session.user.id, data.session.user.email || "");
    });
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user) setTimeout(() => loadSupabaseProfile(client, session.user.id, session.user.email || ""), 0);
      if (event === "SIGNED_OUT") {
        setAuthenticated(false);
        setProfile(null);
        setCurrentUserEmail("");
        localStorage.removeItem(PROFILE_EMAIL_KEY);
        localStorage.removeItem(PROFILE_ROLE_KEY);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [isFixture]);

  // Load maintenance mode on startup (and whenever sb becomes available)
  useEffect(() => {
    if (isFixture) return;
    const client = sb ?? (() => { try { return supabaseClient(); } catch { return null; } })();
    if (!client) return;
    loadSetting(client, "maintenance_mode").then((val) => {
      if (val !== null) setMaintenanceMode(val === "true");
    });
    loadSetting(client, RATIO_TIER_TARGETS_SETTING_KEY).then((val) => {
      setRatioTierTargets(parseRatioTierTargets(val));
    });
  }, [sb, isFixture]);

  async function saveRatioTierTargets(next: RatioTierTargets) {
    try {
      if (!isFixture) await saveSetting(sb ?? supabaseClient(), RATIO_TIER_TARGETS_SETTING_KEY, JSON.stringify(next));
      setRatioTierTargets(next);
      showToast("Ratio targets saved");
    } catch {
      showToast("Could not save ratio targets", "error");
    }
  }

  async function toggleMaintenanceMode(enabled: boolean) {
    setMaintenanceLoading(true);
    try {
      const client = sb ?? supabaseClient();
      await saveSetting(client, "maintenance_mode", enabled ? "true" : "false");
      setMaintenanceMode(enabled);
      showToast(enabled ? "Maintenance mode ON — non-admins will see a maintenance page" : "Maintenance mode OFF — app is live");
    } catch {
      showToast("Could not update maintenance mode", "error");
    } finally {
      setMaintenanceLoading(false);
    }
  }

  useEffect(() => {
    if (!authenticated) return;
    const managerScreens: Screen[] = ["setup", "scorecard", "todos", "rippling", "migrate", "users"];
    const adminScreens: Screen[] = ["rippling", "migrate", "users"];
    if (profile?.role === "user" && managerScreens.includes(mode)) setMode("history");
    else if (profile?.role === "manager" && adminScreens.includes(mode)) setMode("landing");
  }, [authenticated, mode, profile]);

  useEffect(() => {
    if (!authenticated || profile?.role !== "admin") return;
    // Team Scorecards needs the user list for the manual manager picker.
    if (mode !== "users" && mode !== "rippling" && mode !== "scorecard" && !(mode === "todos" && viewAsProfile)) return;
    if (mode === "scorecard" && adminUsers.length > 0) return;
    void loadAdminUsers();
  }, [authenticated, profile?.role, mode, viewAsProfile, isFixture, sb]);

  useEffect(() => {
    if (!authenticated || !effectiveProfile?.id) return;
    // In View As mode derive subordinates from adminUsers (already loaded for admins).
    if (viewAsProfile && adminUsers.length > 0) {
      setSubordinateProfiles(
        adminUsers
          .filter((u) => u.supervisorId === viewAsProfile.id)
          .map((u) => ({
            id: u.id,
            email: u.email,
            role: u.role,
            departments: u.departments,
            locations: u.locations,
            linkedEmployeeName: u.linkedEmployeeName,
            supervisorId: u.supervisorId,
            companyGoalsGrant: u.companyGoalsGrant,
          }))
      );
      // Walk the full reporting chain below viewAsProfile using the already-loaded adminUsers list.
      const chain = new Set<string>();
      let frontier = [viewAsProfile.id];
      for (let depth = 0; depth < 10 && frontier.length > 0; depth++) {
        const children = adminUsers.filter((u) => u.supervisorId && frontier.includes(u.supervisorId) && !chain.has(u.id)).map((u) => u.id);
        children.forEach((id) => chain.add(id));
        frontier = children;
      }
      setReviewChainIds(chain);
      // The person any scorecard viewAsProfile submits routes to — their own supervisor.
      const viewAsReviewer = viewAsProfile.supervisorId ? adminUsers.find((u) => u.id === viewAsProfile.supervisorId) : undefined;
      setReviewerName(viewAsReviewer ? (viewAsReviewer.fullName || viewAsReviewer.linkedEmployeeName || viewAsReviewer.email) : null);
      return;
    }
    // Normal mode: fetch on login so badge count is accurate from the start.
    if (!sb) return;
    sb.auth.getSession().then(({ data: { session } }) => {
      const token = session?.access_token;
      if (!token) return;
      fetch("/api/managers/subordinates", { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => r.json())
        .then((body) => {
          if (body.profiles) {
            setSubordinateProfiles(body.profiles.map((row: Record<string, unknown>) => ({
              id: String(row.id),
              email: "",
              role: (row.role as ProfileRole) || "manager",
              departments: Array.isArray(row.departments) ? row.departments : [],
              locations: Array.isArray(row.locations) ? row.locations : [],
              linkedEmployeeName: typeof row.linked_employee_name === "string" && row.linked_employee_name.trim() ? row.linked_employee_name.trim() : undefined,
              linkedNameAliases: parseNameAliases(row.linked_name_aliases),
              supervisorId: typeof row.supervisor_id === "string" ? row.supervisor_id : undefined,
              companyGoalsGrant: row.company_goals_grant === true,
            })));
          }
          if (Array.isArray(body.descendantIds)) {
            setReviewChainIds(new Set(body.descendantIds.map((id: unknown) => String(id))));
          }
          if (body.reviewer && typeof body.reviewer === "object") {
            const name = typeof body.reviewer.name === "string" && body.reviewer.name.trim() ? body.reviewer.name.trim() : body.reviewer.email;
            setReviewerName(typeof name === "string" && name ? name : null);
          } else {
            setReviewerName(null);
          }
        })
        .catch(() => {});
    });
  }, [authenticated, effectiveProfile?.id, viewAsProfile, adminUsers, sb]);

  // Resolved via /api/managers/company-goal-access — used as a fallback in resolveCompanyGoalAccess
  // when the real logged-in session isn't an admin (so adminUsers/companyGoalGrantedNames are empty
  // and inherited access can't be computed client-side).
  useEffect(() => {
    if (!authenticated || !profile?.id) return;
    if (profile.role === "admin" || profile.companyGoalsGrant) { setHasCompanyGoalAccess(true); return; }
    if (isFixture) { setHasCompanyGoalAccess(false); return; }
    if (!sb) return;
    sb.auth.getSession().then(({ data: { session } }) => {
      const token = session?.access_token;
      if (!token) return;
      fetch("/api/managers/company-goal-access", { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => r.json())
        .then((body) => { if (typeof body.access === "boolean") setHasCompanyGoalAccess(body.access); })
        .catch(() => {});
    });
  }, [authenticated, profile?.id, profile?.role, profile?.companyGoalsGrant, isFixture, sb]);

  // Load employee period type preferences (which employees are on quarterly scorecards).
  // For admins, derive from adminUsers. For managers, call the lightweight API endpoint.
  useEffect(() => {
    if (!authenticated || !sb) return;
    if (adminUsers.length > 0) {
      const map: Record<string, "monthly" | "quarterly"> = {};
      for (const u of adminUsers) {
        // Unlinked accounts can still have a scorecard built under their name (Build Scorecard).
        const name = u.linkedEmployeeName || u.fullName?.trim();
        if (name && u.scorecardPeriodType === "quarterly") {
          map[name] = "quarterly";
        }
      }
      setEmployeePeriodTypes(map);
      return;
    }
    sb.auth.getSession().then(({ data: { session } }) => {
      const token = session?.access_token;
      if (!token) return;
      fetch("/api/employee-period-types", { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => r.json())
        .then((body) => { if (body.periodTypes) setEmployeePeriodTypes(body.periodTypes); })
        .catch(() => {});
    });
  }, [authenticated, adminUsers, sb]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  async function loadSupabaseProfile(client: SupabaseClient, userId: string, email: string) {
    setCurrentUserEmail(email);
    localStorage.setItem(PROFILE_EMAIL_KEY, email);
    const { data, error } = await client.from("manager_profiles").select("*").eq("id", userId).maybeSingle();
    if (error) {
      setAuthError("Could not load your access profile. Try again or ask an admin to check your role.");
      await client.auth.signOut();
      return;
    }
    let loadedProfile = configuredProfileFromRow(email, data);
    if (!loadedProfile) {
      setProfile(null);
      setAuthenticated(false);
      setCurrentUserEmail("");
      localStorage.removeItem(PROFILE_EMAIL_KEY);
      localStorage.removeItem(PROFILE_ROLE_KEY);
      setAuthError("Your account exists but has not been assigned access. Ask an admin to assign your role.");
      await client.auth.signOut();
      return;
    }

    // Auto-link valid profiles when email matches an employee name.
    if (!loadedProfile.linkedEmployeeName) {
      const candidateName = nameFromEmail(email);
      if (candidateName) {
        const { data: ripplingRows } = await client.from("rippling_employees").select("full_name").limit(1000);
        const match = (ripplingRows || []).find((r: Record<string, any>) =>
          (r.full_name || "").toLowerCase() === candidateName.toLowerCase()
        );
        if (match?.full_name) {
          const updateResult = await client.from("manager_profiles").update({ linked_employee_name: match.full_name }).eq("id", userId);
          if (!updateResult.error) loadedProfile = { ...loadedProfile, linkedEmployeeName: match.full_name };
        }
      }
    }

    setProfile(loadedProfile);
    localStorage.setItem(PROFILE_ROLE_KEY, JSON.stringify(loadedProfile));
    setAuthenticated(true);
    await loadSupabaseData(client, loadedProfile);
  }

  // PostgREST caps unpaginated selects at 1000 rows. The actuals table already exceeds that,
  // so a plain .select("*") silently drops rows (which ones is undefined without an ORDER BY) —
  // page through in batches so no actuals get lost as the table keeps growing. Scorecards passed
  // 1000 too — the last months by text sort ("April …") were silently missing from Historical Data.
  // `build` adds filters/ordering; order by a unique key so pages can't overlap or skip rows.
  async function fetchAllRows(
    client: SupabaseClient,
    table: string,
    build: (q: any) => any = (q) => q,
    pageSize = 1000
  ) {
    const rows: Record<string, any>[] = [];
    let from = 0;
    for (;;) {
      const { data, error } = await build(client.from(table).select("*")).range(from, from + pageSize - 1);
      if (error) return { data: rows, error };
      rows.push(...(data || []));
      if (!data || data.length < pageSize) break;
      from += pageSize;
    }
    return { data: rows, error: null as null };
  }

  async function loadSupabaseData(client: SupabaseClient, loadedProfile: ManagerProfile) {
    const isUser = loadedProfile.role === "user";

    if (isUser) {
      const linkedName = loadedProfile.linkedEmployeeName;
      const scQuery = fetchAllRows(client, "scorecards", (q) =>
        (linkedName ? q.eq("employee_name", linkedName) : q).order("id")
      );

      const [scResult, goalsResult, actualsResult, ripplingResult, assignmentsResult, settingsResult, overridesResult] = await Promise.all([
        scQuery,
        client.from("goals_bank").select("*").order("goal_tier").order("department").order("name"),
        fetchAllRows(client, "actuals"),
        linkedName
          ? client.from("rippling_employees").select("*").eq("full_name", linkedName).order("period", { ascending: false })
          : client.from("rippling_employees").select("*").order("period", { ascending: false }),
        linkedName
          ? client.from("goal_assignments").select("*").eq("employee_name", linkedName)
          : client.from("goal_assignments").select("*"),
        linkedName
          ? client.from("employee_scorecard_settings").select("*").eq("employee_name", linkedName)
          : client.from("employee_scorecard_settings").select("*"),
        linkedName
          ? client.from("employee_overrides").select("*").eq("employee_name", linkedName)
          : client.from("employee_overrides").select("*"),
      ]);
      // Empty (not an error) until the employee_overrides migration has run.
      const employeeOverrides = overridesResult.error ? [] : (overridesResult.data || []).map(employeeOverrideFromRow);

      const scorecards = sortScorecardsNewestFirst((scResult.data || []).map(scorecardFromRow));
      const goals = (goalsResult.data || []).map(goalFromRow);

      const rippling: Record<string, Employee[]> = {};
      for (const row of ripplingResult.data || []) {
        const period = row.period || fixtureMonth;
        const [emp] = applyEmployeeOverrides(period, [employeeFromRow(row)], employeeOverrides);
        rippling[period] = [...(rippling[period] || []), emp];
      }
      for (const period of Object.keys(rippling)) rippling[period] = flagRipplingManagers(rippling[period]);

      const actualsByPeriod: Record<string, Record<string, any>[]> = {};
      for (const row of actualsResult.data || []) {
        const period = row.period || "";
        if (!actualsByPeriod[period]) actualsByPeriod[period] = [];
        actualsByPeriod[period].push(row);
      }
      const actuals: Record<string, ActualsByKey> = {};
      for (const [period, rows] of Object.entries(actualsByPeriod)) {
        actuals[period] = actualsFromRows(rows);
      }

      const goalAssignments: GoalAssignment[] = (assignmentsResult.data || []).map(goalAssignmentFromRow);
      const employeeScorecardSettings: EmployeeScorecardSettings[] = dedupeSettings((settingsResult.data || []).map(employeeScorecardSettingsFromRow));

      setAppData((current) => ({ ...current, goals, scorecards, rippling, actuals: { ...current.actuals, ...actuals }, goalAssignments, employeeScorecardSettings, employeeOverrides }));
      setMyGoals(goals);
      return;
    }

    const [goalsResult, scorecardsResult, ripplingResult, actualsResult, assignmentsResult, settingsResult, overridesResult, manualResult] = await Promise.all([
      client.from("goals_bank").select("*").order("goal_tier").order("department").order("name"),
      fetchAllRows(client, "scorecards", (q) => q.order("id")),
      client.from("rippling_employees").select("*").order("period", { ascending: false }),
      fetchAllRows(client, "actuals"),
      client.from("goal_assignments").select("*").order("created_at", { ascending: false }),
      client.from("employee_scorecard_settings").select("*"),
      client.from("employee_overrides").select("*"),
      client.from("manual_employees").select("*")
    ]);
    // Empty (not an error) until the manual_employees migration has run.
    const manualEmployees: Record<string, Employee[]> = {};
    for (const row of manualResult.error ? [] : manualResult.data || []) {
      manualEmployees[row.period] = [...(manualEmployees[row.period] || []), manualEmployeeFromRow(row)];
    }
    // Empty (not an error) until the employee_overrides migration has run.
    const employeeOverrides = overridesResult.error ? [] : (overridesResult.data || []).map(employeeOverrideFromRow);

    const rippling: Record<string, Employee[]> = {};
    const allEmployees: Employee[] = [];
    for (const row of ripplingResult.data || []) {
      const period = row.period || fixtureMonth;
      const [emp] = applyEmployeeOverrides(period, [employeeFromRow(row)], employeeOverrides);
      rippling[period] = [...(rippling[period] || []), emp];
      allEmployees.push(emp);
    }
    for (const period of Object.keys(rippling)) rippling[period] = flagRipplingManagers(rippling[period]);

    // Group actuals rows by period and convert to ActualsByKey maps
    const actualsByPeriod: Record<string, Record<string, any>[]> = {};
    for (const row of actualsResult.data || []) {
      const period = row.period || "";
      if (!actualsByPeriod[period]) actualsByPeriod[period] = [];
      actualsByPeriod[period].push(row);
    }
    const actuals: Record<string, ActualsByKey> = {};
    for (const [period, rows] of Object.entries(actualsByPeriod)) {
      actuals[period] = actualsFromRows(rows);
    }

    const rawGoals = (goalsResult.data || []).map(goalFromRow);
    // Company goals are org-wide and aren't scoped by the viewer's own department/location —
    // access to them is governed separately by resolveCompanyGoalAccess downstream.
    // Team members assigned to a manager can sit outside the manager's department/location
    // scope — keep their department/individual goals so their scorecards are complete.
    const managedEmps = loadedProfile.role === "manager"
      ? (() => { const names = managedEmployeeNames(loadedProfile, allEmployees); return allEmployees.filter((e) => names.has(e.name)); })()
      : [];
    const inScope = new Set(scopedForProfile(rawGoals.filter((g) => g.goalTier !== "company"), loadedProfile));
    const goals = [
      ...rawGoals.filter((g) => g.goalTier === "company"),
      ...rawGoals.filter((g) => g.goalTier !== "company" && (inScope.has(g) || managedEmps.some((e) =>
        g.goalTier === "individual" && g.employeeName
          ? g.employeeName === e.name
          : g.department === e.department && (!g.location || g.location === e.location) && (g.goalTier === "department" || !g.role || g.role === e.role)
      )))
    ];
    // Row-level security already limits which scorecards come back; the screens re-scope by
    // the viewer (including View As) downstream.
    const scorecards = sortScorecardsNewestFirst((scorecardsResult.data || []).map(scorecardFromRow));
    const goalAssignments: GoalAssignment[] = (assignmentsResult.data || []).map(goalAssignmentFromRow);
    const employeeScorecardSettings: EmployeeScorecardSettings[] = (settingsResult.data || []).map(employeeScorecardSettingsFromRow);
    setAppData((current) => ({ ...current, goals, scorecards, rippling, actuals: { ...current.actuals, ...actuals }, goalAssignments, employeeScorecardSettings, employeeOverrides, manualEmployees }));
    setMyGoals(rawGoals);
  }

  async function signIn() {
    setAuthError("");
    setAuthNotice("");
    if (!authEmail || !authPassword) {
      setAuthError("Enter email and password");
      return;
    }
    if (!sb) {
      setAuthError("Connection error. Reload the page and try again.");
      return;
    }
    const result = await sb.auth.signInWithPassword({ email: authEmail, password: authPassword });
    if (result.error) {
      setAuthError(result.error.message.includes("Invalid login") ? "Incorrect email or password." : result.error.message);
      return;
    }
    setAuthPassword("");
  }

  async function forgotPassword() {
    setAuthError("");
    setAuthNotice("");
    if (!authEmail) {
      setAuthError('Enter your email, then click "Forgot password?"');
      return;
    }
    if (!sb) {
      setAuthError("Connection error. Reload the page and try again.");
      return;
    }
    setResetLoading(true);
    const result = await sb.auth.resetPasswordForEmail(authEmail, {
      redirectTo: `${window.location.origin}/accept-invite`
    });
    setResetLoading(false);
    if (result.error) {
      setAuthError(result.error.message);
      return;
    }
    setAuthNotice(`If an account exists for ${authEmail}, we've sent a password reset link.`);
  }

  async function signOut() {
    if (sb) await sb.auth.signOut();
    if (isFixture) {
      setAuthenticated(false);
      setProfile(null);
      setCurrentUserEmail("");
    }
    setMode("landing");
  }

  function showToast(message: string, type: "success" | "error" = "success") {
    setToast({ message, type });
  }

  function showSupabaseError(error: unknown, fallback: string) {
    const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : fallback;
    showToast(message, "error");
  }

  async function linkEmployeeProfile(name: string) {
    if (!profile || !sb) return;
    const { error } = await sb.from("manager_profiles").update({ linked_employee_name: name }).eq("id", profile.id);
    if (error) {
      showSupabaseError(error, "Could not save. Check Supabase RLS policies.");
      return;
    }
    const updated = { ...profile, linkedEmployeeName: name };
    setProfile(updated);
    localStorage.setItem(PROFILE_ROLE_KEY, JSON.stringify(updated));
    showToast(`Linked to ${name}`);
  }

  async function adminUsersRequest(method: "GET" | "POST" | "PATCH", payload?: unknown) {
    if (!sb) {
      showToast("Supabase is not connected.", "error");
      return null;
    }
    const sessionResult = await sb.auth.getSession();
    const token = sessionResult.data.session?.access_token;
    if (sessionResult.error || !token) {
      showToast("Sign in again to manage users.", "error");
      return null;
    }
    let response: Response;
    try {
      response = await fetch("/api/admin/users", {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(payload ? { "Content-Type": "application/json" } : {})
        },
        body: payload ? JSON.stringify(payload) : undefined
      });
    } catch {
      showToast("User management request failed.", "error");
      return null;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(typeof body.error === "string" ? body.error : "User management request failed.", "error");
      return null;
    }
    return body;
  }

  async function loadAdminUsers() {
    if (isFixture) {
      setAdminUsers(fixtureManagedUsers);
      return;
    }
    setAdminUsersLoading(true);
    try {
      const body = await adminUsersRequest("GET");
      if (body?.users) setAdminUsers(body.users);
    } finally {
      setAdminUsersLoading(false);
    }
  }

  async function inviteAdminUser(payload: AdminUserPayload) {
    const normalized = normalizeAdminUserPayload(payload, { requireEmail: true });
    if (!normalized.ok) {
      showToast(normalized.error, "error");
      return false;
    }
    if (isFixture) {
      const invited: AdminManagedUser = {
        id: `fixture-${normalized.value.email}`,
        email: normalized.value.email!,
        role: normalized.value.role,
        departments: normalized.value.departments,
        locations: normalized.value.locations,
        linkedEmployeeName: normalized.value.linkedEmployeeName,
        hasProfile: true,
        status: "invited",
        invitedAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };
      setAdminUsers((current) => [invited, ...current.filter((user) => user.email !== invited.email)]);
      showToast("Invite simulated");
      return true;
    }
    const body = await adminUsersRequest("POST", normalized.value);
    if (!body?.user) return false;
    setAdminUsers((current) => [body.user, ...current.filter((user) => user.id !== body.user.id)]);
    showToast("Invite sent");
    return true;
  }

  async function resendAdminInvite(user: AdminManagedUser) {
    if (isFixture) {
      showToast(`Invite resent to ${user.email}`);
      return;
    }
    if (!sb) { showToast("Supabase is not connected.", "error"); return; }
    const sessionResult = await sb.auth.getSession();
    const token = sessionResult.data.session?.access_token;
    if (!token) { showToast("Sign in again to manage users.", "error"); return; }
    let response: Response;
    try {
      response = await fetch("/api/admin/users?resend=true", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: user.email, role: user.role, departments: user.departments, locations: user.locations, linkedEmployeeName: user.linkedEmployeeName, allDepartments: user.departments.length === 0, allLocations: user.locations.length === 0 })
      });
    } catch {
      showToast("Failed to resend invite.", "error");
      return;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      showToast(typeof body.error === "string" ? body.error : "Failed to resend invite.", "error");
      return;
    }
    showToast(`Invite resent to ${user.email}`);
  }

  async function updateAdminUser(payload: AdminUserPayload) {
    const normalized = normalizeAdminUserPayload(payload, { requireId: true });
    if (!normalized.ok) {
      showToast(normalized.error, "error");
      return false;
    }
    if (isFixture) {
      setAdminUsers((current) => current.map((user) => user.id === normalized.value.id ? { ...user, ...normalized.value, hasProfile: true } : user));
      showToast("User updated");
      return true;
    }
    const body = await adminUsersRequest("PATCH", normalized.value);
    if (!body?.user) return false;
    setAdminUsers((current) => current.map((user) => user.id === body.user.id ? body.user : user));
    showToast("User updated");
    return true;
  }

  async function deactivateAdminUser(user: AdminManagedUser) {
    if (isFixture) {
      setAdminUsers((current) => current.map((u) => u.id === user.id ? { ...u, status: "deactivated" as const, deactivatedAt: new Date().toISOString() } : u));
      showToast("User deactivated");
      return;
    }
    if (!sb) return;
    const sessionResult = await sb.auth.getSession();
    const token = sessionResult.data.session?.access_token;
    if (!token) { showToast("Sign in again to manage users.", "error"); return; }
    const response = await fetch("/api/admin/users?action=deactivate", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id: user.id })
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) { showToast(body?.error ?? "Failed to deactivate user.", "error"); return; }
    setAdminUsers((current) => current.map((u) => u.id === body.user.id ? body.user : u));
    showToast("User deactivated");
  }

  async function reactivateAdminUser(user: AdminManagedUser) {
    if (isFixture) {
      setAdminUsers((current) => current.map((u) => u.id === user.id ? { ...u, status: "active" as const, deactivatedAt: undefined } : u));
      showToast("User reactivated");
      return;
    }
    if (!sb) return;
    const sessionResult = await sb.auth.getSession();
    const token = sessionResult.data.session?.access_token;
    if (!token) { showToast("Sign in again to manage users.", "error"); return; }
    const response = await fetch("/api/admin/users?action=reactivate", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id: user.id })
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) { showToast(body?.error ?? "Failed to reactivate user.", "error"); return; }
    setAdminUsers((current) => current.map((u) => u.id === body.user.id ? body.user : u));
    showToast("User reactivated");
  }

  async function deleteAdminUser(user: AdminManagedUser) {
    if (isFixture) {
      setAdminUsers((current) => current.filter((u) => u.id !== user.id));
      showToast("User deleted");
      return;
    }
    if (!sb) return;
    const sessionResult = await sb.auth.getSession();
    const token = sessionResult.data.session?.access_token;
    if (!token) { showToast("Sign in again to manage users.", "error"); return; }
    const response = await fetch(`/api/admin/users?id=${encodeURIComponent(user.id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) { showToast(body?.error ?? "Failed to delete user.", "error"); return; }
    setAdminUsers((current) => current.filter((u) => u.id !== user.id));
    showToast("User deleted");
  }

  const months = useMemo(() => {
    const values = new Set<string>([fixtureMonth, ...Object.keys(appData.rippling)]);
    // include 24 months back through 12 months forward so every month is always selectable
    const today = new Date();
    for (let offset = -24; offset <= 12; offset++) {
      const d = new Date(today.getFullYear(), today.getMonth() + offset, 1);
      values.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    return Array.from(values).sort().reverse();
  }, [appData.rippling, appData.scorecards]);

  const visibleGoals = useMemo(() => {
    const periodActualsForBank = appData.actuals[formatMonthLabel(bankMonth)] || {};
    let goals = appData.goals;
    // Scope goals to the manager's team — individual goals by employee name, others by dept/location
    if (effectiveProfile && effectiveProfile.role !== "admin") {
      const teamNames = new Set(
        scopedEmployeesForProfile(Object.values(appData.rippling).flat(), effectiveProfile, Object.values(appData.rippling).flat()).map((e) => e.name)
      );
      goals = goals.filter((g) => {
        if (g.goalTier === "company") return resolveCompanyGoalAccess(effectiveProfile);
        if (g.goalTier === "individual" && g.employeeName) return teamNames.has(g.employeeName);
        // dept/individual-with-role: use dept/location scoping
        return scopedForProfile([g], effectiveProfile).length > 0;
      });
    } else if (effectiveProfile && effectiveProfile.role === "admin") {
      // admins see everything
    }
    goals = goals.filter((goal) => {
      const activeThisMonth = goalActiveForMonth(goal, bankMonth);
      if (!activeThisMonth) {
        // endMonth has passed — show as inactive only when showInactive is on
        return bankFilters.showInactive;
      }
      // Legacy global-inactive goals
      if (!goal.active) return bankFilters.showInactive;
      // Active this month — respect the single-month inactive flag
      if (!bankFilters.showInactive) {
        return !periodActualsForBank["__monthly_inactive__" + actualKey(goal)];
      }
      return true;
    });
    if (bankFilters.types.length > 0 && bankFilters.types.length < 3) goals = goals.filter((goal) => bankFilters.types.includes(goal.goalTier));
    if (bankFilters.location) goals = goals.filter((goal) => !goal.location || goal.location === bankFilters.location);
    if (bankFilters.departments.length < departments.length) goals = goals.filter((goal) => !goal.department || bankFilters.departments.includes(goal.department));
    if (bankFilters.search.trim()) {
      const q = bankFilters.search.trim().toLowerCase();
      goals = goals.filter((goal) => [goal.name, goal.department, goal.location, goal.employeeName].filter(Boolean).join(" ").toLowerCase().includes(q));
    }
    return [...goals].sort((a, b) => {
      const field = bankFilters.sort as keyof Goal;
      return String(a[field] || "").localeCompare(String(b[field] || "")) || a.name.localeCompare(b.name);
    });
  }, [appData.goals, appData.actuals, appData.rippling, bankFilters, bankMonth, effectiveProfile]);

  const allRipplingEmployees = useMemo(() => { const employees = [...Object.values(appData.rippling).flat(), ...Object.values(appData.manualEmployees || {}).flat()]; if (Object.keys(titleOverrideMap).length === 0) return employees; return employees.map((emp) => titleOverrideMap[emp.name] ? { ...emp, role: titleOverrideMap[emp.name] } : emp); }, [appData.rippling, appData.manualEmployees, titleOverrideMap]);

  // Employee names in the effective profile's own reporting tree (via Employee.manager) — lets a
  // manager reopen/resubmit a scorecard for anyone under them, the same admin-only escape hatch
  // ScorecardCard otherwise gates on isAdmin. Never includes the manager's own name (getReportingTree
  // excludes the root), so a manager can't reopen their own scorecard through this path.
  const reopenableEmployeeNames = useMemo(() => {
    if (!effectiveProfile?.linkedEmployeeName) return new Set<string>();
    return getReportingTree(effectiveProfile.linkedEmployeeName, allRipplingEmployees);
  }, [effectiveProfile, allRipplingEmployees]);

  // Deduplicated employees: most recent period wins when the same name appears in multiple uploads
  const latestRipplingEmployees = useMemo(() => {
    const periods = Object.keys(appData.rippling).sort().reverse();
    const seen = new Set<string>();
    const result: Employee[] = [];
    for (const period of periods) {
      for (const emp of appData.rippling[period] || []) {
        if (!seen.has(emp.name)) {
          seen.add(emp.name);
          result.push(emp);
        }
      }
    }
    return result;
  }, [appData.rippling]);

  // Latest Rippling rows plus anyone entered by hand who isn't in Rippling — the people a goal
  // can be assigned to from Goals & Actuals. A Rippling row wins over a manual one.
  const latestTeamEmployees = useMemo(() => {
    const seen = new Set(latestRipplingEmployees.map((e) => e.name));
    const result = [...latestRipplingEmployees];
    for (const period of Object.keys(appData.manualEmployees || {}).sort().reverse()) {
      for (const emp of appData.manualEmployees?.[period] || []) {
        if (!seen.has(emp.name)) { seen.add(emp.name); result.push(emp); }
      }
    }
    return result;
  }, [latestRipplingEmployees, appData.manualEmployees]);

  // Rippling rows with title/department/location locked to day 1 of each month — what every
  // scorecard is built from, so a mid-month change only takes effect the following month.
  const scorecardRippling = useMemo(() => lockMonthStartProfiles(appData.rippling), [appData.rippling]);

  // Employee record for the logged-in user (for the Personal Scorecard panel).
  // Falls back to the most recent submitted scorecard if the employee isn't in Rippling,
  // so the personal scorecard always shows applicable goals even before payroll data is uploaded.
  const myEmployee = useMemo(() => {
    if (!effectiveProfile?.linkedEmployeeName) return null;
    const fromRippling = latestTeamEmployees.find((e) => e.name === effectiveProfile.linkedEmployeeName);
    if (fromRippling) {
      // Apply title override from manager profile if set
      return effectiveProfile.titleOverride
        ? { ...fromRippling, role: effectiveProfile.titleOverride }
        : fromRippling;
    }
    // Fall back to most recent submitted scorecard for role/dept/location
    const latestSc = [...appData.scorecards]
      .filter((sc) => sc.employeeName === effectiveProfile.linkedEmployeeName)
      .sort((a, b) => historyPeriodKey(b.scorecardMonth).localeCompare(historyPeriodKey(a.scorecardMonth)))[0];
    if (latestSc) {
      return {
        id: latestSc.employeeName,
        name: latestSc.employeeName,
        role: effectiveProfile.titleOverride ?? latestSc.role,
        department: latestSc.department,
        location: latestSc.location,
        manager: "",
        payType: latestSc.payType,
        hourlyRate: latestSc.hourlyRate,
        annualPay: latestSc.annualPay,
        grossEarnings: undefined,
        hoursWorked: undefined,
        isExempt: undefined,
        employmentType: undefined,
      } as Employee;
    }
    return null;
  }, [effectiveProfile, latestTeamEmployees, appData.scorecards]);

  // Scorecards belonging to the effective user (for the Personal Scorecard panel)
  const myOwnScorecards = useMemo(() => {
    if (!effectiveProfile?.linkedEmployeeName) return [];
    return [...appData.scorecards.filter((sc) => sc.employeeName === effectiveProfile.linkedEmployeeName)]
      .sort((a, b) => {
        function key(period: string) {
          const qm = period.match(/^Q(\d) (\d{4})$/);
          if (qm) return `${qm[2]}-${String((parseInt(qm[1]) - 1) * 3 + 1).padStart(2, "0")}`;
          const d = new Date(`${period} 1`);
          return isNaN(d.getTime()) ? period : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        }
        return key(a.scorecardMonth).localeCompare(key(b.scorecardMonth));
      });
  }, [effectiveProfile, appData.scorecards]);

  // Current team members are the people in the latest Rippling upload; everyone else with
  // history (e.g. former team members backfilled from Drive) is "former". No uploads → all current.
  // Someone entered manually (not in Rippling yet) is current unless Rippling has them later.
  const currentTeamNames = useMemo(() => {
    const latest = Object.keys(appData.rippling).filter((p) => appData.rippling[p]?.length).sort().pop();
    if (!latest) return null;
    const names = new Set(appData.rippling[latest].map((e) => e.name));
    const lastUpload = new Map<string, string>();
    for (const [period, rows] of Object.entries(appData.rippling)) {
      for (const e of rows) if ((lastUpload.get(e.name) || "") < period) lastUpload.set(e.name, period);
    }
    for (const [period, rows] of Object.entries(appData.manualEmployees || {})) {
      for (const e of rows) if ((lastUpload.get(e.name) || "") < period) names.add(e.name);
    }
    return names;
  }, [appData.rippling, appData.manualEmployees]);

  // Pending and returned scorecards stay out of Historical Data until approved. Scorecards
  // under an older name of a current team member (e.g. someone who left and came back) are
  // shown under their current name, so their history isn't split into Former.
  const canonicalHistoryScorecards = useMemo(() => {
    const scoped = scopedScorecardsForProfile(appData.scorecards, effectiveProfile, allRipplingEmployees).filter(isFinalizedForHistory);
    const canonical = currentTeamNames
      ? buildCanonicalNameMap(scoped.map((sc) => sc.employeeName), currentTeamNames, effectiveProfile?.knownProfiles || [])
      : new Map<string, string>();
    return scoped.map((sc) => {
      const name = canonical.get(sc.employeeName);
      return name ? { ...sc, employeeName: name } : sc;
    });
  }, [appData.scorecards, effectiveProfile, allRipplingEmployees, currentTeamNames]);
  const historyScorecards = useMemo(() => {
    return canonicalHistoryScorecards
      .filter((sc) => {
        if (historyFilters.teamStatus === "all" || !currentTeamNames) return true;
        return currentTeamNames.has(sc.employeeName) === (historyFilters.teamStatus === "current");
      })
      .filter((sc) => historyFilters.periodType === "all" || isQuarterLabel(sc.scorecardMonth) === (historyFilters.periodType === "quarterly"));
  }, [canonicalHistoryScorecards, historyFilters.teamStatus, historyFilters.periodType, currentTeamNames]);

  const filteredHistory = useMemo(() => {
    return historyScorecards.filter((scorecard) => {
      if (historyFilters.flaggedOnly && !scorecard.flag120) return false;
      if (historyFilters.period && scorecard.scorecardMonth !== historyFilters.period) return false;
      if (historyFilters.location && scorecard.location !== historyFilters.location) return false;
      if (historyFilters.departments.length && !historyFilters.departments.includes(scorecard.department || "")) return false;
      if (historyFilters.goal && !scorecard.goals.some((goal) => goal.name === historyFilters.goal)) return false;
      if (historyFilters.employees.length && !historyFilters.employees.includes(scorecard.employeeName)) return false;
      if (historyFilters.search) {
        const haystack = [scorecard.employeeName, scorecard.role, scorecard.department, scorecard.location, scorecard.manager].join(" ").toLowerCase();
        if (!haystack.includes(historyFilters.search.toLowerCase())) return false;
      }
      return true;
    });
  }, [historyScorecards, historyFilters]);

  // workMonth = the most recently completed month (always previous calendar month)
  const workMonth = useMemo(() => {
    const d = new Date();
    const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
  }, []);



  const missingActuals = useMemo(() => {
    const actuals = appData.actuals[formatMonthLabel(workMonth)] || {};
    const isAdmin = roleAtLeast(effectiveProfile, "admin");
    const canSeeCompany = isAdmin || resolveCompanyGoalAccess(effectiveProfile);
    return appData.goals.filter((goal) =>
      goalActiveForMonth(goal, workMonth) &&
      (goal.goalTier === "company" || goal.goalTier === "department") &&
      (canSeeCompany || goal.goalTier !== "company") &&
      scopedForProfile([goal], effectiveProfile).length > 0 &&
      actuals[metaKey("target", goal)] != null &&
      actuals[metaKey("min", goal)] != null &&
      actuals[actualKey(goal)] == null
    );
  }, [appData.goals, appData.actuals, appData.rippling, workMonth, effectiveProfile, adminUsers, companyGoalGrantedNames, hasCompanyGoalAccess]);

  const missingScorecards = useMemo(() => {
    const employees = appData.rippling[workMonth] || [];
    const monthActuals = appData.actuals[formatMonthLabel(workMonth)];
    return employees.filter((employee) =>
      !isBelowMinHours(scorecardHours(employee, monthActuals)) &&
      !appData.scorecards.some((sc) => sc.employeeName === employee.name && sc.scorecardMonth === formatMonthLabel(workMonth))
    );
  }, [appData.rippling, appData.scorecards, appData.actuals, workMonth]);

  const missingCurrentTargets = useMemo(() => {
    const today = new Date();
    const currentMonthVal = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    const currentLabel = formatMonthLabel(currentMonthVal);
    const monthActuals = appData.actuals[currentLabel] || {};
    const quarterActuals = appData.actuals[quarterKeyForMonth(currentMonthVal)] || {};
    const isAdmin = roleAtLeast(effectiveProfile, "admin");
    const canSeeCompany = isAdmin || resolveCompanyGoalAccess(effectiveProfile);
    return appData.goals.filter((g) =>
      goalActiveForMonth(g, currentMonthVal) &&
      (canSeeCompany ? true : g.goalTier !== "company") &&
      (g.goalTier === "company" || g.goalTier === "department") &&
      scopedForProfile([g], effectiveProfile).length > 0 &&
      (g.periodType === "quarterly" ? quarterActuals : monthActuals)[metaKey("target", g)] == null
    );
  }, [appData.goals, appData.actuals, appData.rippling, effectiveProfile, adminUsers, companyGoalGrantedNames, hasCompanyGoalAccess]);

  const missingNextTargets = useMemo(() => {
    const today = new Date();
    const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    const nextVal = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    const nextLabel = formatMonthLabel(nextVal);
    const monthActuals = appData.actuals[nextLabel] || {};
    const quarterActuals = appData.actuals[quarterKeyForMonth(nextVal)] || {};
    const isAdmin = roleAtLeast(effectiveProfile, "admin");
    const canSeeCompany = isAdmin || resolveCompanyGoalAccess(effectiveProfile);
    return appData.goals.filter((g) =>
      goalActiveForMonth(g, nextVal) &&
      (canSeeCompany ? true : g.goalTier !== "company") &&
      (g.goalTier === "company" || g.goalTier === "department") &&
      scopedForProfile([g], effectiveProfile).length > 0 &&
      (g.periodType === "quarterly" ? quarterActuals : monthActuals)[metaKey("target", g)] == null
    );
  }, [appData.goals, appData.actuals, appData.rippling, effectiveProfile, adminUsers, companyGoalGrantedNames, hasCompanyGoalAccess]);

  const todos = useMemo(() => {
    const tasks: { label: string; detail: string; action: Screen }[] = [];
    if (roleAtLeast(effectiveProfile, "admin") && !appData.rippling[workMonth]?.length) tasks.push({ label: "Upload Rippling data", detail: `${formatMonthLabel(workMonth)} data not uploaded yet.`, action: "rippling" });
    if (missingActuals.length) tasks.push({ label: "Enter shared actuals", detail: `${missingActuals.length} company or department goals need actuals.`, action: "setup" });
    if (missingCurrentTargets.length) tasks.push({ label: "Set current month goals", detail: `${missingCurrentTargets.length} goals are missing a goal value for this month.`, action: "todos" });
    return tasks;
  }, [appData.rippling, workMonth, missingActuals, missingCurrentTargets, effectiveProfile]);

  const todoBadgeCount = useMemo(() => {
    const ripplingPending = roleAtLeast(effectiveProfile, "admin") && !appData.rippling[workMonth]?.length ? 1 : 0;
    // Exclude goals that fall within a subordinate manager's scope — those belong
    // to the "My managers" view, not the current user's own task list.
    const isSubordinateGoal = (g: Goal) =>
      subordinateProfiles.length > 0 && subordinateProfiles.some((sp) => scopedForProfile([g], sp).length > 0);
    const ownActuals = missingActuals.filter((g) => !isSubordinateGoal(g));
    const ownCurrentTargets = missingCurrentTargets.filter((g) => !isSubordinateGoal(g));
    const ownNextTargets = missingNextTargets.filter((g) => !isSubordinateGoal(g));
    return ripplingPending + ownActuals.length + ownCurrentTargets.length + ownNextTargets.length;
  }, [effectiveProfile, appData.rippling, workMonth, missingActuals, missingCurrentTargets, missingNextTargets, subordinateProfiles]);

  // Aggregated data backing the Dashboard (home) screen. Everything here is derived
  // from existing app state — no new data sources.
  const dashboard = useMemo(() => {
    const workMonthLabel = formatMonthLabel(workMonth);
    const isManagerRole = roleAtLeast(effectiveProfile, "manager");

    // Team / org rollup (manager + admin)
    const scopedScorecards = scopedScorecardsForProfile(appData.scorecards, effectiveProfile, allRipplingEmployees);
    const submittedThisMonth = scopedScorecards.filter((sc) => sc.scorecardMonth === workMonthLabel);
    const scopedEmployees = scopedEmployeesForProfile(appData.rippling[workMonth] || [], effectiveProfile, allRipplingEmployees);
    // Employees who worked under the minimum hours, or who are on quarterly scorecards, don't owe a
    // monthly scorecard — exclude them from the expected/missing counts so neither looks like an
    // outstanding task. Matches the Team Scorecards Progress view, which keeps quarterly people
    // off the monthly tab.
    const workMonthActuals = appData.actuals[workMonthLabel];
    const eligibleScopedEmployees = scopedEmployees.filter((emp) => expectsMonthlyScorecard(emp, workMonthActuals, employeePeriodTypes));
    const expected = eligibleScopedEmployees.length;
    // Only scorecards from people who owe one count toward "Submitted", so it can never read more
    // than expected (e.g. a scorecard built for someone under the hours minimum or on quarterly
    // scorecards). Bonus and achievement totals below still use every submitted scorecard.
    const submittedCount = eligibleScopedEmployees.filter(
      (emp) => submittedThisMonth.some((sc) => sc.employeeName === emp.name)
    ).length;
    const totalBonus = submittedThisMonth.reduce((sum, sc) => sum + (sc.bonusAmount || 0), 0);
    const avgAchievement = submittedThisMonth.length
      ? submittedThisMonth.reduce((sum, sc) => sum + (sc.weightedAchievement || 0), 0) / submittedThisMonth.length
      : 0;
    // Pending and returned scorecards aren't in Historical Data yet, so count only the flags
    // the tile's link can show.
    const flags = submittedThisMonth.filter((sc) => sc.flag120 && isFinalizedForHistory(sc)).length;
    const recent = [...scopedScorecards]
      .sort((a, b) => (b.submittedAt || "").localeCompare(a.submittedAt || ""))
      .slice(0, 5);
    const missingScorecardsScoped = eligibleScopedEmployees.filter(
      (emp) => !submittedThisMonth.some((sc) => sc.employeeName === emp.name)
    );

    // Prioritized, deep-linked action items
    const actions: { key: string; label: string; detail: string; action: Screen; count?: number }[] = [];
    if (roleAtLeast(effectiveProfile, "admin") && !appData.rippling[workMonth]?.length)
      actions.push({ key: "rippling", label: "Upload Rippling data", detail: `${workMonthLabel} payroll hasn’t been uploaded yet`, action: "rippling" });
    if (missingActuals.length)
      actions.push({ key: "actuals", label: "Enter shared actuals", detail: `${missingActuals.length} company/department goal${missingActuals.length > 1 ? "s" : ""} awaiting actuals`, action: "setup", count: missingActuals.length });
    if (missingCurrentTargets.length)
      actions.push({ key: "targets", label: "Set this month’s goals", detail: `${missingCurrentTargets.length} goal${missingCurrentTargets.length > 1 ? "s" : ""} still need a goal value`, action: "todos", count: missingCurrentTargets.length });
    if (isManagerRole && expected > 0 && missingScorecardsScoped.length)
      actions.push({ key: "scorecards", label: "Submit team scorecards", detail: `${missingScorecardsScoped.length} of ${expected} not submitted for ${workMonthLabel}`, action: "scorecard", count: missingScorecardsScoped.length });

    // Review actions — scorecards waiting for this user's approval
    const pendingReviews = appData.scorecards.filter((sc) => sc.reviewStatus === "pending_review" && sc.reviewerId === effectiveProfile?.id);
    if (pendingReviews.length)
      actions.push({ key: "pending_reviews", label: "Review submitted scorecards", detail: `${pendingReviews.length} scorecard${pendingReviews.length > 1 ? "s" : ""} waiting for your approval`, action: "scorecard", count: pendingReviews.length });

    // Returned scorecards — scorecards this manager submitted that were returned
    const returnedScorecards = appData.scorecards.filter((sc) => sc.reviewStatus === "returned" && sc.submittedBy === currentUserEmail);
    if (returnedScorecards.length)
      actions.push({ key: "returned", label: "Revise returned scorecards", detail: `${returnedScorecards.length} scorecard${returnedScorecards.length > 1 ? "s" : ""} returned for revision`, action: "scorecard", count: returnedScorecards.length });

    // Personal view (user)
    const myLatest = myOwnScorecards.length ? myOwnScorecards[myOwnScorecards.length - 1] : null;
    const myPrev = myOwnScorecards.length > 1 ? myOwnScorecards[myOwnScorecards.length - 2] : null;
    const myRecent = [...myOwnScorecards].reverse().slice(0, 5);

    return {
      workMonthLabel, isManagerRole,
      expected, submittedCount, totalBonus, avgAchievement, flags, recent,
      actions,
      myLatest, myPrev, myRecent,
    };
  }, [appData.scorecards, appData.rippling, appData.actuals, workMonth, effectiveProfile, allRipplingEmployees, missingActuals, missingCurrentTargets, myOwnScorecards, employeePeriodTypes]);

  async function saveGoal(goal: Goal): Promise<Goal | null> {
    let savedGoal = goal;
    if (!isFixture && sb) {
      const result = isSupabaseUuid(goal.id)
        ? await sb.from("goals_bank").upsert(goalToRow(goal), { onConflict: "id" }).select().single()
        : await sb.from("goals_bank").insert(goalToRow(goal, { includeId: false, createdBy: currentUserEmail || undefined })).select().single();
      if (result.error || !result.data) {
        showSupabaseError(result.error, "Goal could not be saved.");
        return null;
      }
      savedGoal = goalFromRow(result.data);
    }

    const nextGoals = appData.goals.some((item) => item.id === goal.id)
      ? appData.goals.map((item) => item.id === goal.id ? savedGoal : item)
      : [...appData.goals, savedGoal];
    setAppData((current) => ({ ...current, goals: nextGoals }));
    persistGoals(nextGoals);
    setEditingGoal(null);
    showToast("Goal saved");
    return savedGoal;
  }

  async function deleteGoal(id: string, month: string) {
    const goal = appData.goals.find((g) => g.id === id);
    if (!goal) return;
    // Soft-delete: hide from this month forward while preserving past-month history
    const deleted = { ...goal, endMonth: month };
    if (!isFixture && sb) {
      const result = await sb.from("goals_bank").update({ end_month: month, updated_at: new Date().toISOString() }).eq("id", id);
      if (result.error) {
        showSupabaseError(result.error, "Goal could not be deleted.");
        return;
      }
    }
    const nextGoals = appData.goals.map((g) => g.id === id ? deleted : g);
    setAppData((current) => ({ ...current, goals: nextGoals }));
    persistGoals(nextGoals);
    showToast(`Goal removed from ${formatMonthLabel(month)} forward`);
  }

  async function createGoalAssignment(goalId: string, employeeName: string, month: string) {
    const goal = appData.goals.find((g) => g.id === goalId);
    if (!goal) return;
    // Check if an active assignment already exists for this employee+goal in this month
    const existing = appData.goalAssignments.find(
      (a) => a.goalId === goalId && a.employeeName === employeeName && goalActiveForMonth({ startMonth: a.startMonth, endMonth: a.endMonth } as Goal, month)
    );
    if (existing) {
      showToast(`${employeeName} already has this goal on their scorecard`);
      return;
    }
    const newAssignment: GoalAssignment = {
      id: `assign-${Date.now()}`,
      goalId,
      employeeName,
      startMonth: month,
      createdBy: currentUserEmail,
      createdAt: new Date().toISOString(),
    };
    if (!isFixture && sb) {
      const { data: { session } } = await sb.auth.getSession();
      const token = session?.access_token;
      if (!token) { showToast("Session expired — please sign in again.", "error"); return; }
      const res = await fetch("/api/goal-assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ goalId, employeeName, startMonth: month, createdBy: currentUserEmail, createdAt: newAssignment.createdAt }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast("Failed to save assignment: " + (err.error ?? res.statusText), "error");
        return;
      }
      const resData = await res.json();
      newAssignment.id = String(resData.id);
    }
    setAppData((current) => ({ ...current, goalAssignments: [...current.goalAssignments, newAssignment] }));
    showToast(`"${goal.name}" added to ${employeeName}'s scorecard from ${formatMonthLabel(month)} forward`);
  }

  async function saveEmployeeScorecardSettings(
    employeeName: string,
    periodType: "monthly" | "quarterly",
    patch: { excludedGoalIds: string[]; addedGoalIds: string[]; weightOverrides: Record<string, number> }
  ) {
    const existing = appData.employeeScorecardSettings.find(
      (s) => s.employeeName === employeeName && s.periodType === periodType
    );
    const now = new Date().toISOString();
    const updated: EmployeeScorecardSettings = {
      id: existing?.id ?? `esc-${Date.now()}`,
      employeeName,
      periodType,
      ...patch,
      updatedAt: now,
      updatedBy: currentUserEmail,
    };

    if (!isFixture && sb) {
      const { data: { session } } = await sb.auth.getSession();
      const token = session?.access_token;
      if (!token) { showToast("Session expired — please sign in again.", "error"); return; }
      const res = await fetch("/api/scorecard-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ employeeName, periodType, ...patch, updatedAt: now, updatedBy: currentUserEmail }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast("Could not save scorecard settings: " + (err.error ?? res.statusText), "error");
        return;
      }
      const resData = await res.json();
      updated.id = String(resData.id);
    }

    setAppData((current) => ({
      ...current,
      employeeScorecardSettings: existing
        ? current.employeeScorecardSettings.map((s) =>
            s.employeeName === employeeName && s.periodType === periodType ? updated : s
          )
        : [...current.employeeScorecardSettings, updated],
    }));
  }

  async function toggleGoal(goal: Goal, month: string) {
    if (goalActiveForMonth(goal, month)) {
      // Deactivate from this month forward
      await saveGoal({ ...goal, endMonth: month });
    } else {
      // Reactivate — clear endMonth
      await saveGoal({ ...goal, endMonth: undefined });
    }
  }

  async function toggleGoalForMonth(goal: Goal) {
    const period = formatMonthLabel(bankMonth);
    const key = "__monthly_inactive__" + actualKey(goal);
    const currentPeriodActuals = appData.actuals[period] || {};
    const isCurrentlyInactive = !!currentPeriodActuals[key];
    const nextVal = isCurrentlyInactive ? null : 1;
    const nextPeriodActuals = { ...currentPeriodActuals, [key]: nextVal };
    if (!isFixture && sb) {
      const result = await sb.from("actuals").upsert({
        period,
        goal_tier: "__meta__",
        location: null,
        department: null,
        goal_name: key,
        actual_value: nextVal
      }, { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) {
        showSupabaseError(result.error, "Monthly goal status could not be saved.");
        return;
      }
    }
    setAppData((prev) => ({ ...prev, actuals: { ...prev.actuals, [period]: nextPeriodActuals } }));
    persistActuals(period, nextPeriodActuals);
    showToast(isCurrentlyInactive ? "Goal activated for this month" : "Goal deactivated for this month");
  }

  async function saveProrateDay(employeeName: string, isoMonth: string, day: number | null, periodType: "monthly" | "quarterly" = "monthly") {
    // Monthly cards store the last day as day-of-month under the month; quarterly cards store it
    // as day-of-quarter under the quarter (a separate key, since card actuals merge both buckets).
    const period = periodType === "quarterly" ? quarterKeyForMonth(isoMonth) : formatMonthLabel(isoMonth);
    const key = `${periodType === "quarterly" ? "__prorate_qday__" : "__prorate_day__"}|${employeeName}`;
    const nextActuals = { ...(appData.actuals[period] || {}), [key]: day };
    if (!isFixture && sb) {
      const result = await sb.from("actuals").upsert({
        period,
        goal_tier: "__meta__",
        location: null,
        department: null,
        goal_name: key,
        actual_value: day,
      }, { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) { showSupabaseError(result.error, "Proration date could not be saved."); return; }
    }
    setAppData((prev) => ({ ...prev, actuals: { ...prev.actuals, [period]: nextActuals } }));
    persistActuals(period, nextActuals);
  }

  async function saveActual(goal: Goal, value: string, periodOverride?: string) {
    const period = periodOverride ?? formatMonthLabel(bankMonth);
    const key = actualKey(goal);
    const nextActuals = { ...(appData.actuals[period] || {}), [key]: value === "" ? null : Number(value) };
    if (!isFixture && sb) {
      const [goalTier, location, department, goalName] = key.split("|");
      const result = await sb.from("actuals").upsert({
        period,
        goal_tier: goalTier,
        location: location || null,
        department: department || null,
        goal_name: goalName,
        actual_value: value === "" ? null : Number(value)
      }, { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) {
        showSupabaseError(result.error, "Actual could not be saved.");
        return;
      }
    }
    setAppData((current) => ({ ...current, actuals: { ...current.actuals, [period]: nextActuals } }));
    persistActuals(period, nextActuals);
    showToast("Actual saved");
  }

  // Manually re-triggers the monthly pf-dashboard KPI sync (same route the
  // Vercel cron hits automatically on the 3rd) — for pulling in corrections
  // made in Ops Dashboard after the automatic run, or backfilling a past
  // month. Fill-only-if-empty still applies: this can only add values into
  // currently-blank cells, never overwrite one that's already set.
  async function syncPfDashboardKpis(month: string): Promise<{ synced: number; reviewRecommended: PfSyncReviewItem[]; submittedMismatches: PfSubmittedMismatch[]; period: string } | null> {
    if (!sb) { showToast("Supabase is not connected.", "error"); return null; }
    const sessionResult = await sb.auth.getSession();
    const token = sessionResult.data.session?.access_token;
    if (sessionResult.error || !token) { showToast("Sign in again to sync.", "error"); return null; }

    let response: Response;
    try {
      response = await fetch(`/api/cron/sync-pf-kpis?month=${encodeURIComponent(month)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      showToast("Sync request failed.", "error");
      return null;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(typeof body.error === "string" ? body.error : "Sync failed.", "error");
      return null;
    }

    const period = body.period as string;
    const synced: PfSyncWrite[] = body.synced ?? [];
    if (synced.length > 0) {
      // Goal/Min (meta) writes target the current/next calendar month, not necessarily
      // `period` (whatever historical month Actuals were backfilled for) — group by each
      // write's own period instead of assuming they all share one.
      const byPeriod = new Map<string, PfSyncWrite[]>();
      for (const w of synced) {
        if (!byPeriod.has(w.period)) byPeriod.set(w.period, []);
        byPeriod.get(w.period)!.push(w);
      }
      const updatedPeriods: [string, ActualsByKey][] = [];
      for (const [writePeriod, writesForPeriod] of byPeriod) {
        const nextActuals = { ...(appData.actuals[writePeriod] || {}) };
        for (const w of writesForPeriod) {
          const key = w.goalTier === "__meta__" ? w.goalName : [w.goalTier, w.location, w.department, w.goalName].join("|");
          nextActuals[key] = w.value;
        }
        updatedPeriods.push([writePeriod, nextActuals]);
      }
      setAppData((current) => ({
        ...current,
        actuals: { ...current.actuals, ...Object.fromEntries(updatedPeriods) },
      }));
      for (const [writePeriod, nextActuals] of updatedPeriods) persistActuals(writePeriod, nextActuals);
    }

    const reviewRecommended: PfSyncReviewItem[] = body.reviewRecommended ?? [];
    const submittedMismatches: PfSubmittedMismatch[] = body.submittedMismatches ?? [];
    const syncedGoalValues = synced.filter((w) => w.goalTier !== "__dept_split__").length;
    const parts = [`Synced ${syncedGoalValues} value${syncedGoalValues === 1 ? "" : "s"} from Ops Dashboard.`];
    if (reviewRecommended.length > 0) {
      parts.push(`${reviewRecommended.length} already-filled value${reviewRecommended.length === 1 ? "" : "s"} may need review.`);
    }
    if (submittedMismatches.length > 0) {
      parts.push(`${submittedMismatches.length} submitted scorecard value${submittedMismatches.length === 1 ? "" : "s"} no longer match${submittedMismatches.length === 1 ? "es" : ""}.`);
    }
    if (typeof body.actualsDeferredUntil === "string") {
      const readyOn = new Date(body.actualsDeferredUntil).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      parts.push(`${period} actuals aren't synced yet — its last week isn't finished. They'll sync automatically from ${readyOn}.`);
    }
    showToast(parts.join(" "));

    return { synced: synced.length, reviewRecommended, submittedMismatches, period };
  }

  // Overwrites one cell with the value Ops Dashboard currently computes — used from the
  // "review recommended" list to accept a specific correction instead of leaving a stale
  // manual/prior-sync value in place. Unlike the sync itself, this always writes (no
  // fill-only-if-empty guard), since the whole point here is replacing an existing value.
  async function applyPfSyncValue(item: PfSyncReviewItem, period: string): Promise<boolean> {
    const key = item.goalTier === "__meta__" ? item.goalName : [item.goalTier, item.location, item.department, item.goalName].join("|");
    const nextActuals = { ...(appData.actuals[period] || {}), [key]: item.computedValue };
    if (!isFixture && sb) {
      const result = await sb.from("actuals").upsert({
        period,
        goal_tier: item.goalTier,
        location: item.location || null,
        department: item.department || null,
        goal_name: item.goalName,
        actual_value: item.computedValue,
      }, { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) {
        showSupabaseError(result.error, "Actual could not be updated.");
        return false;
      }
    }
    setAppData((current) => ({ ...current, actuals: { ...current.actuals, [period]: nextActuals } }));
    persistActuals(period, nextActuals);
    return true;
  }

  async function saveMonthTarget(goal: Goal, period: string, type: "target" | "min", value: string) {
    const key = metaKey(type, goal);
    const nextActuals = { ...(appData.actuals[period] || {}), [key]: value === "" ? null : Number(value) };
    if (!isFixture && sb) {
      const result = await sb.from("actuals").upsert({
        period,
        goal_tier: "__meta__",
        location: null,
        department: null,
        goal_name: key,
        actual_value: value === "" ? null : Number(value)
      }, { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) {
        showSupabaseError(result.error, "Goal could not be saved.");
        return;
      }
    }
    setAppData((current) => ({ ...current, actuals: { ...current.actuals, [period]: nextActuals } }));
    persistActuals(period, nextActuals);
  }

  async function saveMonthTargetPair(goal: Goal, period: string, target: string, min: string) {
    const targetKey = metaKey("target", goal);
    const minKey = metaKey("min", goal);
    const nextActuals = {
      ...(appData.actuals[period] || {}),
      [targetKey]: target === "" ? null : Number(target),
      [minKey]: min === "" ? null : Number(min)
    };
    if (!isFixture && sb) {
      const result = await sb.from("actuals").upsert([
        { period, goal_tier: "__meta__", location: null, department: null, goal_name: targetKey, actual_value: target === "" ? null : Number(target) },
        { period, goal_tier: "__meta__", location: null, department: null, goal_name: minKey, actual_value: min === "" ? null : Number(min) }
      ], { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) {
        showSupabaseError(result.error, "Goal and minimum could not be saved.");
        return;
      }
    }
    setAppData((current) => ({ ...current, actuals: { ...current.actuals, [period]: nextActuals } }));
    persistActuals(period, nextActuals);
  }

  async function deactivateEmployee(employeeName: string, isoMonth: string, mode: "month" | "from" | "reactivate") {
    return deactivateEmployees([{ employeeName, mode }], isoMonth);
  }

  // One write for several people, so a batch (e.g. from a Rippling upload) can't overwrite itself.
  async function deactivateEmployees(entries: { employeeName: string; mode: "month" | "from" | "reactivate" }[], isoMonth: string): Promise<boolean> {
    const current = appData.actuals[DEACT_PERIOD] || {};
    const rows: { period: string; goal_tier: string; location: null; department: null; goal_name: string; actual_value: number | null }[] = [];

    for (const { employeeName, mode } of entries) {
      if (mode === "month") {
        rows.push({ period: DEACT_PERIOD, goal_tier: "__meta__", location: null, department: null, goal_name: deactMonthKey(employeeName, isoMonth), actual_value: 1 });
        if (current[deactFromKey(employeeName)] != null)
          rows.push({ period: DEACT_PERIOD, goal_tier: "__meta__", location: null, department: null, goal_name: deactFromKey(employeeName), actual_value: null });
      } else if (mode === "from") {
        rows.push({ period: DEACT_PERIOD, goal_tier: "__meta__", location: null, department: null, goal_name: deactFromKey(employeeName), actual_value: isoMonthToNum(isoMonth) });
        for (const key of Object.keys(current)) {
          if (key.startsWith("__inactive_month__") && key.endsWith(`|${employeeName}`))
            rows.push({ period: DEACT_PERIOD, goal_tier: "__meta__", location: null, department: null, goal_name: key, actual_value: null });
        }
      } else {
        for (const key of Object.keys(current)) {
          if (key === deactFromKey(employeeName) || (key.startsWith("__inactive_month__") && key.endsWith(`|${employeeName}`)))
            rows.push({ period: DEACT_PERIOD, goal_tier: "__meta__", location: null, department: null, goal_name: key, actual_value: null });
        }
      }
    }
    if (rows.length === 0) return true;

    if (!isFixture && sb) {
      const result = await sb.from("actuals").upsert(rows, { onConflict: "period,goal_tier,location,department,goal_name" });
      if (result.error) { showSupabaseError(result.error, "Could not save scorecard deactivation."); return false; }
    }

    setAppData((c) => {
      const next = { ...(c.actuals[DEACT_PERIOD] || {}) };
      for (const row of rows) {
        if (row.actual_value == null) delete next[row.goal_name]; else next[row.goal_name] = row.actual_value;
      }
      return { ...c, actuals: { ...c.actuals, [DEACT_PERIOD]: next } };
    });
    return true;
  }

  // Salaried employees in the previous month's upload but not this one are asked about before
  // saving; see lib/ripplingCarryForward.ts.
  async function saveRipplingForMonth(month: string, uploadedEmployees: Employee[]) {
    const deactivations = appData.actuals[DEACT_PERIOD] || {};
    const missing = findMissingSalaried(appData.rippling, month, uploadedEmployees, (name) => {
      const fromNum = deactivations[deactFromKey(name)];
      return fromNum != null && Number(fromNum) <= isoMonthToNum(month);
    });
    if (missing.length > 0) {
      setPendingMissingSalaried({ month, employees: uploadedEmployees, missing });
      return;
    }
    await writeRipplingForMonth(month, uploadedEmployees);
  }

  async function finishMissingSalaried(decisions: Record<string, MissingSalariedDecision>) {
    const pending = pendingMissingSalaried;
    if (!pending) return;
    const deactivate = pending.missing
      .map((m) => ({ employeeName: m.employee.name, mode: decisions[m.employee.name] ?? "keep" }))
      .filter((d): d is { employeeName: string; mode: "month" | "from" } => d.mode !== "keep");
    if (deactivate.length > 0 && !(await deactivateEmployees(deactivate, pending.month))) return;
    setPendingMissingSalaried(null);
    const kept = pending.missing.length - deactivate.length;
    await writeRipplingForMonth(pending.month, withCarriedForward(pending.employees, pending.missing, decisions), [
      kept > 0 ? `carried forward ${kept} salaried employee${kept === 1 ? "" : "s"} from the previous month` : "",
      deactivate.length > 0 ? `deactivated ${deactivate.length} scorecard${deactivate.length === 1 ? "" : "s"}` : ""
    ]);
  }

  async function writeRipplingForMonth(month: string, uploadedEmployees: Employee[], extraNotes: string[] = []) {
    const employees = flagRipplingManagers(uploadedEmployees);
    if (!isFixture && sb) {
      const deleteResult = await sb.from("rippling_employees").delete().eq("period", month);
      if (deleteResult.error) {
        showSupabaseError(deleteResult.error, "Existing Rippling data could not be cleared.");
        return;
      }
      const insertResult = await sb.from("rippling_employees").insert(employees.map((employee) => employeeToRow(month, employee)));
      if (insertResult.error) {
        showSupabaseError(insertResult.error, "Rippling data could not be saved.");
        return;
      }
    }
    setAppData((current) => ({ ...current, rippling: { ...current.rippling, [month]: applyEmployeeOverrides(month, employees, current.employeeOverrides) } }));
    persistRippling(month, employees);
    const refreshed = await refreshSubmittedEarnings(month, { ...appData.rippling, [month]: employees });
    const held = lockMonthStartProfiles({ ...appData.rippling, [month]: applyEmployeeOverrides(month, employees, appData.employeeOverrides) })[month]
      .filter((e) => e.monthStartHeld).length;
    const notes = [
      ...extraNotes,
      refreshed > 0 ? `updated earnings on ${refreshed} submitted scorecard${refreshed === 1 ? "" : "s"}` : "",
      held > 0 ? `${held} mid-month title/department change${held === 1 ? "" : "s"} will apply from ${formatMonthLabel(nextIsoMonth(month))}` : ""
    ].filter(Boolean);
    showToast(notes.length > 0 ? `Rippling data saved — ${notes.join("; ")}` : "Rippling data saved");
  }

  // Submitted scorecards freeze their earnings at submit time, so a payroll upload that lands
  // afterwards (or corrects an earlier one) would never reach them. Re-price every non-approved
  // scorecard whose month/quarter covers the uploaded month. Returns how many changed.
  async function refreshSubmittedEarnings(month: string, ripplingByMonth: Record<string, Employee[]>) {
    const monthLabel = formatMonthLabel(month);
    const updates: Scorecard[] = [];
    for (const scorecard of appData.scorecards) {
      if (!scorecardPayrollMonths(scorecard.scorecardMonth).includes(month)) continue;
      const prorateDay = scorecard.periodType === "monthly"
        ? appData.actuals[monthLabel]?.[`__prorate_day__|${scorecard.employeeName}`]
        : null;
      const [y, m] = month.split("-").map(Number);
      const prorationFactor = prorateDay != null ? Math.round(prorateDay) / new Date(y, m, 0).getDate() : undefined;
      const next = refreshScorecardEarnings({ scorecard, ripplingByMonth, prorationFactor });
      if (next) updates.push(next);
    }
    if (updates.length === 0) return 0;

    const saved: Scorecard[] = [];
    for (const scorecard of updates) {
      if (!isFixture && sb) {
        const result = await sb.from("scorecards").update({
          pay_type: scorecard.payType,
          hourly_rate: scorecard.hourlyRate || null,
          annual_pay: scorecard.annualPay || null,
          hours_worked: scorecard.hours || null,
          base_earnings: scorecard.baseEarnings,
          bonus_amount: scorecard.bonusAmount,
          goals: scorecard.goals
        }).eq("id", scorecard.id);
        if (result.error) {
          showSupabaseError(result.error, `Earnings could not be updated on ${scorecard.employeeName}'s ${scorecard.scorecardMonth} scorecard.`);
          continue;
        }
      }
      saved.push(scorecard);
      persistScorecard(scorecard);
    }
    const byId = new Map(saved.map((scorecard) => [scorecard.id, scorecard]));
    setAppData((current) => ({ ...current, scorecards: current.scorecards.map((sc) => byId.get(sc.id) ?? sc) }));
    return saved.length;
  }

  async function clearRipplingForMonth(month: string) {
    if (!isFixture && sb) {
      const result = await sb.from("rippling_employees").delete().eq("period", month);
      if (result.error) {
        showSupabaseError(result.error, "Rippling data could not be removed.");
        return;
      }
    }
    setAppData((current) => {
      const next = { ...current.rippling };
      delete next[month];
      return { ...current, rippling: next };
    });
    removePersistedRippling(month);
    showToast("Rippling data cleared for " + formatMonthLabel(month));
  }

  // Manual department/manager correction for one employee, from isoMonth onward. Survives
  // uploads: rows stay as Rippling sent them and the override is re-applied on top.
  async function saveManualEmployee(isoMonth: string, employee: Employee): Promise<boolean> {
    if (!isFixture && sb) {
      const result = await sb.from("manual_employees").upsert(manualEmployeeToRow(isoMonth, employee, currentUserEmail), { onConflict: "period,full_name" });
      if (result.error) { showSupabaseError(result.error, "Details could not be saved."); return false; }
    }
    const saved: Employee = { ...employee, id: `manual:${employee.name}`, manual: true, manualFrom: isoMonth };
    setAppData((current) => {
      const manualEmployees = { ...(current.manualEmployees || {}) };
      manualEmployees[isoMonth] = [...(manualEmployees[isoMonth] || []).filter((e) => e.name !== employee.name), saved];
      return { ...current, manualEmployees };
    });
    return true;
  }

  async function saveEmployeeOverride(employeeName: string, isoMonth: string, patch: { department?: string; managerId?: string }) {
    const existing = (appData.employeeOverrides || []).find((o) => o.employeeName === employeeName);
    const manager = patch.managerId ? adminUsers.find((u) => u.id === patch.managerId) : undefined;
    if (!patch.department && !patch.managerId) return clearEmployeeOverride(employeeName);
    const override: EmployeeOverride = {
      employeeName,
      department: patch.department,
      managerId: patch.managerId,
      managerName: manager ? manager.linkedEmployeeName || manager.email : undefined,
      effectiveFrom: existing && existing.effectiveFrom < isoMonth ? existing.effectiveFrom : isoMonth,
      updatedBy: currentUserEmail,
      updatedAt: new Date().toISOString()
    };
    if (!isFixture && sb) {
      const result = await sb.from("employee_overrides").upsert(employeeOverrideToRow(override), { onConflict: "employee_name" });
      if (result.error) { showSupabaseError(result.error, "Manual change could not be saved."); return; }
    }
    setAppData((current) => {
      const employeeOverrides = [...(current.employeeOverrides || []).filter((o) => o.employeeName !== employeeName), override];
      return { ...current, employeeOverrides, rippling: applyEmployeeOverridesToAll(current.rippling, employeeOverrides) };
    });
    showToast(`Saved — applies to ${employeeName} from ${formatMonthLabel(override.effectiveFrom)} on, including future uploads`);
  }

  async function clearEmployeeOverride(employeeName: string) {
    if (!isFixture && sb) {
      const result = await sb.from("employee_overrides").delete().eq("employee_name", employeeName);
      if (result.error) { showSupabaseError(result.error, "Manual change could not be removed."); return; }
    }
    setAppData((current) => {
      const employeeOverrides = (current.employeeOverrides || []).filter((o) => o.employeeName !== employeeName);
      return { ...current, employeeOverrides, rippling: applyEmployeeOverridesToAll(current.rippling, employeeOverrides) };
    });
    showToast(`${employeeName} reset to Rippling's department and manager`);
  }

  // Renames a team member everywhere their name is stored. dryRun only reports what would
  // change. In Supabase mode the database does the rename in one transaction; the same rules
  // are then applied to the loaded data so the screen updates without a reload.
  async function renameEmployee(oldName: string, newName: string, dryRun: boolean): Promise<{ summary: RenameSummary; applied: boolean } | null> {
    const names = validateRenameNames(oldName, newName);
    if (!names.ok) { showToast(names.error, "error"); return null; }
    const local = renameEmployeeInAppData(appData, names.oldName, names.newName);
    let summary = local.summary;
    let applied = !dryRun && summary.blocking.length === 0;

    if (!isFixture) {
      if (!sb) { showToast("Supabase is not connected.", "error"); return null; }
      const sessionResult = await sb.auth.getSession();
      const token = sessionResult.data.session?.access_token;
      if (sessionResult.error || !token) { showToast("Sign in again to rename team members.", "error"); return null; }
      let response: Response;
      try {
        response = await fetch("/api/admin/rename-employee", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ oldName: names.oldName, newName: names.newName, dryRun })
        });
      } catch {
        showToast("Rename request failed.", "error");
        return null;
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 409) {
        showToast(typeof body.error === "string" ? body.error : "Rename request failed.", "error");
        return null;
      }
      summary = renameSummaryFromResult(body.summary);
      applied = !!body.applied;
    }

    if (applied) {
      setAppData(local.data);
      if (profile?.linkedEmployeeName === names.oldName) {
        setProfile({ ...profile, linkedEmployeeName: names.newName, linkedNameAliases: [...(profile.linkedNameAliases || []).filter((a) => a !== names.oldName && a !== names.newName), names.oldName] });
      }
      if (isFixture) {
        persistGoals(local.data.goals);
        for (const [period, byKey] of Object.entries(local.data.actuals)) if (byKey !== appData.actuals[period]) persistActuals(period, byKey);
        for (const [month, rows] of Object.entries(local.data.rippling)) persistRippling(month, rows);
        for (const sc of local.data.scorecards) if (sc.employeeName === names.newName) persistScorecard(sc);
      } else {
        loadAdminUsers();
      }
      showToast(`Renamed ${names.oldName} to ${names.newName}`);
    }
    return { summary, applied };
  }

  async function submitScorecardDirect(scorecard: Scorecard) {
    const missingActuals = scorecardGoalsMissingActuals(scorecard);
    if (missingActuals.length > 0) {
      showToast(`Scorecard not submitted — missing actual${missingActuals.length === 1 ? "" : "s"} for ${missingActuals.join(", ")}`);
      return;
    }
    // Look up the submitting manager's supervisor to determine review routing
    const submittingProfile = profile; // the currently logged-in manager
    const supervisorId = submittingProfile?.supervisorId;
    const withReview: Scorecard = supervisorId
      ? { ...scorecard, reviewStatus: "pending_review", reviewerId: supervisorId }
      : scorecard;

    let savedScorecard = withReview;
    if (!isFixture && sb) {
      const result = await sb
        .from("scorecards")
        .upsert(scorecardToRow(withReview), { onConflict: "employee_name,scorecard_month" })
        .select()
        .single();
      if (result.error || !result.data) {
        showSupabaseError(result.error, "Scorecard could not be submitted.");
        return;
      }
      savedScorecard = scorecardFromRow(result.data);
    }
    setAppData((current) => ({
      ...current,
      scorecards: [
        ...current.scorecards.filter((item) => !(item.employeeName === savedScorecard.employeeName && item.scorecardMonth === savedScorecard.scorecardMonth)),
        savedScorecard
      ]
    }));
    persistScorecard(savedScorecard);
    showToast(supervisorId ? "Scorecard submitted — sent to supervisor for review" : "Scorecard submitted");
  }

  async function approveScorecard(scorecardId: string) {
    const now = new Date().toISOString();
    if (!isFixture && sb) {
      const result = await sb.from("scorecards")
        .update({ review_status: "approved", reviewed_at: now, reviewed_by: currentUserEmail })
        .eq("id", scorecardId);
      if (result.error) { showSupabaseError(result.error, "Could not approve scorecard."); return; }
    }
    setAppData((current) => ({
      ...current,
      scorecards: current.scorecards.map((sc) =>
        sc.id === scorecardId ? { ...sc, reviewStatus: "approved", reviewedAt: now, reviewedBy: currentUserEmail } : sc
      )
    }));
    showToast("Scorecard approved");
  }

  async function returnScorecard(scorecardId: string, note: string) {
    const now = new Date().toISOString();
    if (!isFixture && sb) {
      const result = await sb.from("scorecards")
        .update({ review_status: "returned", reviewed_at: now, reviewed_by: currentUserEmail, review_note: note || null })
        .eq("id", scorecardId);
      if (result.error) { showSupabaseError(result.error, "Could not return scorecard."); return; }
    }
    setAppData((current) => ({
      ...current,
      scorecards: current.scorecards.map((sc) =>
        sc.id === scorecardId ? { ...sc, reviewStatus: "returned", reviewedAt: now, reviewedBy: currentUserEmail, reviewNote: note || undefined } : sc
      )
    }));
    showToast("Scorecard returned for revision");
  }

  function removeGoalFromScorecard(allEmployees: boolean) {
    if (!deleteModal) return;
    setAppData((current) => ({
      ...current,
      scorecards: current.scorecards.map((scorecard) => {
        if (!allEmployees && scorecard.id !== deleteModal.scorecardId) return scorecard;
        return {
          ...scorecard,
          goals: scorecard.goals.filter((goal) => goal.name !== deleteModal.goalName)
        };
      })
    }));
    setDeleteModal(null);
    showToast("Goal removed from scorecard");
  }

  if (!authenticated) {
    return (
      <AuthScreen
        email={authEmail}
        password={authPassword}
        error={authError}
        notice={authNotice}
        resetLoading={resetLoading}
        fixtureMode={isFixture}
        onEmail={setAuthEmail}
        onPassword={setAuthPassword}
        onSignIn={signIn}
        onForgotPassword={forgotPassword}
      />
    );
  }

  // Non-admins see the maintenance screen when maintenance mode is on
  if (maintenanceMode && profile?.role !== "admin") {
    return <MaintenanceScreen />;
  }

  const role = effectiveProfile?.role ?? "user";
  const isAdmin = role === "admin";
  const isManager = role === "manager" || isAdmin;
  // Users page "Build Scorecard": whether a user's linked employee still needs a scorecard for
  // the current work period. Someone not in that period's Rippling upload can still get one —
  // the admin enters their details by hand (needsDetails), saved as a manual employee.
  function buildScorecardFor(user: AdminManagedUser): BuildScorecardTarget | null {
    // Accounts not linked to an employee build under their account name (editable in the form);
    // the account itself stays unlinked. Admins aren't scored.
    const linked = user.linkedEmployeeName;
    if (!linked && user.role === "admin") return null;
    const name = linked || user.fullName?.trim() || "";
    const periodType = (name && employeePeriodTypes[name]) === "quarterly" || (!linked && user.scorecardPeriodType === "quarterly") ? "quarterly" : "monthly";
    const isoMonth = periodType === "quarterly" ? quarterToIsoMonth(quarterKeyForMonth(workMonth)) : workMonth;
    const periodLabel = periodType === "quarterly" ? quarterKeyForMonth(workMonth) : formatMonthLabel(workMonth);
    if (name && appData.scorecards.some((sc) => sc.employeeName === name && sc.scorecardMonth === periodLabel)) return null;
    const base = { name, periodLabel, periodType, isoMonth, nameEditable: !linked } as const;
    // Team Scorecards lists the period's own upload (falling back to the latest one) plus
    // anyone entered manually for the period.
    const upload = scorecardRippling[isoMonth]?.length ? scorecardRippling[isoMonth] : latestRipplingEmployees;
    const employee = name ? upload.find((e) => e.name === name) : undefined;
    if (!employee) {
      // Prefill from their manual details, else their most recent Rippling row or scorecard.
      // Their entry for this period, or the latest earlier one carried forward.
      const manual = manualEmployeesForPeriod(appData.manualEmployees, isoMonth).find((e) => e.name === name);
      const lastRow = latestRipplingEmployees.find((e) => e.name === name);
      const lastScorecard = [...appData.scorecards].filter((sc) => sc.employeeName === name).sort((a, b) => (b.submittedAt || "").localeCompare(a.submittedAt || ""))[0];
      const prefill: Employee = manual ?? (lastRow
        ? { ...lastRow, grossEarnings: undefined, hoursWorked: undefined }
        : { id: `manual:${name}`, name, role: lastScorecard?.role || "", department: lastScorecard?.department || "", location: lastScorecard?.location || "", manager: lastScorecard?.manager, payType: lastScorecard?.payType || "hourly", hourlyRate: lastScorecard?.hourlyRate, annualPay: lastScorecard?.annualPay });
      return { ...base, needsDetails: true, employee: prefill, hasManualDetails: manual?.manualFrom === isoMonth };
    }
    if (isDeactivatedForMonth(appData.actuals, name, isoMonth)) return { ...base, employee, blocked: `deactivated for ${periodLabel}` };
    const goals = goalsForBuild(employee, isoMonth);
    const hasGoals = periodType === "quarterly" || goals.some((g) => g.periodType !== "quarterly") || !!employee.uploaded;
    if (!hasGoals) return { ...base, employee, blocked: "no goals for their role" };
    return { ...base, employee };
  }
  function goalsForBuild(employee: Employee, isoMonth: string): Goal[] {
    const actuals = { ...(appData.actuals[formatMonthLabel(isoMonth)] || {}), ...(appData.actuals[quarterKeyForMonth(isoMonth)] || {}) };
    return employeeGoalsForPeriod(employee, appData.goals.filter((g) => g.active), appData.goalAssignments, actuals, isoMonth);
  }
  function openBuildScorecard(target: BuildScorecardTarget, employee: Employee) {
    setScorecardMonths([target.isoMonth]);
    setScorecardFocus({ employeeKey: employee.id || employee.name, periodType: target.periodType, nonce: Date.now() });
    mountScreen("scorecard");
  }
  async function saveManualAndBuild(target: BuildScorecardTarget, employee: Employee): Promise<boolean> {
    if (!(await saveManualEmployee(target.isoMonth, employee))) return false;
    openBuildScorecard(target, { ...employee, id: `manual:${employee.name}` });
    return true;
  }

  const hasLinkedEmployee = !!effectiveProfile?.linkedEmployeeName;
  const navGroups: NavGroup<Screen>[] = [
    {
      items: [
        { key: "landing", label: "Dashboard", icon: LayoutDashboard, testId: "nav-landing" },
        { key: "todos", label: "To Do", icon: ListChecks, badge: todoBadgeCount, hidden: !isManager, testId: "nav-todos" },
        { key: "personal", label: "My Scorecard", icon: Target, hidden: !hasLinkedEmployee, testId: "nav-personal" },
      ],
    },
    {
      label: "Manage",
      items: [
        { key: "setup", label: "Goals & Actuals", icon: LayoutGrid, hidden: !isManager, testId: "nav-setup" },
        { key: "scorecard", label: "Team Scorecards", icon: UsersIcon, hidden: !isManager, testId: "nav-scorecard" },
      ],
    },
    {
      label: "Review",
      items: [
        { key: "history", label: "Historical Data", icon: History, testId: "nav-history" },
        { key: "whatif", label: "What If Scorecard", icon: Sparkles, testId: "nav-whatif" },
        { key: "pay", label: "Effective Pay", icon: DollarSign, hidden: !isAdmin, testId: "nav-pay" },
        { key: "rippling", label: "Rippling Data", icon: ArrowDownUp, hidden: !isAdmin, testId: "nav-rippling" },
        { key: "users", label: "Users", icon: UserCog, hidden: !isAdmin, testId: "nav-users" },
      ],
    },
    {
      items: [
        { key: "guide", label: "How To Use", icon: Info, testId: "nav-guide" },
        { key: "migrate", label: "Migrate Data", icon: Upload, hidden: !isAdmin, testId: "nav-migrate" },
      ],
    },
  ];
  const userSecondary = role === "admin"
    ? "Admin · full access"
    : role === "manager"
    ? (effectiveProfile?.linkedEmployeeName
        ? `Manager · ${effectiveProfile.linkedEmployeeName}'s team`
        : `Manager · ${(effectiveProfile?.departments || []).join(", ") || "all depts"}`)
    : `Viewer · ${effectiveProfile?.linkedEmployeeName || currentUserEmail}`;
  const viewAsBanner = viewAsProfile ? (
    <div style={{ background: "#703c2e", color: "#fff", padding: "8px 20px", display: "flex", alignItems: "center", gap: "12px", fontSize: "13px", fontWeight: 500 }}>
      <span style={{ fontSize: "15px" }}>👁</span>
      <span>Viewing as <strong>{viewAsProfile.email}</strong> — {viewAsProfile.role === "admin" ? "Admin" : viewAsProfile.role === "manager" ? "Manager" : "Viewer"}{viewAsProfile.linkedEmployeeName ? ` · ${viewAsProfile.linkedEmployeeName}` : ""}</span>
      <button
        onClick={() => { setViewAsProfile(null); setMode("users"); }}
        style={{ marginLeft: "auto", background: "rgba(255,255,255,0.2)", border: "1px solid rgba(255,255,255,0.4)", color: "#fff", borderRadius: "4px", padding: "3px 12px", fontSize: "12px", fontWeight: 600, cursor: "pointer", fontFamily: "var(--sans)" }}
      >
        Exit View
      </button>
    </div>
  ) : null;

  return (
    <RatioTierTargetsContext.Provider value={ratioTierTargets}>
      <AppShell
        brand={{ title: "Pressed Floral", subtitle: "Scorecards" }}
        groups={navGroups}
        activeKey={mode}
        onNavigate={mountScreen}
        user={{ primary: currentUserEmail || "Not signed in", secondary: userSecondary }}
        onSignOut={signOut}
        pageTitle={pageLabel(mode)}
        banner={viewAsBanner}
      >
        <main>
          {mode === "landing" && (
            <DashboardScreen
              data={dashboard}
              profile={effectiveProfile}
              onMode={mountScreen}
              onReviewFlags={() => {
                // Open Historical Data narrowed to this month's 120%+ scorecards, whoever they're for.
                setHistoryFilters({ period: dashboard.workMonthLabel, search: "", location: "", departments: [], goal: "", employees: [], teamStatus: "all", periodType: "all", flaggedOnly: true });
                setHistoryView("table");
                mountScreen("history");
              }}
            />
          )}
          {mode === "personal" && (
            <div className="screen active">
              <div>
                <PersonalScorecardPanel
                  scorecards={myOwnScorecards}
                  employeeName={effectiveProfile?.linkedEmployeeName || ""}
                  myEmployee={myEmployee}
                  titleOverride={effectiveProfile?.titleOverride}
                  periodType={effectiveProfile?.scorecardPeriodType}
                  allGoals={myGoals.filter((g) => g.active)}
                  allActuals={appData.actuals}
                  rippling={scorecardRippling}
                  goalAssignments={appData.goalAssignments}
                  empSettings={appData.employeeScorecardSettings.filter((s) => s.employeeName === (effectiveProfile?.linkedEmployeeName || ""))}
                />
              </div>
            </div>
          )}
          {mode === "setup" && (
            <GoalsScreen
              month={bankMonth}
              months={months}
              filters={bankFilters}
              goals={visibleGoals}
              actuals={appData.actuals[formatMonthLabel(bankMonth)] || {}}
              allActuals={appData.actuals}
              editingGoal={editingGoal}
              teamEmployees={scopedEmployeesForProfile(latestTeamEmployees, effectiveProfile, allRipplingEmployees)}
              allGoals={appData.goals}
              scorecards={appData.scorecards}
              onMonth={setBankMonth}
              onFilters={setBankFilters}
              onActual={saveActual}
              onEdit={setEditingGoal}
              onSave={saveGoal}
              onSaveTargetPair={(goal, target, min, period) => saveMonthTargetPair(goal, period ?? formatMonthLabel(bankMonth), target, min)}
              onDelete={(id) => deleteGoal(id, bankMonth)}
              onToggle={(goal) => toggleGoal(goal, bankMonth)}
              onToggleMonth={toggleGoalForMonth}
              onAssignGoal={(goalId, employeeNames, startMonth) => employeeNames.forEach((name) => createGoalAssignment(goalId, name, startMonth))}
              onSyncPfKpis={syncPfDashboardKpis}
              onApplyPfSyncValue={applyPfSyncValue}
              onReopenScorecard={returnScorecard}
              isAdmin={effectiveProfile?.role === "admin"}
              canSyncPfKpis={roleAtLeast(effectiveProfile, "manager")}
              companyGoalAccess={resolveCompanyGoalAccess(effectiveProfile)}
              allowedDepartments={effectiveProfile?.role === "admin" ? undefined : (effectiveProfile?.departments || [])}
              allowedLocations={effectiveProfile?.role === "admin" ? undefined : (effectiveProfile?.locations || [])}
            />
          )}

          {/* ScorecardsScreen stays mounted after first visit so live-draft card state
              (goalIds, weight overrides, individual actuals) is preserved across tab switches. */}
          {mountedScreens.has("scorecard") && (
            <div style={{ display: mode === "scorecard" ? undefined : "none" }}>
              <ScorecardsScreen
                selectedMonths={scorecardMonths}
                months={months}
                profile={effectiveProfile}
                rippling={scorecardRippling}
                allEmployees={allRipplingEmployees}
                scorecards={scopedScorecardsForProfile(appData.scorecards, effectiveProfile, allRipplingEmployees)}
                allGoals={appData.goals.filter((g) => g.active)}
                allActuals={appData.actuals}
                goalAssignments={appData.goalAssignments}
                employeeScorecardSettings={appData.employeeScorecardSettings}
                onMonths={setScorecardMonths}
                onSubmitScorecard={submitScorecardDirect}
                onDeleteGoal={setDeleteModal}
                onApproveScorecard={approveScorecard}
                onReturnScorecard={returnScorecard}
                onScorecardSettingsChange={saveEmployeeScorecardSettings}
                onSaveGoal={saveGoal}
                onSaveTargetPair={(goal, period, target, min) => saveMonthTargetPair(goal, period, target, min)}
                onSaveProrate={saveProrateDay}
                employeeOverrides={appData.employeeOverrides}
                manualEmployees={appData.manualEmployees}
                managerOptions={adminUsers
                  .filter((u) => u.status !== "deactivated" && (u.role === "manager" || u.role === "admin"))
                  .map((u) => ({ id: u.id, label: u.fullName || u.linkedEmployeeName || u.email }))
                  .sort((a, b) => a.label.localeCompare(b.label))}
                onSaveEmployeeOverride={profile?.role === "admin" ? saveEmployeeOverride : undefined}
                onClearEmployeeOverride={profile?.role === "admin" ? clearEmployeeOverride : undefined}
                isAdmin={effectiveProfile?.role === "admin"}
                companyGoalAccess={resolveCompanyGoalAccess(effectiveProfile)}
                allowedDepartments={effectiveProfile?.role === "admin" ? undefined : (effectiveProfile?.departments || [])}
                allowedLocations={effectiveProfile?.role === "admin" ? undefined : (effectiveProfile?.locations || [])}
                reopenableEmployeeNames={reopenableEmployeeNames}
                currentUserEmail={currentUserEmail}
                currentUserProfileId={effectiveProfile?.id}
                reviewChainIds={reviewChainIds}
                reviewerName={reviewerName ?? undefined}
                employeePeriodTypes={employeePeriodTypes}
                onDeactivateEmployee={roleAtLeast(effectiveProfile, "manager") ? deactivateEmployee : undefined}
                focusEmployeeKey={scorecardFocus?.employeeKey ?? null}
                focusPeriodType={scorecardFocus?.periodType}
                focusNonce={scorecardFocus?.nonce}
              />
            </div>
          )}
          {mode === "history" && (
            <HistoryScreen
              filters={historyFilters}
              view={historyView}
              scorecards={filteredHistory}
              allScorecards={historyScorecards}
              readonly={effectiveProfile?.role === "user"}
              onFilters={setHistoryFilters}
              onView={setHistoryView}
            />
          )}
          {mode === "pay" && isAdmin && <PayReportScreen scorecards={canonicalHistoryScorecards} rippling={appData.rippling} />}
          {mode === "rippling" && (
            <RipplingScreen
              defaultMonth={workMonth}
              users={adminUsers.filter((u) => u.status !== "deactivated")}
              usersLoading={adminUsersLoading}
              employeeOverrides={appData.employeeOverrides}
              saved={appData.rippling}
              onSaveForMonth={saveRipplingForMonth}
              onClearMonth={clearRipplingForMonth}
              otherNames={[...appData.scorecards.map((sc) => sc.employeeName), ...Object.values(appData.manualEmployees || {}).flat().map((e) => e.name)]}
              onRename={renameEmployee}
            />
          )}
          {mode === "guide" && <GuideScreen profile={effectiveProfile} />}
          {mode === "whatif" && (
            <WhatIfScreen
              allGoals={appData.goals.filter((g) => g.active)}
              profile={effectiveProfile}
              latestEmployees={latestRipplingEmployees}
              allEmployees={allRipplingEmployees}
              allActuals={appData.actuals}
              goalAssignments={appData.goalAssignments}
              employeeScorecardSettings={appData.employeeScorecardSettings}
              employeePeriodTypes={employeePeriodTypes}
              scorecards={appData.scorecards}
              month={currentMonthValue()}
              rippling={appData.rippling}
            />
          )}
          {mode === "users" && (
            <UsersScreen
              users={adminUsers}
              loading={adminUsersLoading}
              employees={latestTeamEmployees}
              fixtureMode={isFixture}
              currentUserId={profile?.id || ""}
              maintenanceMode={maintenanceMode}
              maintenanceLoading={maintenanceLoading}
              onToggleMaintenance={toggleMaintenanceMode}
              ratioTierTargets={ratioTierTargets}
              onSaveRatioTierTargets={saveRatioTierTargets}
              onRefresh={loadAdminUsers}
              onInvite={inviteAdminUser}
              onUpdate={updateAdminUser}
              onResendInvite={resendAdminInvite}
              onDeactivate={deactivateAdminUser}
              onReactivate={reactivateAdminUser}
              onDelete={deleteAdminUser}
              buildScorecardFor={buildScorecardFor}
              goalsForBuild={goalsForBuild}
              onBuildScorecard={openBuildScorecard}
              onSaveManualAndBuild={saveManualAndBuild}
              onViewAs={(user) => {
                setViewAsProfile({ id: user.id, email: user.email, role: user.role, departments: user.departments, locations: user.locations, linkedEmployeeName: user.linkedEmployeeName, supervisorId: user.supervisorId, scorecardPeriodType: user.scorecardPeriodType, companyGoalsGrant: user.companyGoalsGrant });
                setMode("landing");
              }}
            />
          )}
          {mode === "todos" && (
            <TodosScreen
              workMonth={workMonth}
              bankMonth={bankMonth}
              profile={effectiveProfile}
              hasRippling={!!appData.rippling[workMonth]?.length}
              missingActuals={missingActuals}
              goals={appData.goals.filter((g) => g.active && (roleAtLeast(effectiveProfile, "admin") || resolveCompanyGoalAccess(effectiveProfile) || g.goalTier !== "company") && scopedForProfile([g], effectiveProfile).length > 0)}
              allActuals={appData.actuals}
              allGoals={appData.goals.filter((g) => g.active)}
              companyGoalAccess={resolveCompanyGoalAccess(effectiveProfile)}
              subordinateProfiles={subordinateProfiles}
              rippling={scorecardRippling}
              scorecards={appData.scorecards}
              allEmployees={allRipplingEmployees}
              goalAssignments={appData.goalAssignments}
              employeeScorecardSettings={appData.employeeScorecardSettings}
              employeePeriodTypes={employeePeriodTypes}
              onGoToScorecards={(employee, month, periodType) => {
                setScorecardMonths([month]);
                setScorecardFocus({ employeeKey: employee.id || employee.name, periodType, nonce: Date.now() });
                mountScreen("scorecard");
              }}
              onSaveTarget={saveMonthTarget}
              // Quarterly goals live under the quarter ("Q4 2026"), not the month — the Goals
              // table and scorecards only read quarterly values from there.
              onSaveCurrentTargetPair={(goal, target, min) => {
                const today = new Date();
                const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
                const period = goal.periodType === "quarterly" ? quarterKeyForMonth(iso) : formatMonthLabel(iso);
                return saveMonthTargetPair(goal, period, target, min);
              }}
              onSaveTargetPair={(goal, target, min) => {
                const today = new Date();
                const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
                const iso = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
                const period = goal.periodType === "quarterly" ? quarterKeyForMonth(iso) : formatMonthLabel(iso);
                return saveMonthTargetPair(goal, period, target, min);
              }}
              onSaveActual={(goal, value) => saveActual(goal, value, goal.periodType === "quarterly" ? quarterKeyForMonth(workMonth) : formatMonthLabel(workMonth))}
              onRipplingUpload={(employees) => saveRipplingForMonth(workMonth, employees)}
            />
          )}
          {mode === "migrate" && <MigrateScreen />}
        </main>
      </AppShell>
      {pendingMissingSalaried && (
        <MissingSalariedModal
          month={pendingMissingSalaried.month}
          missing={pendingMissingSalaried.missing}
          onSave={finishMissingSalaried}
          onCancel={() => setPendingMissingSalaried(null)}
        />
      )}
      <div className={`toast ${toast ? `show ${toast.type || ""}` : ""}`}>{toast?.message}</div>
      {deleteModal && (
        <DeleteScorecardGoalModal
          goalName={deleteModal.goalName}
          onSingle={() => removeGoalFromScorecard(false)}
          onAll={() => removeGoalFromScorecard(true)}
          onCancel={() => setDeleteModal(null)}
        />
      )}
    </RatioTierTargetsContext.Provider>
  );
}

function pageLabel(mode: Screen) {
  return {
    landing: "Dashboard",
    setup: "Goals & Actuals",
    scorecard: "Team Scorecards",
    history: "Historical Data",
    pay: "Effective Pay",
    rippling: "Rippling Data",
    guide: "How To Use",
    todos: "To Do",
    migrate: "Migrate Data",
    whatif: "What If Scorecard",
    personal: "My Scorecard",
    users: "Users"
  }[mode];
}

function AuthScreen(props: {
  email: string;
  password: string;
  error: string;
  notice: string;
  resetLoading: boolean;
  fixtureMode: boolean;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onSignIn: () => void;
  onForgotPassword: () => void;
}) {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm shadow-xl">
        <CardHeader className="items-center gap-1 text-center">
          <div className="text-[20px] font-semibold tracking-tight text-primary">Pressed Floral</div>
          <div className="text-[12px] text-muted-foreground" style={{ fontFamily: "var(--mono)" }}>Scorecards</div>
        </CardHeader>
        <CardContent className="space-y-4">
          {props.fixtureMode && (
            <div className="rounded-md border border-border bg-muted/50 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
              Fixture mode signs in automatically. Reload if you were signed out.
            </div>
          )}
          {props.error && (
            <div className="rounded-md border border-[#9B2C2C]/20 bg-[#9B2C2C]/10 px-3 py-2 text-[12.5px] text-[#9B2C2C]">
              {props.error}
            </div>
          )}
          {props.notice && (
            <div className="rounded-md border border-[var(--sage-dark)]/20 bg-[var(--sage-dark)]/10 px-3 py-2 text-[12.5px] text-[var(--sage-dark)]">
              {props.notice}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="auth-email">Email</Label>
            <Input
              id="auth-email"
              type="email"
              value={props.email}
              onChange={(event) => props.onEmail(event.target.value)}
              placeholder="you@pressedfloral.com"
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="auth-password">Password</Label>
              <button
                type="button"
                className="text-[12px] font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                onClick={props.onForgotPassword}
                disabled={props.resetLoading}
              >
                {props.resetLoading ? "Sending…" : "Forgot password?"}
              </button>
            </div>
            <Input
              id="auth-password"
              type="password"
              value={props.password}
              onChange={(event) => props.onPassword(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && props.onSignIn()}
              placeholder="••••••••"
            />
          </div>
          <Button className="w-full" onClick={props.onSignIn}>Sign in</Button>
        </CardContent>
      </Card>
    </div>
  );
}

function PersonalScorecardPanel({
  scorecards, employeeName, myEmployee: latestEmployee, titleOverride, periodType, allGoals, allActuals, rippling, goalAssignments, empSettings
}: {
  scorecards: Scorecard[];
  employeeName: string;
  myEmployee: Employee | null;
  titleOverride?: string;
  periodType?: "monthly" | "quarterly";
  allGoals: Goal[];
  allActuals: Record<string, ActualsByKey>;
  rippling: Record<string, Employee[]>;
  goalAssignments: GoalAssignment[];
  empSettings: EmployeeScorecardSettings[];
}) {
  function periodSortKey(period: string): string {
    const qm = period.match(/^Q(\d) (\d{4})$/);
    if (qm) return `${qm[2]}-${String((parseInt(qm[1]) - 1) * 3 + 1).padStart(2, "0")}`;
    const d = new Date(`${period} 1`);
    if (!isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return period;
  }

  function periodToISO(period: string): string {
    const qm = period.match(/^Q(\d) (\d{4})$/);
    if (qm) return `${qm[2]}-${String((parseInt(qm[1]) - 1) * 3 + 1).padStart(2, "0")}`;
    const d = new Date(`${period} 1`);
    if (!isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return "";
  }

  const today = new Date();
  const curISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const nextISO = (() => { const d = new Date(today.getFullYear(), today.getMonth() + 1, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
  const currentLabel = formatMonthLabel(curISO);
  const nextLabel = formatMonthLabel(nextISO);

  // Navigation: same 24-back to 12-forward window as the manager's month picker,
  // filtered to periods where this employee actually has content (submitted scorecard or
  // Rippling entry) so the navigator stays compact. Current and next are always included.
  // Quarterly employees navigate by quarter ("Q2 2026") — the same period key their
  // scorecards are submitted under; a month-label navigator can never surface those.
  const quarterly = periodType === "quarterly";
  const submittedSet = new Set(scorecards.map((sc) => sc.scorecardMonth));

  const windowISOs = new Set<string>();
  for (let offset = -24; offset <= 12; offset++) {
    const d = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    windowISOs.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  // Periods from Rippling uploads containing this employee, as quarter or month labels
  const ripplingPeriods = new Set<string>();
  for (const [period, employees] of Object.entries(rippling)) {
    if (!windowISOs.has(period)) continue;
    if (!employees.some((e) => e.name === employeeName)) continue;
    ripplingPeriods.add(quarterly ? quarterKeyForMonth(period) : formatMonthLabel(period));
  }

  const defaultPeriod = quarterly ? quarterKeyForMonth(curISO) : currentLabel;
  const allPeriods = new Set([
    // Submitted scorecards of either period type stay reachable (e.g. monthly history from
    // before an employee moved to quarterly) — compare via their ISO anchor month.
    ...[...submittedSet].filter((m) => windowISOs.has(periodToISO(m))),
    ...ripplingPeriods,
    defaultPeriod,
    quarterly ? quarterKeyForMonth(nextISO) : nextLabel,
  ]);
  const sortedPeriods = [...allPeriods].sort((a, b) => periodSortKey(a).localeCompare(periodSortKey(b)));

  const [idx, setIdx] = useState(() => {
    // Default to the current month/quarter
    const ci = sortedPeriods.indexOf(defaultPeriod);
    return ci >= 0 ? ci : sortedPeriods.length - 1;
  });
  const safeIdx = Math.min(Math.max(0, idx), sortedPeriods.length - 1);
  const currentPeriod = sortedPeriods[safeIdx] || defaultPeriod;

  // Submitted scorecard for this period (if any)
  const submitted = scorecards.find((sc) => sc.scorecardMonth === currentPeriod) || null;

  // Live draft data — computed from goals+actuals+rippling even when not submitted
  const periodISO = periodToISO(currentPeriod);
  const isQuarterly = /^Q\d /.test(currentPeriod);
  const quarterKey = periodISO ? quarterKeyForMonth(periodISO) : "";

  // Title/department/location as locked for this period (see lockMonthStartProfiles); periods
  // without an upload use the latest Rippling data.
  const myEmployee = useMemo((): Employee | null => {
    if (!latestEmployee || !periodISO) return latestEmployee;
    const row = (rippling[periodISO] || []).find((e) => e.name === latestEmployee.name);
    if (!row) return latestEmployee;
    return { ...latestEmployee, role: titleOverride ?? row.role, department: row.department, location: row.location };
  }, [latestEmployee, periodISO, rippling, titleOverride]);

  const periodActuals = useMemo(() => ({
    ...(allActuals[currentPeriod] || {}),
    ...(quarterKey ? allActuals[quarterKey] || {} : {}),
  }), [allActuals, currentPeriod, quarterKey]);

  // Employee with earnings for this period. rippling[periodISO] holds that month's payroll
  // (uploaded the following month). Always strip earnings when no upload exists so stale
  // hours from a prior month don't bleed into the current period card. Quarterly periods
  // blend all three months via estimateQuarterlyEmployee, matching the manager's card.
  // Quarterly earnings always count three months: a month without payroll for this person is
  // estimated at the latest uploaded month's pay (payEstimate says which, for the note).
  const [empWithEarnings, personalPayrollAvailable, payEstimate] = useMemo((): [Employee | null, boolean, { from: string; notInUpload: string[]; notUploaded: string[] } | null] => {
    if (!myEmployee || !periodISO) return [myEmployee, false, null];
    // Entered by hand (not in Rippling): earnings were typed in for the period, like the manager's card.
    if (myEmployee.manual) return [myEmployee, true, null];
    if (isQuarterly) {
      const [y, m] = periodISO.split("-").map(Number);
      const qMonths = [0, 1, 2].map((i) => `${y}-${String(m + i).padStart(2, "0")}`);
      const q = estimateQuarterlyEmployee({
        employeeName: myEmployee.name,
        qMonths,
        ripplingByMonth: rippling
      });
      const estimate = q.estimatedFrom ? { from: q.estimatedFrom, notInUpload: q.notInUpload, notUploaded: q.notUploaded } : null;
      return [{ ...myEmployee, grossEarnings: q.quarterlyEarnings, hoursWorked: q.hoursWorked }, q.uploadFound, estimate];
    }
    const src = (rippling[periodISO] || []).find((e) => e.name === myEmployee.name);
    const emp = { ...myEmployee, grossEarnings: src?.grossEarnings, hoursWorked: src?.hoursWorked };
    return [emp, !!src, null];
  }, [myEmployee, periodISO, isQuarterly, rippling]);

  // Goals for this employee — mirrors the exact state the manager sees in Team Scorecards.
  // Applies the same settings (excluded/added goals, weight overrides) and goal-assignment logic.
  const ratioTierTargets = React.useContext(RatioTierTargetsContext);
  const liveGoals: EditableGoal[] = useMemo(() => {
    if (!myEmployee) return [];
    const periodType: "monthly" | "quarterly" = isQuarterly ? "quarterly" : "monthly";
    const settings = empSettings.find((s) => s.periodType === periodType);
    const month = periodISO;

    // 1. Compute base goals (same filter as goalsForEmployee in ScorecardsScreen)
    const baseGoals = allGoals.filter((g) => {
      if (!g.active) return false;
      if (periodActuals["__monthly_inactive__" + actualKey(g)]) return false;
      if (g.goalTier === "company") return false;
      if (isQuarterly ? g.periodType !== "quarterly" : g.periodType === "quarterly") return false;
      if (month && !goalActiveForMonth(g, month)) return false;
      const deptMatch = g.department === myEmployee.department && (!g.location || g.location === myEmployee.location);
      if (g.goalTier === "department") return deptMatch;
      if (g.employeeName) return g.employeeName === myEmployee.name;
      return deptMatch && (!g.role || !myEmployee.role || g.role === myEmployee.role);
    });

    // 2. Add company goals individually assigned to this employee for this month, for this
    // card's period type only (as Team Scorecards does), so a monthly assignment stays off a
    // quarterly card. A goal can have more than one assignment row covering the same month (e.g. a
    // re-assignment that duplicated an existing one) — dedupe by goal id so it only
    // shows up once regardless of how many assignment rows reference it.
    const assignedCompanyGoalIds = new Set<string>();
    const assignedCompanyGoals = month
      ? goalAssignments
          .filter((a) => a.employeeName === myEmployee.name && goalActiveForMonth({ startMonth: a.startMonth, endMonth: a.endMonth } as Goal, month))
          .map((a) => allGoals.find((g) => g.id === a.goalId))
          .filter((g): g is Goal => !!g && g.goalTier === "company" && goalActiveForMonth(g, month))
          .filter((g) => (isQuarterly ? g.periodType === "quarterly" : g.periodType !== "quarterly"))
          .filter((g) => (assignedCompanyGoalIds.has(g.id) ? false : (assignedCompanyGoalIds.add(g.id), true)))
      : [];
    const baseIds = new Set(baseGoals.map((g) => g.id));
    const allBase = [...baseGoals, ...assignedCompanyGoals.filter((g) => !baseIds.has(g.id))];

    // 3. Apply manager's per-employee settings: excluded goals and manually-added extras
    let goalList: Goal[] = allBase;
    if (settings) {
      const excludedSet = new Set(settings.excludedGoalIds);
      const allBaseIds = new Set(allBase.map((g) => g.id));
      const kept = allBase.filter((g) => !excludedSet.has(g.id));
      const extras = settings.addedGoalIds
        .filter((id) => !allBaseIds.has(id))
        .map((id) => allGoals.find((g) => g.id === id))
        .filter((g): g is Goal => !!g);
      goalList = [...kept, ...extras];
    }
    const keptIds = new Set(dedupeGoalIds(goalList.map((g) => g.id), goalList));
    goalList = goalList.filter((g) => keptIds.has(g.id));

    // 4. Map to EditableGoal — manager weight overrides take precedence over stored weights
    const weightOverrides: Record<string, number> = settings?.weightOverrides ?? {};
    const editable: EditableGoal[] = goalList.map((g) => ({
      ...g,
      scTarget: periodActuals[metaKey("target", g)] != null ? Number(periodActuals[metaKey("target", g)]) : g.goalValue,
      scMin: periodActuals[metaKey("min", g)] != null ? Number(periodActuals[metaKey("min", g)]) : g.minValue,
      scActual: periodActuals[personalActualKey(g, myEmployee.name)] != null ? Number(periodActuals[personalActualKey(g, myEmployee.name)]) : null,
      scWeight: weightOverrides[g.name] != null ? weightOverrides[g.name] : (g.weight ?? 0),
    }));
    if (isQuarterly) return editable;
    return applyCrossDeptSplit({ goals: editable, isoMonth: periodISO, role: myEmployee.role, deptHours: readDeptHours(periodActuals, myEmployee.name), tierTargets: ratioTierTargets });
  }, [myEmployee, allGoals, periodActuals, isQuarterly, periodISO, empSettings, goalAssignments, ratioTierTargets]);

  const liveComputed = useMemo(() =>
    empWithEarnings && liveGoals.length > 0
      ? buildScorecard({ employee: empWithEarnings, month: currentPeriod, periodType: isQuarterly ? "quarterly" : "monthly", goals: liveGoals, payrollAvailable: personalPayrollAvailable })
      : null,
  [empWithEarnings, liveGoals, currentPeriod, isQuarterly, personalPayrollAvailable]);

  // What employee/goals/metrics to render
  const displayEmp = submitted
    ? { name: submitted.employeeName, role: submitted.role, department: submitted.department, location: submitted.location, payType: submitted.payType, hourlyRate: submitted.hourlyRate, hours: submitted.hours, annualPay: submitted.annualPay }
    : myEmployee ? { name: myEmployee.name, role: myEmployee.role, department: myEmployee.department, location: myEmployee.location, payType: myEmployee.payType, hourlyRate: empWithEarnings?.hourlyRate ?? myEmployee.hourlyRate, hours: empWithEarnings?.hoursWorked, annualPay: myEmployee.annualPay } : null;

  const displayMetrics = submitted
    ? { earnings: submitted.baseEarnings, hours: submitted.hours, achievement: submitted.weightedAchievement, bonus: submitted.bonusAmount, capped: submitted.scorecardCapped }
    : liveComputed
      ? { earnings: liveComputed.baseEarnings, hours: empWithEarnings?.hoursWorked ?? null, achievement: liveComputed.weightedAchievement, bonus: liveComputed.bonusAmount, capped: liveComputed.scorecardCapped }
      : null;

  type DisplayGoalRow = { id: string; name: string; goalTier: GoalTier; location?: string; department?: string; target: number | null; min: number | null; actual: number | null; weight: number; achievement: number | null; bonusContribution: number | null; metMin: boolean | null; hasTarget: boolean; split?: ScorecardGoal["split"]; };
  const displayGoals: DisplayGoalRow[] = submitted
    ? submitted.goals.map((g) => ({ id: g.name, name: g.name, goalTier: g.goalTier, location: g.location, department: g.department, target: g.target, min: g.min, actual: g.actual, weight: g.weight, achievement: g.achievement, bonusContribution: g.bonusContribution, metMin: g.metMin, hasTarget: true, split: g.split }))
    : liveGoals.map((g) => {
        const hasTarget = (g.split && !g.split.isHome) || (periodActuals[metaKey("target", g)] != null && periodActuals[metaKey("min", g)] != null);
        const calc = liveComputed?.goals.find((sg) => sg.name === g.name);
        return { id: g.id, name: g.name, goalTier: g.goalTier, location: g.location, department: g.department, target: hasTarget ? g.scTarget : null, min: hasTarget ? g.scMin : null, actual: g.scActual, weight: g.scWeight, achievement: calc?.achievement ?? null, bonusContribution: calc?.bonusContribution ?? null, metMin: calc?.metMin ?? null, hasTarget, split: g.split };
      });

  const dash = <span className="text-muted-foreground/40">—</span>;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      {/* Period navigator */}
      <div className="flex items-center gap-1 border-b border-border bg-muted/30 px-3 py-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground"
          disabled={safeIdx === 0}
          onClick={() => setIdx(safeIdx - 1)}
          aria-label="Previous period"
        >
          <ChevronLeft className="size-4" />
        </Button>
        <div className="flex-1 text-center text-[13px] font-semibold tabular-nums text-foreground">{currentPeriod}</div>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground"
          disabled={safeIdx === sortedPeriods.length - 1}
          onClick={() => setIdx(safeIdx + 1)}
          aria-label="Next period"
        >
          <ChevronRight className="size-4" />
        </Button>
        <Badge
          variant={submitted ? "secondary" : "outline"}
          className={cn(
            "ml-1.5 font-medium",
            submitted && (submitted.reviewStatus === "pending_review"
              ? "border-transparent bg-[#FEF3C7] text-[#92400E]"
              : submitted.reviewStatus === "returned"
                ? "border-transparent bg-[#FEE2E2] text-[#991B1B]"
                : "border-transparent bg-[#2D6B1A]/10 text-[#2D6B1A]")
          )}
        >
          {submitted
            ? (submitted.reviewStatus === "pending_review" ? "Pending Review"
              : submitted.reviewStatus === "approved" ? "Approved"
              : submitted.reviewStatus === "returned" ? "Returned"
              : "Submitted")
            : "Pending"}
        </Badge>
      </div>

      {/* Employee info */}
      {displayEmp && (
        <div className="border-b border-border px-4 py-3">
          <NameWithPeriod name={displayEmp.name} period={currentPeriod} className="text-[14px] font-semibold text-foreground" />
          <div className="mt-0.5 text-[12px] text-muted-foreground">
            {displayEmp.role}{displayEmp.department ? ` · ${displayEmp.department}` : ""}{displayEmp.location ? ` · ${displayEmp.location}` : ""}
          </div>
        </div>
      )}

      {/* Pay & metrics strip */}
      <div className="flex flex-wrap items-start gap-x-7 gap-y-3 border-b border-border bg-muted/30 px-4 py-3">
        {displayEmp?.payType === "hourly" && displayEmp.hourlyRate ? (
          <PersonalStat label="Hourly rate" value={formatCurrency(displayEmp.hourlyRate)} />
        ) : null}
        {displayEmp?.payType === "salary" && displayEmp.annualPay ? (
          <PersonalStat label="Annual pay" value={formatCurrency(displayEmp.annualPay)} />
        ) : null}
        {displayMetrics ? (
          <>
            <PersonalStat
              label="Base earnings"
              value={formatCurrency(displayMetrics.earnings)}
              note={!submitted && payEstimate ? (() => {
                const names = (ms: string[]) => ms.map((mm) => formatMonthLabel(mm).split(" ")[0]).join(" and ");
                const why = [
                  payEstimate.notInUpload.length > 0 && `not in ${names(payEstimate.notInUpload)} payroll`,
                  payEstimate.notUploaded.length > 0 && `${names(payEstimate.notUploaded)} not uploaded yet`
                ].filter(Boolean).join("; ");
                return `${names([...payEstimate.notInUpload, ...payEstimate.notUploaded].sort())} estimated at ${names([payEstimate.from])} pay: ${why}`;
              })() : undefined}
            />
            {displayMetrics.hours ? (
              <PersonalStat label="Hours" value={(displayMetrics.hours as number).toFixed(2)} />
            ) : null}
            <PersonalStat
              label="Achievement"
              value={`${displayMetrics.achievement.toFixed(1)}%${displayMetrics.capped ? " cap" : ""}`}
              valueClassName={displayMetrics.achievement >= 100 ? "text-[#2D6B1A]" : "text-primary"}
            />
            <PersonalStat label="Bonus" value={formatCurrency(displayMetrics.bonus)} valueClassName="text-primary" />
          </>
        ) : (
          <div className="self-center text-[12px] text-muted-foreground">Earnings not available for this period yet.</div>
        )}
      </div>

      <SplitNote goals={displayGoals} />

      {/* Goals table */}
      {displayGoals.length > 0 ? (
        <div className="w-full">
        <Table className="text-[12px] w-full">
          <TableHeader className="bg-muted/40 [&_th]:h-9 [&_th]:px-2.5 [&_th]:text-[10px] [&_th]:font-medium [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[72px]">Type</TableHead>
              <TableHead>Goal Name</TableHead>
              <TableHead className="w-[72px] text-right">Goal</TableHead>
              <TableHead className="w-[72px] text-right">Min</TableHead>
              <TableHead className="w-[72px] text-right">Actual</TableHead>
              <TableHead className="w-[68px] text-right">Weight</TableHead>
              <TableHead className="w-[80px] text-right">Achieve</TableHead>
              <TableHead className="w-[90px] text-right">Bonus</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_td]:px-2.5 [&_td]:py-1.5">
            {displayGoals.map((g) => (
              <TableRow key={g.id}>
                <TableCell><TierBadge tier={g.goalTier} /></TableCell>
                <TableCell className="font-medium text-foreground">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {g.name}
                    <GoalScopeTags location={g.location} department={g.department} />
                  </span>
                  {g.split && (
                    <span className="mt-0.5 block text-[10.5px] font-normal text-muted-foreground">
                      {(g.split.share * 100).toFixed(0)}% of production time · {g.split.hours.toFixed(1)} hrs
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{g.target != null ? formatNumber(g.target) : dash}</TableCell>
                <TableCell className="text-right tabular-nums">{g.min != null ? formatNumber(g.min) : dash}</TableCell>
                <TableCell className="text-right tabular-nums">{g.actual != null ? formatNumber(g.actual) : dash}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{g.weight.toFixed(1)}%</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {g.achievement != null && g.actual != null
                    ? (g.metMin
                        ? <span className={g.achievement >= 100 ? "text-[#2D6B1A]" : "text-primary"}>{g.achievement.toFixed(1)}%</span>
                        : <span className="text-[#9B2C2C]" title="Below the minimum — this goal pays $0">{g.achievement.toFixed(1)}%<span className="block text-[10.5px] font-normal">Below min</span></span>)
                    : dash}
                </TableCell>
                <TableCell className="text-right tabular-nums">{g.bonusContribution != null ? formatCurrency(g.bonusContribution) : dash}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      ) : (
        <div className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
          No goals assigned for this period yet.
        </div>
      )}
    </div>
  );
}

function PersonalStat({ label, value, valueClassName, note }: { label: string; value: string; valueClassName?: string; note?: string }) {
  return (
    <div>
      <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-[13px] font-semibold tabular-nums text-foreground", valueClassName)}>{value}</div>
      {note && <div className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">{note}</div>}
    </div>
  );
}


function MaintenanceScreen() {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background p-6">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-6 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Wrench className="size-6" />
        </div>
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">Down for maintenance</h1>
        <p className="mx-auto mt-2 max-w-xs text-[13.5px] leading-relaxed text-muted-foreground">
          We&rsquo;re making some updates. The app will be back shortly.
        </p>
        <div className="mt-8 text-[12px] text-muted-foreground/70" style={{ fontFamily: "var(--mono)" }}>
          Pressed Floral Scorecards
        </div>
      </div>
    </div>
  );
}

type DashboardData = {
  workMonthLabel: string;
  isManagerRole: boolean;
  expected: number;
  submittedCount: number;
  totalBonus: number;
  avgAchievement: number;
  flags: number;
  recent: Scorecard[];
  actions: { key: string; label: string; detail: string; action: Screen; count?: number }[];
  myLatest: Scorecard | null;
  myPrev: Scorecard | null;
  myRecent: Scorecard[];
};

const DASH_ACTION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  rippling: ArrowDownUp,
  actuals: LayoutGrid,
  targets: ListChecks,
  scorecards: UsersIcon,
};

function dashInitials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

function KpiTile({ label, value, sub, accent, onClick, children }: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  accent?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Card
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onClick(); } } : undefined}
      className={`flex flex-col p-4 transition-colors ${onClick ? "cursor-pointer hover:border-primary/40" : ""} ${accent ? "border-primary/40" : ""}`}
    >
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="mt-1.5 text-[24px] font-semibold leading-none tracking-tight text-foreground">{value}</span>
      {sub != null ? <span className="mt-1.5 text-[11.5px] text-muted-foreground">{sub}</span> : null}
      {children}
    </Card>
  );
}

function RecentScorecards({ title, items, onMode, emptyText, hideName }: {
  title: string;
  items: Scorecard[];
  onMode: (mode: Screen) => void;
  emptyText: string;
  hideName?: boolean;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between pb-3">
        <CardTitle className="text-[11px] uppercase tracking-wider text-primary">{title}</CardTitle>
        <button onClick={() => onMode("history")} className="text-[12px] font-medium text-primary transition-colors hover:underline">View all</button>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{emptyText}</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((sc) => {
              const goalsMet = sc.goals.filter((goal) => goal.metMin).length;
              return (
                <li key={sc.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  {!hideName && (
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-foreground">{dashInitials(sc.employeeName)}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    {hideName
                      ? <span className="block truncate text-[13.5px] font-medium text-foreground">{sc.scorecardMonth}</span>
                      : <NameWithPeriod name={sc.employeeName} period={sc.scorecardMonth} className="text-[13.5px] font-medium text-foreground" />}
                    <span className="block truncate text-[12px] text-muted-foreground">{hideName ? `${goalsMet}/${sc.goals.length} goals met` : ` · `}</span>
                  </span>
                  {sc.flag120 && (
                    <Badge variant="accent" className="hidden sm:inline-flex">
                      <AlertTriangle />120%+
                    </Badge>
                  )}
                  <span className="text-right">
                    <span className="block text-[13.5px] font-semibold text-foreground">{formatCurrency(sc.bonusAmount)}</span>
                    <span className="block text-[11px] text-muted-foreground">{Math.round(sc.weightedAchievement)}% achieved</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ManagerDashboard({ data, onMode, onReviewFlags }: { data: DashboardData; onMode: (mode: Screen) => void; onReviewFlags: () => void }) {
  const submittedPct = data.expected > 0 ? Math.round((data.submittedCount / data.expected) * 100) : 0;
  return (
    <>
      {/* Action center */}
      <Card>
        <CardHeader className="flex-row items-center gap-2 pb-3">
          <CardTitle className="text-[11px] uppercase tracking-wider text-primary">Needs your attention</CardTitle>
          {data.actions.length > 0 && <Badge>{data.actions.length}</Badge>}
        </CardHeader>
        <CardContent>
          {data.actions.length === 0 ? (
            <div className="flex items-center gap-2.5 text-[14px] text-foreground">
              <CheckCircle2 className="size-5 text-[var(--sage-dark)]" />
              You’re all caught up for {data.workMonthLabel}.
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.actions.map((action) => {
                const Icon = DASH_ACTION_ICONS[action.key] || ListChecks;
                return (
                  <li key={action.key}>
                    <button onClick={() => onMode(action.action)} className="group flex w-full items-center gap-3 rounded-md border border-border bg-background px-3.5 py-3 text-left transition-colors hover:border-primary/30 hover:bg-accent">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
                        <Icon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium text-foreground">{action.label}</span>
                        <span className="block truncate text-[12px] text-muted-foreground">{action.detail}</span>
                      </span>
                      {action.count ? <Badge variant="secondary">{action.count}</Badge> : null}
                      <ChevronRight className="size-4 shrink-0 text-[var(--text-faint)] transition-colors group-hover:text-primary" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiTile label="Submitted" value={`${data.submittedCount}/${data.expected || 0}`} sub={`${data.workMonthLabel} scorecards`}>
          <Progress value={submittedPct} className="mt-2.5" />
        </KpiTile>
        <KpiTile label="Total bonus" value={formatCurrency(data.totalBonus)} sub={data.workMonthLabel} />
        <KpiTile label="Avg achievement" value={`${Math.round(data.avgAchievement)}%`} sub="weighted, submitted" />
        <KpiTile label="Flags to review" value={data.flags} sub="over 120% achieved" accent={data.flags > 0} onClick={onReviewFlags} />
      </div>

      <RecentScorecards title="Recent scorecards" items={data.recent} onMode={onMode} emptyText="No scorecards submitted yet." />
    </>
  );
}

function PersonalDashboard({ data, onMode }: { data: DashboardData; onMode: (mode: Screen) => void }) {
  const latest = data.myLatest;
  if (!latest) {
    return (
      <Card className="p-8 text-center">
        <FileText className="mx-auto size-7 text-[var(--text-faint)]" />
        <p className="mt-3 text-[14px] font-medium text-foreground">No scorecard yet</p>
        <p className="mt-1 text-[12.5px] text-muted-foreground">Your scorecard will show up here once it’s submitted for the month.</p>
      </Card>
    );
  }
  const goalsMet = latest.goals.filter((goal) => goal.metMin).length;
  const achievementDelta = data.myPrev ? latest.weightedAchievement - data.myPrev.weightedAchievement : null;
  return (
    <>
      {/* Hero: latest scorecard */}
      <Card className="overflow-hidden border-transparent bg-[var(--forest)] p-6 text-white">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="text-[11px] font-medium uppercase tracking-wider text-white/60">{latest.scorecardMonth} bonus</span>
            <div className="mt-1 text-[34px] font-semibold leading-none tracking-tight">{formatCurrency(latest.bonusAmount)}</div>
            <div className="mt-2 text-[12.5px] text-white/70">{Math.round(latest.weightedAchievement)}% weighted achievement · {goalsMet}/{latest.goals.length} goals met</div>
          </div>
          <button onClick={() => onMode("personal")} className="flex shrink-0 items-center gap-1.5 rounded-md bg-white/15 px-3 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-white/25">
            View full scorecard <ChevronRight className="size-4" />
          </button>
        </div>
      </Card>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <KpiTile label="Latest bonus" value={formatCurrency(latest.bonusAmount)} sub={latest.scorecardMonth} />
        <KpiTile
          label="Achievement"
          value={`${Math.round(latest.weightedAchievement)}%`}
          sub={achievementDelta == null ? "this period" : (
            <span className={`inline-flex items-center gap-0.5 ${achievementDelta >= 0 ? "text-[var(--sage-dark)]" : "text-primary"}`}>
              {achievementDelta >= 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
              {Math.abs(Math.round(achievementDelta))}% vs last
            </span>
          )}
        />
        <KpiTile label="Goals met" value={`${goalsMet}/${latest.goals.length}`} sub="hit the minimum" />
      </div>

      <RecentScorecards title="Your scorecard history" items={data.myRecent} onMode={onMode} emptyText="No past scorecards yet." hideName />
    </>
  );
}

function DashboardScreen({ data, profile, onMode, onReviewFlags }: {
  data: DashboardData;
  profile: ManagerProfile | null;
  onMode: (mode: Screen) => void;
  onReviewFlags: () => void;
}) {
  const isUser = profile?.role === "user";
  const displayName = profile?.linkedEmployeeName || profile?.email?.split("@")[0] || "there";
  const todayLabel = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return (
    <div className="screen active">
      <div className="flex flex-col gap-5">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight text-foreground">
            {isUser ? `Welcome, ${displayName}` : `Welcome back, ${displayName}`}
          </h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {todayLabel} ·{" "}
            {isUser ? (
              "Here’s your latest scorecard"
            ) : (
              <>Working on <span className="font-medium text-foreground">{data.workMonthLabel}</span> scorecards</>
            )}
          </p>
        </div>

        {isUser ? <PersonalDashboard data={data} onMode={onMode} /> : <ManagerDashboard data={data} onMode={onMode} onReviewFlags={onReviewFlags} />}

        <button onClick={() => onMode("guide")} className="flex items-center gap-2 self-start text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-primary">
          <Info className="size-4" /> New here? Read the How-To guide
        </button>
      </div>
    </div>
  );
}

// Details for building a scorecard without Rippling data. Pay and hours cover the whole
// scorecard period; gross earnings, when entered, is used as the bonus base as-is.
function ManualEmployeeForm(props: {
  target: BuildScorecardTarget;
  users: AdminManagedUser[];
  roleOptions: string[];
  goalsFor: (employee: Employee) => Goal[];
  onCancel: () => void;
  onSubmit: (employee: Employee) => Promise<void>;
}) {
  const initial = props.target.employee;
  const [draft, setDraft] = useState({
    name: props.target.name,
    role: initial.role || "",
    department: initial.department || "",
    location: initial.location || "",
    managerId: initial.assignedManagerId || props.users.find((u) => u.linkedEmployeeName && u.linkedEmployeeName === initial.manager)?.id || "",
    payType: initial.payType || "hourly",
    hourlyRate: initial.hourlyRate != null ? String(initial.hourlyRate) : "",
    annualPay: initial.annualPay != null ? String(initial.annualPay) : "",
    hoursWorked: initial.hoursWorked != null ? String(initial.hoursWorked) : "",
    grossEarnings: initial.grossEarnings != null ? String(initial.grossEarnings) : "",
  });
  const [saving, setSaving] = useState(false);
  const isQuarterly = props.target.periodType === "quarterly";
  const name = draft.name.trim().replace(/\s+/g, " ");
  const managers = props.users.filter((u) => u.status !== "deactivated" && (u.role === "manager" || u.role === "admin") && u.linkedEmployeeName !== name);
  // Accepts "$72,000.00" as well as "72000".
  const num = (v: string) => {
    const cleaned = v.replace(/[$,\s]/g, "");
    return cleaned === "" || isNaN(Number(cleaned)) ? undefined : Number(cleaned);
  };
  const isSalary = draft.payType === "salary";
  const manager = managers.find((u) => u.id === draft.managerId);
  const employee: Employee = {
    id: `manual:${name}`,
    name,
    role: draft.role.trim(),
    department: draft.department,
    location: draft.location,
    manager: manager ? manager.linkedEmployeeName || manager.email : undefined,
    assignedManagerId: manager?.id,
    payType: draft.payType as PayType,
    hourlyRate: draft.payType === "hourly" ? num(draft.hourlyRate) : undefined,
    annualPay: draft.payType === "salary" ? num(draft.annualPay) : undefined,
    // Salaried pay is annual pay ÷ 12 (or ÷ 4), so hours don't apply.
    hoursWorked: isSalary ? undefined : num(draft.hoursWorked),
    grossEarnings: num(draft.grossEarnings),
    manual: true,
  };
  const missing = [
    !name && "name",
    !employee.role && "role",
    !employee.department && "department",
    !employee.location && "location",
    !isSalary && employee.hoursWorked == null && "hours worked",
    employee.grossEarnings == null && (draft.payType === "hourly" ? employee.hourlyRate == null : employee.annualPay == null) && (draft.payType === "hourly" ? "hourly rate or gross earnings" : "annual pay or gross earnings"),
  ].filter(Boolean) as string[];
  const goalCount = employee.role && employee.department ? props.goalsFor(employee).length : null;
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <div className="flex flex-col gap-3">
      {props.target.nameEditable && (
        <DrawerField label="Employee name" htmlFor="manual-name">
          <Input id="manual-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="First and last name" />
          <span className="text-[11.5px] text-muted-foreground">This account isn&apos;t linked to an employee, so the scorecard is saved under this name. The account&apos;s access doesn&apos;t change.</span>
        </DrawerField>
      )}
      <DrawerField label="Role" htmlFor="manual-role">
        <Input id="manual-role" list="manual-role-options" value={draft.role} onChange={(e) => set({ role: e.target.value })} placeholder="e.g. Design Specialist" />
        <datalist id="manual-role-options">{props.roleOptions.map((r) => <option key={r} value={r} />)}</datalist>
      </DrawerField>
      <div className="flex flex-wrap gap-3">
        <DrawerField label="Department" className="min-w-[10rem] flex-1">
          <Select value={draft.department || undefined} onValueChange={(v) => set({ department: v })}>
            <SelectTrigger className="w-full" aria-label="Department"><SelectValue placeholder="Select…" /></SelectTrigger>
            <SelectContent>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
          </Select>
        </DrawerField>
        <DrawerField label="Location" className="min-w-[8rem] flex-1">
          <Select value={draft.location || undefined} onValueChange={(v) => set({ location: v })}>
            <SelectTrigger className="w-full" aria-label="Location"><SelectValue placeholder="Select…" /></SelectTrigger>
            <SelectContent>{["Utah", "Georgia", "Remote"].map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </DrawerField>
      </div>
      <DrawerField label="Manager">
        <Select value={draft.managerId || "__none__"} onValueChange={(v) => set({ managerId: v === "__none__" ? "" : v })}>
          <SelectTrigger className="w-full" aria-label="Manager"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">No manager</SelectItem>
            {managers.map((u) => <SelectItem key={u.id} value={u.id}>{u.fullName || u.linkedEmployeeName || u.email}</SelectItem>)}
          </SelectContent>
        </Select>
      </DrawerField>
      <div className="flex flex-wrap gap-3">
        <DrawerField label="Pay type" className="w-[8rem]">
          <Select value={draft.payType} onValueChange={(v) => set({ payType: v as PayType })}>
            <SelectTrigger className="w-full" aria-label="Pay type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="hourly">Hourly</SelectItem>
              <SelectItem value="salary">Salary</SelectItem>
            </SelectContent>
          </Select>
        </DrawerField>
        {draft.payType === "hourly" ? (
          <DrawerField label="Hourly rate ($)" htmlFor="manual-rate" className="min-w-[8rem] flex-1">
            <Input id="manual-rate" inputMode="decimal" value={draft.hourlyRate} onChange={(e) => set({ hourlyRate: e.target.value })} placeholder="0.00" />
          </DrawerField>
        ) : (
          <DrawerField label="Annual pay ($)" htmlFor="manual-annual" className="min-w-[8rem] flex-1">
            <Input id="manual-annual" inputMode="decimal" value={draft.annualPay} onChange={(e) => set({ annualPay: e.target.value })} placeholder="0" />
          </DrawerField>
        )}
      </div>
      <div className="flex flex-wrap gap-3">
        {!isSalary && (
          <DrawerField label={`Hours worked (${isQuarterly ? "quarter" : "month"})`} htmlFor="manual-hours" className="min-w-[8rem] flex-1">
            <Input id="manual-hours" inputMode="decimal" value={draft.hoursWorked} onChange={(e) => set({ hoursWorked: e.target.value })} placeholder="0" />
          </DrawerField>
        )}
        <DrawerField label={`Gross earnings (${isQuarterly ? "quarter" : "month"}, $)`} htmlFor="manual-gross" className="min-w-[8rem] flex-1">
          <Input id="manual-gross" inputMode="decimal" value={draft.grossEarnings} onChange={(e) => set({ grossEarnings: e.target.value })} placeholder="Optional" />
        </DrawerField>
      </div>
      <p className="text-[12px] text-muted-foreground">
        Gross earnings is the bonus base when entered. Otherwise it&apos;s {draft.payType === "hourly" ? "hourly rate × hours" : `annual pay ÷ ${isQuarterly ? 4 : 12}`}.
      </p>
      {goalCount === 0 && (
        <p className="rounded-md border border-[#FDE68A] bg-[#FEF3C7] px-3 py-2 text-[12px] text-[#92400E]">
          No goals are set up for {employee.role} in {employee.department}{employee.location ? ` (${employee.location})` : ""} yet. The scorecard will be empty until you add goals.
        </p>
      )}
      {missing.length > 0 && <p className="text-[12px] text-muted-foreground">Still needed: {missing.join(", ")}.</p>}
      <div className="mt-1 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={props.onCancel}>Cancel</Button>
        <Button size="sm" disabled={missing.length > 0 || saving} onClick={async () => { setSaving(true); await props.onSubmit(employee); setSaving(false); }}>
          {saving ? "Saving…" : "Save & open scorecard"}
        </Button>
      </div>
    </div>
  );
}

type BuildScorecardTarget = {
  name: string;
  periodLabel: string;
  periodType: "monthly" | "quarterly";
  isoMonth: string;
  employee: Employee;
  // Account isn't linked to an employee: the form asks for the name to build under.
  nameEditable?: boolean;
  // Not in the period's Rippling upload: details are entered by hand (prefilled in employee).
  needsDetails?: boolean;
  hasManualDetails?: boolean;
  blocked?: string;
};

function UsersScreen(props: {
  users: AdminManagedUser[];
  loading: boolean;
  employees: Employee[];
  fixtureMode: boolean;
  currentUserId: string;
  maintenanceMode: boolean;
  maintenanceLoading: boolean;
  onToggleMaintenance: (enabled: boolean) => void;
  ratioTierTargets: RatioTierTargets;
  onSaveRatioTierTargets: (next: RatioTierTargets) => void;
  onRefresh: () => void;
  onInvite: (payload: AdminUserPayload) => Promise<boolean>;
  onUpdate: (payload: AdminUserPayload) => Promise<boolean>;
  onResendInvite: (user: AdminManagedUser) => void;
  onDeactivate: (user: AdminManagedUser) => void;
  onReactivate: (user: AdminManagedUser) => void;
  onDelete: (user: AdminManagedUser) => void;
  onViewAs: (user: AdminManagedUser) => void;
  buildScorecardFor: (user: AdminManagedUser) => BuildScorecardTarget | null;
  goalsForBuild: (employee: Employee, isoMonth: string) => Goal[];
  onBuildScorecard: (target: BuildScorecardTarget, employee: Employee) => void;
  onSaveManualAndBuild: (target: BuildScorecardTarget, employee: Employee) => Promise<boolean>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [manualTarget, setManualTarget] = useState<BuildScorecardTarget | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminManagedUser | null>(null);
  const sortedUsers = [...props.users].sort((a, b) => a.email.localeCompare(b.email));
  const [showDeactivated, setShowDeactivated] = useState(true);   const deactivatedCount = sortedUsers.filter((u) => u.status === "deactivated").length;   const visibleUsers = showDeactivated ? sortedUsers : sortedUsers.filter((u) => u.status !== "deactivated");   const editingUser = editingId ? sortedUsers.find((u) => u.id === editingId) : undefined;

  return (
    <div className="screen active">
      {props.fixtureMode && (
        <div className="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
          Fixture mode simulates invites and permission updates locally.
        </div>
      )}

      <section>
        <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-primary">Maintenance mode</div>
        <div className={`flex items-center gap-4 rounded-lg border p-4 transition-colors ${props.maintenanceMode ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/30"}`}>
          <span className={`size-2.5 shrink-0 rounded-full ${props.maintenanceMode ? "bg-destructive" : "bg-[var(--sage-dark)]"}`} />
          <div className="flex-1">
            <div className="text-[14px] font-semibold text-foreground">{props.maintenanceMode ? "Maintenance mode is on" : "App is live"}</div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {props.maintenanceMode
                ? "All non-admin users see a maintenance page. Admins can still access the app normally."
                : "All users can access the app. Turn this on before making changes that could break things mid-session."}
            </div>
          </div>
          <Switch checked={props.maintenanceMode} onCheckedChange={(c) => props.onToggleMaintenance(c)} disabled={props.maintenanceLoading} aria-label="Toggle maintenance mode" />
        </div>
      </section>

      <RatioTierTargetsEditor targets={props.ratioTierTargets} onSave={props.onSaveRatioTierTargets} />

      <section>
        <div className="mb-3 flex items-center justify-between">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-primary">Invite user</div>
          <Button variant="outline" size="sm" className="text-[12px]" disabled={props.loading} onClick={props.onRefresh}>{props.loading ? "Refreshing…" : "Refresh"}</Button>
        </div>
        <UserPermissionForm
          mode="invite"
          employees={props.employees}
          allUsers={props.users}
          submitLabel="Send invite"
          onSubmit={props.onInvite}
        />
      </section>

      <section style={{ padding: 0 }} className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2.5 pt-4">           <div className="text-[11px] font-semibold uppercase tracking-wider text-primary">Current users</div>           {deactivatedCount > 0 && (             <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-muted-foreground">               <Checkbox checked={showDeactivated} onCheckedChange={(v) => setShowDeactivated(v === true)} />               Show deactivated users ({deactivatedCount})             </label>           )}         </div>
        <Table className="text-[12.5px]">
          <TableHeader className="bg-muted/40 [&_th]:h-9 [&_th]:px-4 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
            <TableRow className="hover:bg-transparent">
              <TableHead>User</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Scope</TableHead>
              <TableHead>Last activity</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody className="[&_td]:px-4 [&_td]:py-3">
                      {!visibleUsers.length && (
              <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                {props.loading ? "Loading users…" : !sortedUsers.length ? "No users found." : "All users are deactivated — check \u201cShow deactivated users\u201d above to see them."}
              </TableCell></TableRow>
            )}
            {visibleUsers.map((user) => (
              <React.Fragment key={user.id}>
                <TableRow>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {user.fullName
                        ? <span className="flex flex-col"><span className="font-medium text-foreground">{user.fullName}</span><span className="text-[11.5px] text-muted-foreground">{user.email}</span></span>
                        : <span className="font-medium text-foreground">{user.email}</span>}
                      {user.id === props.currentUserId && <Badge variant="secondary" className="font-medium">You</Badge>}
                      {!user.hasProfile && <Badge variant="outline" className="font-medium text-[#9B2C2C]">No profile</Badge>}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={user.status === "active" ? "success" : user.status === "invited" ? "secondary" : "outline"} className="font-medium">
                      {user.status === "active" ? "Active" : user.status === "invited" ? "Invited" : user.status === "deactivated" ? "Deactivated" : "Unconfirmed"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{roleLabel(user.role)}</TableCell>
                  <TableCell className="max-w-[200px] truncate text-muted-foreground">{scopeSummary(user)}</TableCell>
                  <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground">
                    {user.lastSignInAt
                      ? <>Last sign in<br />{formatTimestamp(user.lastSignInAt)}</>
                      : user.invitedAt
                      ? <>Invited<br />{formatTimestamp(user.invitedAt)}</>
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger aria-label="User actions" className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent data-[state=open]:text-foreground">
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuItem onSelect={() => props.onViewAs(user)}>View as user</DropdownMenuItem>
                        <DropdownMenuItem disabled={resendingId === user.id} onSelect={async () => { setResendingId(user.id); await props.onResendInvite(user); setResendingId(null); }}>
                          {resendingId === user.id ? "Sending…" : "Resend invite"}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setEditingId(user.id)}>Edit user</DropdownMenuItem>
                        {(() => {
                          // Only offered while they have no scorecard for the current period.
                          const build = props.buildScorecardFor(user);
                          if (!build) return null;
                          const detail = build.blocked
                            ? `Can't — ${build.blocked}`
                            : build.needsDetails
                            ? `${build.periodLabel} · ${build.hasManualDetails ? "manual details" : "not in Rippling — enter details"}`
                            : build.periodLabel;
                          return (
                            <DropdownMenuItem
                              disabled={!!build.blocked}
                              onSelect={() => (build.needsDetails ? setManualTarget(build) : props.onBuildScorecard(build, build.employee))}
                            >
                              <span className="flex flex-col">
                                <span>Build Scorecard</span>
                                <span className="text-[11px] text-muted-foreground">{detail}</span>
                              </span>
                            </DropdownMenuItem>
                          );
                        })()}
                        <DropdownMenuSeparator />
                        {user.status === "deactivated" ? (
                          <DropdownMenuItem onSelect={() => props.onReactivate(user)}>Reactivate</DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            disabled={user.id === props.currentUserId}
                            onSelect={() => props.onDeactivate(user)}
                          >
                            Deactivate
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          disabled={user.id === props.currentUserId}
                          className="text-destructive focus:text-destructive"
                          onSelect={() => setConfirmDelete(user)}
                        >
                          Delete user
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              </React.Fragment>
            ))}
          </TableBody>
        </Table>
      </section>

      <Sheet open={!!editingUser} onOpenChange={(o) => { if (!o) setEditingId(null); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader>
            <div className="flex items-start justify-between gap-3">
              <div className="grid gap-1">
                <SheetTitle>Edit user</SheetTitle>
                <SheetDescription>{editingUser?.email}</SheetDescription>
              </div>
              <SheetClose className="-mr-1 -mt-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
                <X className="size-4" />
                <span className="sr-only">Close</span>
              </SheetClose>
            </div>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-5">
            {editingUser && (
              <UserPermissionForm
                key={editingUser.id}
                mode="edit"
                user={editingUser}
                employees={props.employees}
                allUsers={props.users}
                submitLabel="Save changes"
                onCancel={() => setEditingId(null)}
                onSubmit={async (payload) => {
                  const saved = await props.onUpdate(payload);
                  if (saved) setEditingId(null);
                  return saved;
                }}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Build Scorecard for someone not in Rippling: enter their details by hand */}
      <Sheet open={!!manualTarget} onOpenChange={(o) => { if (!o) setManualTarget(null); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader>
            <div className="flex items-start justify-between gap-3">
              <div className="grid gap-1">
                <SheetTitle>Build scorecard{manualTarget?.name ? ` — ${manualTarget.name}` : ""}</SheetTitle>
                <SheetDescription>
                  {manualTarget?.name || "This person"} isn&apos;t in the Rippling upload for {manualTarget?.periodLabel}, so enter their details for {manualTarget?.periodType === "quarterly" ? "the quarter" : "the month"}. A later Rippling upload that includes them takes over.
                </SheetDescription>
              </div>
              <SheetClose className="-mr-1 -mt-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
                <X className="size-4" />
                <span className="sr-only">Close</span>
              </SheetClose>
            </div>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-5">
            {manualTarget && (
              <ManualEmployeeForm
                key={`${manualTarget.name}-${manualTarget.isoMonth}`}
                target={manualTarget}
                users={props.users}
                roleOptions={Array.from(new Set(props.employees.map((e) => e.role).filter(Boolean))).sort()}
                goalsFor={(employee) => props.goalsForBuild(employee, manualTarget.isoMonth)}
                onCancel={() => setManualTarget(null)}
                onSubmit={async (employee) => {
                  const saved = await props.onSaveManualAndBuild(manualTarget, employee);
                  if (saved) setManualTarget(null);
                }}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Delete confirmation sheet */}
      <Sheet open={!!confirmDelete} onOpenChange={(o) => { if (!o) setConfirmDelete(null); }}>
        <SheetContent side="bottom" className="pb-8">
          <SheetHeader>
            <SheetTitle>Delete {confirmDelete?.email}?</SheetTitle>
            <SheetDescription>
              This removes their login access permanently. Their submitted scorecards and their team&apos;s historical data are preserved. This cannot be undone — use <strong>Deactivate</strong> instead if you may need to restore access later.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 flex gap-2">
            <Button
              size="sm"
              className="bg-[#9B2C2C] text-white hover:bg-[#7f2020]"
              onClick={() => { if (confirmDelete) { props.onDelete(confirmDelete); setConfirmDelete(null); } }}
            >
              Delete user
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)}>Cancel</Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RatioTierTargetsEditor({ targets, onSave }: { targets: RatioTierTargets; onSave: (next: RatioTierTargets) => void }) {
  const depts = Object.keys(DEFAULT_RATIO_TIER_TARGETS) as (keyof RatioTierTargets)[];
  const toDraft = (t: RatioTierTargets) =>
    Object.fromEntries(depts.map((d) => [d, Object.fromEntries(RATIO_TIERS.map((tier) => [tier, String(t[d]?.[tier] ?? "")]))])) as Record<string, Record<string, string>>;
  const [draft, setDraft] = useState(() => toDraft(targets));
  useEffect(() => { setDraft(toDraft(targets)); }, [targets]); // eslint-disable-line react-hooks/exhaustive-deps
  const valid = depts.every((d) => RATIO_TIERS.every((tier) => Number(draft[d]?.[tier]) > 0));
  const dirty = depts.some((d) => RATIO_TIERS.some((tier) => Number(draft[d]?.[tier]) !== targets[d]?.[tier]));

  return (
    <section>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-primary">Cross-department ratio targets</div>
      <div className="mb-3 text-[12px] text-muted-foreground">
        When someone clocks into another production department, their Individual Ratio is split by hours. The other
        department&apos;s row uses the Goal for their seniority and the Specialist value as the Min. Departments under{" "}
        {(MIN_SPLIT_SHARE * 100).toFixed(0)}% of their production hours stay in their home ratio. Same at every location.
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <Table className="text-[12px]">
          <TableHeader className="bg-muted/40 [&_th]:h-8 [&_th]:px-3 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
            <TableRow className="hover:bg-transparent">
              <TableHead>Department</TableHead>
              {RATIO_TIERS.map((tier) => <TableHead key={tier} className="w-[110px] text-center">{RATIO_TIER_LABELS[tier]}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody className="[&_td]:px-3 [&_td]:py-1.5">
            {depts.map((d) => (
              <TableRow key={d}>
                <TableCell className="font-medium text-foreground">{d}</TableCell>
                {RATIO_TIERS.map((tier) => (
                  <TableCell key={tier} className="text-center">
                    <Input
                      aria-label={`${d} ${RATIO_TIER_LABELS[tier]} ratio target`}
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft[d]?.[tier] ?? ""}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [d]: { ...prev[d], [tier]: e.target.value } }))}
                      className="mx-auto h-7 w-[80px] text-center text-[12px] tabular-nums"
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="mt-2 flex items-center justify-end gap-2">
        {!valid && <span className="text-[11.5px] text-destructive">Every target must be greater than 0</span>}
        <Button variant="outline" size="sm" className="text-[12px]" disabled={!dirty} onClick={() => setDraft(toDraft(targets))}>Reset</Button>
        <Button
          size="sm"
          className="text-[12px]"
          disabled={!dirty || !valid}
          onClick={() => onSave(Object.fromEntries(depts.map((d) => [d, Object.fromEntries(RATIO_TIERS.map((tier) => [tier, Number(draft[d][tier])]))])) as RatioTierTargets)}
        >
          Save targets
        </Button>
      </div>
    </section>
  );
}

function UserPermissionForm(props: {
  mode: "invite" | "edit";
  user?: AdminManagedUser;
  employees: Employee[];
  allUsers?: AdminManagedUser[];
  submitLabel: string;
  onSubmit: (payload: AdminUserPayload) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(() => userDraftFromUser(props.user));

  useEffect(() => {
    setDraft(userDraftFromUser(props.user));
  }, [props.user?.id]);

  // Includes names that only appear in the Rippling Manager column (e.g. owners who aren't on
  // the payroll export) so those managers can still be linked and matched on upload. Emails
  // are skipped — the upload writes one there when a picked manager has no linked name.
  const employeeNames = useMemo(() => Array.from(new Set([
    ...props.employees.map((employee) => employee.name),
    ...props.employees.map((employee) => (employee.manager || "").trim()).filter((name) => name && !name.includes("@")),
  ])).sort(), [props.employees]);
  const departmentOptions = departments.map((department) => ({ value: department, label: department }));
  const locationOptions = locations.map((location) => ({ value: location, label: location }));

  function setLinkedEmployee(name: string) {
    const emp = props.employees.find((e) => e.name === name);
    setDraft((current) => ({
      ...current,
      linkedEmployeeName: name,
      ...(draft.role === "manager" && emp ? {
        departments: emp.department ? [emp.department] : current.departments,
        locations: emp.location ? [emp.location] : current.locations,
        allDepartments: false,
        allLocations: false,
      } : {})
    }));
  }

  function setRole(role: ProfileRole) {
    setDraft((current) => ({
      ...current,
      role,
      departments: role === "manager" ? (current.allDepartments ? [...departments] : current.departments) : [],
      locations: role === "manager" ? (current.allLocations ? [...locations] : current.locations) : [],
      linkedEmployeeName: current.linkedEmployeeName,
      allDepartments: role === "manager" ? current.allDepartments : true,
      allLocations: role === "manager" ? current.allLocations : true
    }));
  }

  async function handleSubmit() {
    const isManager = draft.role === "manager";
    // "Select all" (every option chosen) maps back to the all-access wire format (empty array + allX flag).
    const allDepts = isManager && departments.length > 0 && draft.departments.length === departments.length;
    const allLocs = isManager && locations.length > 0 && draft.locations.length === locations.length;
    const saved = await props.onSubmit({
      id: draft.id,
      email: draft.email,
      fullName: draft.fullName?.trim() || undefined,
      role: draft.role,
      departments: isManager ? (allDepts ? [] : draft.departments) : [],
      locations: isManager ? (allLocs ? [] : draft.locations) : [],
      linkedEmployeeName: draft.linkedEmployeeName || undefined,
      linkedNameAliases: draft.linkedEmployeeName ? draft.aliasesText.split(",").map((name) => name.trim()).filter(Boolean) : [],
      titleOverride: (draft as AdminUserPayload & { titleOverride?: string }).titleOverride || undefined,
      supervisorId: (draft as AdminUserPayload & { supervisorId?: string }).supervisorId || undefined,
      allDepartments: !isManager || allDepts,
      allLocations: !isManager || allLocs,
      scorecardPeriodType: (draft as AdminUserPayload).scorecardPeriodType ?? "monthly",
      companyGoalsGrant: draft.role !== "admin" && draft.companyGoalsGrant === true
    });
    if (saved && props.mode === "invite") setDraft(userDraftFromUser());
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <DrawerField label="Name" htmlFor="user-full-name" className="min-w-[12rem] flex-1">
          <Input id="user-full-name" aria-label="Name" value={draft.fullName ?? ""} onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} placeholder="First and last name" />
        </DrawerField>
        <DrawerField label="Email" htmlFor="user-email" className="min-w-[14rem] flex-1">
          <Input id="user-email" aria-label="Email" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} placeholder="name@pressedfloral.com" />
        </DrawerField>
        <DrawerField label="Role" className="w-[160px]">
          <Select value={draft.role || undefined} onValueChange={(v) => setRole(v as ProfileRole)}>
            <SelectTrigger className="w-full" aria-label="User role"><SelectValue placeholder="Select role…" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="manager">Manager</SelectItem>
              <SelectItem value="user">User</SelectItem>
              <SelectItem value="admin">Admin</SelectItem>
            </SelectContent>
          </Select>
        </DrawerField>
      </div>

      {draft.role === "admin" && (
        <div className="flex flex-wrap items-end gap-3">
          <DrawerField label="Linked employee (optional)" className="min-w-[12rem] flex-1">
            <LinkedNameInput ariaLabel="Linked employee" placeholder="No linked employee" names={employeeNames} value={draft.linkedEmployeeName} onChange={(v) => setDraft({ ...draft, linkedEmployeeName: v })} />
          </DrawerField>
        </div>
      )}

      {draft.role === "manager" && (
        <div className="flex flex-wrap items-end gap-3">
          <DrawerField label="Departments" className="min-w-[12rem] flex-1">
            <MultiSelectDropdown label="All departments" emptyLabel="No departments" triggerClassName="w-full" options={departmentOptions} selected={draft.departments} onChange={(values) => setDraft({ ...draft, departments: values })} />
          </DrawerField>
          <DrawerField label="Locations" className="min-w-[12rem] flex-1">
            <MultiSelectDropdown label="All locations" emptyLabel="No locations" triggerClassName="w-full" options={locationOptions} selected={draft.locations} onChange={(values) => setDraft({ ...draft, locations: values })} />
          </DrawerField>
          <DrawerField label="Reporting tree root" className="min-w-[12rem] flex-1">
            <LinkedNameInput ariaLabel="Reporting tree root" placeholder="No linked employee" names={employeeNames} value={draft.linkedEmployeeName} onChange={setLinkedEmployee} />
          </DrawerField>
        </div>
      )}

      {draft.role && (props.allUsers || []).length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <DrawerField label="Supervisor" className="min-w-[12rem] flex-1">
            <Select
              value={(draft as AdminUserPayload & { supervisorId?: string }).supervisorId || "__none__"}
              onValueChange={(v) => setDraft({ ...draft, supervisorId: v === "__none__" ? "" : v } as typeof draft)}
            >
              <SelectTrigger className="w-full" aria-label="Supervisor"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">No supervisor</SelectItem>
                {(props.allUsers || []).filter((u) => u.id !== draft.id && (u.role === "manager" || u.role === "admin")).map((u) => (
                  <SelectItem key={u.id} value={u.id}>{u.fullName || u.linkedEmployeeName || u.email}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </DrawerField>
        </div>
      )}

      {draft.role === "user" && (
        <div className="flex flex-wrap items-end gap-3">
          <DrawerField label="Linked employee" className="min-w-[12rem] flex-1">
            <LinkedNameInput ariaLabel="Linked employee" placeholder="Choose or type a name" names={employeeNames} value={draft.linkedEmployeeName} onChange={(v) => setDraft({ ...draft, linkedEmployeeName: v })} />
          </DrawerField>
        </div>
      )}

      {draft.linkedEmployeeName && (
        <div className="flex flex-wrap items-end gap-3">
          <DrawerField label="Also appears in Rippling as" className="min-w-[12rem] flex-1">
            <Input
              placeholder="e.g. a former last name — separate several with commas"
              value={draft.aliasesText}
              onChange={(e) => setDraft({ ...draft, aliasesText: e.target.value })}
              aria-label="Also appears in Rippling as"
            />
          </DrawerField>
        </div>
      )}

      {(draft.linkedEmployeeName || draft.role === "manager") && (
        <div className="flex flex-wrap items-end gap-3">
          <DrawerField label="Scorecard period" className="w-[180px]">
            <Select value={(draft as AdminUserPayload).scorecardPeriodType ?? "monthly"} onValueChange={(v) => setDraft({ ...draft, scorecardPeriodType: v as "monthly" | "quarterly" })}>
              <SelectTrigger className="w-full" aria-label="Scorecard period"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">Monthly</SelectItem>
                <SelectItem value="quarterly">Quarterly</SelectItem>
              </SelectContent>
            </Select>
          </DrawerField>
          <DrawerField label="Title override" className="flex-1 min-w-[180px]">
            <Input
              placeholder="e.g. General Manager (overrides Rippling title)"
              value={(draft as AdminUserPayload & { titleOverride?: string }).titleOverride || ""}
              onChange={(e) => setDraft({ ...draft, titleOverride: e.target.value } as typeof draft)}
              aria-label="Title override"
            />
          </DrawerField>
        </div>
      )}

      {(draft.role === "manager" || draft.role === "user") && (
        <div className="flex items-center gap-2">
          <Checkbox
            id="user-company-goals-grant"
            checked={draft.companyGoalsGrant === true}
            onCheckedChange={(c) => setDraft({ ...draft, companyGoalsGrant: c === true })}
          />
          <Label htmlFor="user-company-goals-grant" className="cursor-pointer text-[13px] font-normal text-foreground">
            Give this {draft.role}{draft.role === "manager" ? "’s team" : ""} visibility into company goals
          </Label>
        </div>
      )}

      <div className="flex items-center gap-2">
        {props.onCancel && <Button variant="outline" size="sm" onClick={props.onCancel}>Cancel</Button>}
        <Button size="sm" onClick={handleSubmit}>{props.submitLabel}</Button>
      </div>
    </div>
  );
}

// Linked employee name: suggests names from Rippling but accepts any typed name, for people
// (e.g. owners) who don't appear in a Rippling export. Clearing the box unlinks the user.
function LinkedNameInput({ value, names, onChange, ariaLabel, placeholder }: { value: string; names: string[]; onChange: (value: string) => void; ariaLabel: string; placeholder: string }) {
  const listId = React.useId();
  const notInRippling = !!value.trim() && !names.some((name) => normalizePersonName(name) === normalizePersonName(value));
  return (
    <div className="flex flex-col gap-1">
      <Input list={listId} aria-label={ariaLabel} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} onBlur={(e) => { const trimmed = e.target.value.replace(/\s+/g, " ").trim(); if (trimmed !== e.target.value) onChange(trimmed); }} />
      <datalist id={listId}>
        {names.map((name) => <option key={name} value={name} />)}
      </datalist>
      {notInRippling && <span className="text-[11px] text-muted-foreground">Not in Rippling data — entered manually</span>}
    </div>
  );
}

function userDraftFromUser(user?: AdminManagedUser): AdminUserPayload & { email: string; linkedEmployeeName: string; aliasesText: string; allDepartments: boolean; allLocations: boolean } {
  if (!user) {
    return {
      email: "",
      fullName: "",
      role: "" as ProfileRole,
      departments: [],
      locations: [],
      linkedEmployeeName: "",
      aliasesText: "",
      allDepartments: false,
      allLocations: false,
      scorecardPeriodType: "monthly" as const,
      companyGoalsGrant: false
    };
  }
  const isManager = user.role === "manager";
  const allDepts = !isManager || user.departments.length === 0;
  const allLocs = !isManager || user.locations.length === 0;
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName || "",
    role: user.role,
    // Expand "all access" (empty array) to every option selected so the multi-select shows it.
    departments: isManager ? (allDepts ? [...departments] : user.departments) : [],
    locations: isManager ? (allLocs ? [...locations] : user.locations) : [],
    linkedEmployeeName: user.linkedEmployeeName || "",
    aliasesText: (user.linkedNameAliases || []).join(", "),
    titleOverride: user.titleOverride || "",
    supervisorId: user.supervisorId || "",
    allDepartments: allDepts,
    allLocations: allLocs,
    scorecardPeriodType: user.scorecardPeriodType ?? "monthly",
    companyGoalsGrant: user.companyGoalsGrant === true
  };
}

function roleLabel(role: ProfileRole) {
  return role === "admin" ? "Admin" : role === "manager" ? "Manager" : "User";
}

function statusLabel(user: AdminManagedUser) {
  if (user.status === "active") return user.lastSignInAt ? `Active · ${shortDate(user.lastSignInAt)}` : "Active";
  if (user.status === "invited") return user.invitedAt ? `Invited · ${shortDate(user.invitedAt)}` : "Invited";
  return "Unconfirmed";
}

function shortDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatTimestamp(value: string) {
  const d = new Date(value);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) +
    " " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// Radix Select forbids empty-string item values, so the "all" filter option uses a sentinel.
const ALL_LOCATIONS = "__all__";

function GoalsScreen(props: {
  month: string;
  months: string[];
  filters: { types: string[]; location: string; departments: string[]; sort: string; showInactive: boolean; search: string };
  goals: Goal[];
  actuals: ActualsByKey;
  allActuals: Record<string, ActualsByKey>;
  editingGoal: Goal | null;
  teamEmployees?: Employee[];
  allGoals?: Goal[];
  scorecards?: Scorecard[];
  readonly?: boolean;
  onMonth: (value: string) => void;
  onFilters: (value: { types: string[]; location: string; departments: string[]; sort: string; showInactive: boolean; search: string }) => void;
  onActual: (goal: Goal, value: string, period?: string) => void;
  onEdit: (goal: Goal | null) => void;
  onSave: (goal: Goal) => Goal | null | void | Promise<Goal | null | void>;
  onSaveTargetPair: (goal: Goal, target: string, min: string, period?: string) => void;
  onDelete: (id: string) => void;
  onToggle: (goal: Goal) => void;
  onToggleMonth: (goal: Goal) => void;
  onAssignGoal?: (goalId: string, employeeNames: string[], startMonth: string) => void;
  onSyncPfKpis?: (month: string) => Promise<{ synced: number; reviewRecommended: PfSyncReviewItem[]; submittedMismatches: PfSubmittedMismatch[]; period: string } | null>;
  onApplyPfSyncValue?: (item: PfSyncReviewItem, period: string) => Promise<boolean>;
  onReopenScorecard?: (scorecardId: string, note: string) => Promise<void>;
  isAdmin?: boolean;
  canSyncPfKpis?: boolean;
  companyGoalAccess?: boolean;
  allowedDepartments?: string[];
  allowedLocations?: string[];
}) {
  const canManageCompany = props.isAdmin || props.companyGoalAccess;
  const [actualEditId, setActualEditId] = useState<string | null>(null);
  const [periodTab, setPeriodTab] = useState<"monthly" | "quarterly">("monthly");
  const [assigningGoal, setAssigningGoal] = useState<Goal | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<Goal | null>(null);
  const [assignEmployeeNames, setAssignEmployeeNames] = useState<string[]>([]);
  const [assignStartMonth, setAssignStartMonth] = useState(props.month);
  const [pfSyncLoading, setPfSyncLoading] = useState(false);
  const [pfSyncReview, setPfSyncReview] = useState<PfSyncReviewItem[] | null>(null);
  const [pfSubmittedMismatches, setPfSubmittedMismatches] = useState<PfSubmittedMismatch[] | null>(null);
  const [pfSyncPeriod, setPfSyncPeriod] = useState<string | null>(null);
  const [pfApplyingKeys, setPfApplyingKeys] = useState<Set<string>>(new Set());
  const [pfApplyingAll, setPfApplyingAll] = useState(false);
  const [pfMismatchApplyingIds, setPfMismatchApplyingIds] = useState<Set<string>>(new Set());
  const [pfMismatchApplyingAll, setPfMismatchApplyingAll] = useState(false);

  // A single sync run covers this month's and next month's Goal/Min together, so
  // pfSyncReview can hold items for more than one period at once — scope what's shown
  // (and what "Update all" affects) to whichever month tab is currently open. Items for
  // other months stay in state and reappear when that tab is opened instead.
  const currentBankPeriod = formatMonthLabel(props.month);
  const visiblePfSyncReview = (pfSyncReview ?? []).filter((r) => r.period === currentBankPeriod);
  const hiddenPfSyncReview = (pfSyncReview ?? []).filter((r) => r.period !== currentBankPeriod);

  // Includes `period` (when present) so that two meta (Goal/Min) items sharing the same
  // period-independent metaKey goalName — e.g. this month's vs. next month's synced Goal for
  // the same goal — don't collide into a single key. PfSubmittedMismatch has no period field
  // (that flow only ever touches a single period), so it falls back to "" there.
  const pfReviewKey = (r: Pick<PfSyncReviewItem, "goalTier" | "location" | "department" | "goalName"> & { period?: string }) =>
    [r.goalTier, r.location, r.department, r.goalName, r.period ?? ""].join("|");

  // Same dept/location scoping as scopedForProfile — a manager triggering the sync should only
  // see review/mismatch items for goals they're actually over, not every department company-wide.
  // allowedDepartments/allowedLocations are undefined (unrestricted) for admins.
  const inAllowedScope = (item: { department: string; location: string }) => {
    const deptOk = !props.allowedDepartments?.length || !item.department || props.allowedDepartments.includes(item.department);
    const locOk = !props.allowedLocations?.length || !item.location || props.allowedLocations.includes(item.location);
    return deptOk && locOk;
  };

  // Which already-submitted scorecards an "Update" for this item would silently NOT reach.
  // Once a scorecard is submitted (and not returned) it renders from its own frozen snapshot,
  // never from the live actuals table — so writing a corrected value here has zero visible
  // effect until that scorecard is explicitly reopened and resubmitted.
  const frozenScorecardsForReviewItem = (r: PfSyncReviewItem): Scorecard[] => {
    if (!props.scorecards) return [];
    const isFrozen = (sc: Scorecard) => sc.scorecardMonth === r.period && sc.reviewStatus !== "returned";
    if (r.goalTier === "individual") {
      // personalActualKey embeds the specific employee as "<goal name>::<employee name>".
      const sepIdx = r.goalName.lastIndexOf("::");
      if (sepIdx === -1) return [];
      const employeeName = r.goalName.slice(sepIdx + 2);
      const sc = props.scorecards.find((s) => s.employeeName === employeeName && isFrozen(s));
      return sc ? [sc] : [];
    }
    // Department/company tier: shared across everyone that goal appears on — some may have
    // already submitted while others haven't, so check every frozen scorecard for a matching goal.
    return props.scorecards.filter((sc) => isFrozen(sc) && sc.goals.some((g) => g.name === r.goalName && g.goalTier === r.goalTier));
  };

  // Reopens every already-submitted scorecard an item's value wouldn't otherwise reach, then
  // applies the corrected value. Deliberately stops there — reopened cards land in "Returned"
  // status for a person to review and resubmit themselves, never auto-resubmitted, so a
  // corrected number is never silently locked back into someone's bonus without a human look.
  const reopenAndApplyItems = async (items: PfSyncReviewItem[], reopenFirst: boolean) => {
    if (!props.onApplyPfSyncValue) return items;
    const reopenedIds = new Set<string>();
    const remaining: PfSyncReviewItem[] = [];
    for (const item of items) {
      if (reopenFirst && props.onReopenScorecard) {
        for (const sc of frozenScorecardsForReviewItem(item)) {
          if (reopenedIds.has(sc.id)) continue;
          reopenedIds.add(sc.id);
          await props.onReopenScorecard(sc.id, "Reopened to apply an Ops Dashboard correction.");
        }
      }
      const ok = await props.onApplyPfSyncValue(item, item.period);
      if (!ok) remaining.push(item);
    }
    return remaining;
  };

  const handleSyncPfKpis = async () => {
    if (!props.onSyncPfKpis || pfSyncLoading) return;
    setPfSyncLoading(true);
    setPfSyncReview(null);
    setPfSubmittedMismatches(null);
    setPfSyncPeriod(null);
    try {
      const result = await props.onSyncPfKpis(props.month);
      setPfSyncReview(result?.reviewRecommended?.filter(inAllowedScope) ?? null);
      setPfSubmittedMismatches(result?.submittedMismatches?.filter(inAllowedScope) ?? null);
      setPfSyncPeriod(result?.period ?? null);
    } finally {
      setPfSyncLoading(false);
    }
  };

  const handleApplyPfSyncValue = async (item: PfSyncReviewItem, reopenFirst = false) => {
    if (!props.onApplyPfSyncValue) return;
    const key = pfReviewKey(item);
    setPfApplyingKeys((prev) => new Set(prev).add(key));
    try {
      const remaining = await reopenAndApplyItems([item], reopenFirst);
      if (remaining.length === 0) setPfSyncReview((prev) => (prev ? prev.filter((r) => pfReviewKey(r) !== key) : prev));
    } finally {
      setPfApplyingKeys((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  };

  const handleApplyAllPfSyncValues = async (reopenFirst = false) => {
    if (!props.onApplyPfSyncValue || visiblePfSyncReview.length === 0 || pfApplyingAll) return;
    setPfApplyingAll(true);
    try {
      const remaining = await reopenAndApplyItems(visiblePfSyncReview, reopenFirst);
      setPfSyncReview([...hiddenPfSyncReview, ...remaining]);
    } finally {
      setPfApplyingAll(false);
    }
  };

  // Always reopens (that's the entire point of this list) then applies the corrected value —
  // stops at "Returned" status, same as the plain review-list reopen flow, so a person still
  // reviews and resubmits before it counts toward bonus again.
  const applyMismatch = async (m: PfSubmittedMismatch): Promise<boolean> => {
    if (!props.onApplyPfSyncValue || !pfSyncPeriod) return false;
    if (props.onReopenScorecard) {
      await props.onReopenScorecard(m.scorecardId, "Reopened — submitted value no longer matched Ops Dashboard.");
    }
    return props.onApplyPfSyncValue(
      { period: pfSyncPeriod, goalTier: m.goalTier, location: m.location, department: m.department, goalName: m.goalName, manualValue: m.frozenValue, computedValue: m.computedValue, diffPct: m.diffPct },
      pfSyncPeriod
    );
  };

  const handleFixSubmittedMismatch = async (m: PfSubmittedMismatch) => {
    setPfMismatchApplyingIds((prev) => new Set(prev).add(m.scorecardId + "|" + pfReviewKey(m)));
    try {
      const ok = await applyMismatch(m);
      if (ok) {
        const key = pfReviewKey(m);
        setPfSubmittedMismatches((prev) => (prev ? prev.filter((r) => r.scorecardId !== m.scorecardId || pfReviewKey(r) !== key) : prev));
        setPfSyncReview((prev) => (prev ? prev.filter((r) => pfReviewKey(r) !== key) : prev));
      }
    } finally {
      setPfMismatchApplyingIds((prev) => { const next = new Set(prev); next.delete(m.scorecardId + "|" + pfReviewKey(m)); return next; });
    }
  };

  const handleFixAllSubmittedMismatches = async () => {
    if (!pfSubmittedMismatches || pfMismatchApplyingAll) return;
    setPfMismatchApplyingAll(true);
    try {
      const remaining: PfSubmittedMismatch[] = [];
      const fixedKeys = new Set<string>();
      for (const m of pfSubmittedMismatches) {
        const ok = await applyMismatch(m);
        if (ok) fixedKeys.add(pfReviewKey(m));
        else remaining.push(m);
      }
      setPfSubmittedMismatches(remaining);
      setPfSyncReview((prev) => (prev ? prev.filter((r) => !fixedKeys.has(pfReviewKey(r))) : prev));
    } finally {
      setPfMismatchApplyingAll(false);
    }
  };

  // Company goals are opt-in overlays assigned individually — an employee's existing
  // monthly/quarterly department goals shouldn't gate whether they can also receive one
  // (e.g. a director with only monthly department goals must still be assignable to a
  // quarterly company goal).
  const assignEligibleEmployees = useMemo(() => {
    if (!assigningGoal) return [];
    return [...(props.teamEmployees || [])].sort((a, b) => a.name.localeCompare(b.name));
  }, [assigningGoal, props.teamEmployees]);

  const now = new Date();
  const currentMonthVal = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  let monthStatus = "";
  let isGoalLocked = false;   // goals can't be edited (past > 14 days)
  let isActualLocked = true;  // actuals can only be entered for past periods within 21 days

  if (props.month) {
    // For the quarterly tab, lock/unlock based on the END of the quarter (last month),
    // not the first month that bankMonth points to. Q2 ends June 30, not April 30.
    const [py, pm] = props.month.split("-").map(Number);
    const lockingISO = (periodTab === "quarterly" && py && pm)
      ? `${py}-${String(Math.ceil(pm / 3) * 3).padStart(2, "0")}`
      : props.month;
    const periodLabel = periodTab === "quarterly" ? "quarter" : "month";

    if (lockingISO < currentMonthVal) {
      const [ly, lm] = lockingISO.split("-").map(Number);
      const periodEnd = new Date(ly, lm, 0);
      const daysSince = Math.floor((now.getTime() - periodEnd.getTime()) / (1000 * 60 * 60 * 24));
      isGoalLocked = daysSince > 14 && !props.isAdmin;
      isActualLocked = daysSince > 21;
      const goalsMsg = isGoalLocked
        ? "goals locked"
        : daysSince > 14
          ? "goals editable (admin override)"
          : `goals editable for ${14 - daysSince} more day${14 - daysSince === 1 ? "" : "s"}`;
      const actualsMsg = isActualLocked ? "actuals locked" : `actuals editable for ${21 - daysSince} more day${21 - daysSince === 1 ? "" : "s"}`;
      monthStatus = isGoalLocked && isActualLocked
        ? `🔒 Past ${periodLabel} — locked`
        : `⚠️ Past ${periodLabel} — ${goalsMsg}, ${actualsMsg}`;
    } else {
      monthStatus = lockingISO === currentMonthVal
        ? `● Current ${periodLabel} — actuals entered after ${periodLabel} ends`
        : `○ Future ${periodLabel} — plan goals ahead`;
    }
  }
  const effectiveReadonly = props.readonly || isGoalLocked;
  const actualsReadonly = props.readonly || isActualLocked;

  const quarterKey = quarterKeyForMonth(props.month);
  const quarterActuals = props.allActuals[quarterKey] || {};
  const monthlyGoals = props.goals.filter((g) => g.periodType !== "quarterly");
  const quarterlyGoals = props.goals.filter((g) => g.periodType === "quarterly");

  const goalHasTargets = (goal: Goal) => {
    const a = goal.periodType === "quarterly" ? quarterActuals : props.actuals;
    // Per-month override takes precedence; fall back to goal defaults (goalValue/minValue).
    // A goal is considered "set" as long as there is a non-zero target value from either source.
    const target = a[metaKey("target", goal)] != null ? Number(a[metaKey("target", goal)]) : goal.goalValue;
    return target > 0;
  };

  const isMonthlyInactive = (goal: Goal) => !!props.actuals["__monthly_inactive__" + actualKey(goal)];

  const handleSaveTargetPair = (goal: Goal, target: string, min: string) => {
    const period = goal.periodType === "quarterly" ? quarterKey : undefined;
    props.onSaveTargetPair(goal, target, min, period);
  };


  function locLabel(loc?: string) {
    if (!loc) return "—";
    if (loc === "Utah") return "UT";
    if (loc === "Georgia") return "GA";
    if (loc === "Remote") return "Rem";
    return loc.slice(0, 3);
  }

  function cappedLabel(goal: Goal) {
    if (goal.capped !== "yes") return "No";
    return `Yes (${goal.capPct}%)`;
  }

  const renderGoalRow = (goal: Goal) => {
    const a = goal.periodType === "quarterly" ? quarterActuals : props.actuals;
    const isQuarterly = goal.periodType === "quarterly";
    const activeInMonth = goalActiveForMonth(goal, props.month);
    const on = goal.active && activeInMonth && !isMonthlyInactive(goal);
    const dimmed = !goal.active || !activeInMonth || isMonthlyInactive(goal);
    const canEdit = !effectiveReadonly && (canManageCompany || goal.goalTier !== "company");
    // A goal assigned to a position (role) rather than a specific employee can be held by
    // several team members at once — there's no single "actual" to attribute to the role
    // itself. Each employee's result is entered on their own scorecard instead.
    const isSharedRoleGoal = goal.goalTier === "individual" && !!goal.role && !goal.employeeName;
    const canActual = !actualsReadonly && !isSharedRoleGoal && (canManageCompany || goal.goalTier !== "company");
    const hasTargets = goalHasTargets(goal);
    const targetVal = a[metaKey("target", goal)];
    const minVal = a[metaKey("min", goal)];
    const actualVal = a[actualKey(goal)];
    const dash = <span className="text-[var(--text-faint)]">—</span>;
    return (
      <React.Fragment key={goal.id}>
        <TableRow className={dimmed ? "opacity-50" : undefined}>
          <TableCell><TierBadge tier={goal.goalTier} /></TableCell>
          <TableCell className="text-muted-foreground">{locLabel(goal.location)}</TableCell>
          <TableCell className="truncate text-muted-foreground">{goal.department || "—"}</TableCell>
          <TableCell className="overflow-hidden font-medium text-foreground">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate" title={goal.name}>{goal.name}</span>
              {goal.goalTier === "individual" && (goal.employeeName || goal.role) ? (
                <Badge variant="secondary" className="shrink-0 font-normal">{goal.employeeName || goal.role}</Badge>
              ) : null}
            </span>
          </TableCell>
          <TableCell className="text-muted-foreground">{goal.lowerBetter ? "Yes" : "No"}</TableCell>
          <TableCell className="text-muted-foreground">{cappedLabel(goal)}</TableCell>
          <TableCell className="text-right tabular-nums">{targetVal != null ? formatNumber(targetVal as number) : dash}</TableCell>
          <TableCell className="text-right tabular-nums">{minVal != null ? formatNumber(minVal as number) : dash}</TableCell>
          <TableCell className="text-right tabular-nums" onClick={(e) => e.stopPropagation()}>
            {canActual && hasTargets && actualEditId === goal.id ? (
              <Input
                autoFocus
                aria-label={`Actual for ${goal.name}`}
                type="number"
                className="h-7 w-full text-right text-[12.5px] tabular-nums"
                defaultValue={actualVal ?? ""}
                onBlur={(e) => { const period = isQuarterly ? quarterKey : undefined; props.onActual(goal, e.target.value, period); setActualEditId(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setActualEditId(null); }}
              />
            ) : (
              <span
                title={isSharedRoleGoal ? "Entered per employee on their own scorecard" : (!hasTargets ? "Set a goal and minimum first" : undefined)}
                className={isSharedRoleGoal || (canActual && !hasTargets) ? "text-[11px] text-[var(--text-faint)]" : undefined}
              >
                {isSharedRoleGoal ? "per employee" : (actualVal != null ? formatNumber(actualVal as number) : (canActual && !hasTargets ? "no goal" : dash))}
              </span>
            )}
          </TableCell>
          <TableCell>
            <Badge variant={on ? "success" : "secondary"} className="font-medium">{on ? "Active" : "Inactive"}</Badge>
          </TableCell>
          <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
            {/* Goal-editing actions (edit/deactivate/assign/delete) need canEdit — locked once a
                past month's 14-day goal-edit window closes. Entering an actual has its own,
                longer window (canActual, 21 days) and stays available on its own after that —
                so the trigger itself must show whenever EITHER permission still allows something,
                not just when canEdit does, or a still-valid "Enter actual" becomes unreachable. */}
            {(canEdit || canActual) ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="Goal actions"
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent data-[state=open]:text-foreground"
                >
                  <MoreHorizontal className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {canEdit && <DropdownMenuItem onClick={() => props.onEdit(goal)}>Edit goal</DropdownMenuItem>}
                  {canActual && hasTargets ? (
                    <DropdownMenuItem onClick={() => setActualEditId(goal.id)}>Enter actual</DropdownMenuItem>
                  ) : canActual ? (
                    <DropdownMenuItem disabled>Set goal first</DropdownMenuItem>
                  ) : null}
                  {canEdit && goal.goalTier === "company" && canManageCompany && props.onAssignGoal && (
                    <DropdownMenuItem onClick={() => { setAssigningGoal(goal); setAssignEmployeeNames([]); setAssignStartMonth(goal.periodType === "quarterly" ? quarterStartMonth(props.month) : props.month); }}>
                      Add to individual scorecard
                    </DropdownMenuItem>
                  )}
                  {canEdit && (
                    <DropdownMenuItem onClick={() => activeInMonth ? setConfirmDeactivate(goal) : props.onToggle(goal)}>
                      {activeInMonth ? "Deactivate goal" : "Reactivate goal"}
                    </DropdownMenuItem>
                  )}
                  {canEdit && activeInMonth && (
                    <DropdownMenuItem onClick={() => props.onToggleMonth(goal)}>
                      {isMonthlyInactive(goal) ? "Include this month" : "Skip this month only"}
                    </DropdownMenuItem>
                  )}
                  {canEdit && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => props.onDelete(goal.id)}>Delete from this month forward</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </TableCell>
        </TableRow>
      </React.Fragment>
    );
  };

  // ── Month/quarter navigation helpers ──────────────────────────────────────
  const curVal = now.getFullYear() * 12 + now.getMonth();
  const minVal = curVal - 12;
  const maxVal = curVal + 3;

  const monthVal = (() => {
    const [y, m] = props.month.split("-").map(Number);
    return y * 12 + (m - 1);
  })();

  function shiftMonth(delta: number) {
    const [y, m] = props.month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    props.onMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  function shiftQuarter(delta: number) {
    const curQ = quarterKeyForMonth(props.month);
    const iso = quarterToIsoMonth(curQ);
    const [y, m] = iso.split("-").map(Number);
    const d = new Date(y, m - 1 + delta * 3, 1);
    props.onMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  const canGoPrev = periodTab === "monthly" ? monthVal > minVal : true;
  const canGoNext = periodTab === "monthly" ? monthVal < maxVal : true;

  const displayLabel = periodTab === "quarterly"
    ? quarterKeyForMonth(props.month)
    : formatMonthLabel(props.month);

  return (
    <div className="screen active" onClick={() => setActualEditId(null)}>
      {/* ── Month navigation hero ── */}
      <section style={{ padding: 0, borderBottom: "1px solid var(--border)" }}>
        <div style={{ display: "flex", alignItems: "center", padding: "18px 20px 14px", gap: "12px" }}>
          {/* Monthly / Quarterly toggle */}
          <Tabs value={periodTab} onValueChange={(v) => setPeriodTab(v as "monthly" | "quarterly")}>
            <TabsList className="h-8">
              <TabsTrigger value="monthly" className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground">Monthly</TabsTrigger>
              <TabsTrigger value="quarterly" className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground">Quarterly</TabsTrigger>
            </TabsList>
          </Tabs>

          {/* Centered arrow navigator */}
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: "16px" }}>
            <button
              onClick={() => periodTab === "monthly" ? shiftMonth(-1) : shiftQuarter(-1)}
              disabled={!canGoPrev}
              style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "32px", height: "32px", border: "1px solid var(--border)", borderRadius: "6px", background: "none", cursor: canGoPrev ? "pointer" : "not-allowed", opacity: canGoPrev ? 1 : 0.3, color: "var(--text-primary)", transition: "background 0.15s" }}
              onMouseEnter={(e) => { if (canGoPrev) (e.currentTarget as HTMLElement).style.background = "var(--hover)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "none"; }}
            >
              <ChevronLeft className="size-4" />
            </button>

            <span style={{ fontSize: "22px", fontWeight: 700, minWidth: "180px", textAlign: "center", letterSpacing: "-0.4px", fontFamily: "var(--sans)" }}>
              {displayLabel}
            </span>

            <button
              onClick={() => periodTab === "monthly" ? shiftMonth(1) : shiftQuarter(1)}
              disabled={!canGoNext}
              style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "32px", height: "32px", border: "1px solid var(--border)", borderRadius: "6px", background: "none", cursor: canGoNext ? "pointer" : "not-allowed", opacity: canGoNext ? 1 : 0.3, color: "var(--text-primary)", transition: "background 0.15s" }}
              onMouseEnter={(e) => { if (canGoNext) (e.currentTarget as HTMLElement).style.background = "var(--hover)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "none"; }}
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          {/* Right: sync-from-Ops-Dashboard (manager+), else spacer to balance tabs */}
          <div style={{ width: "120px", display: "flex", justifyContent: "flex-end" }}>
            {props.canSyncPfKpis && props.onSyncPfKpis ? (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-[12px]"
                disabled={pfSyncLoading}
                onClick={handleSyncPfKpis}
                title="Pull ratio/CPO/production actuals from Ops Dashboard for this month — only fills cells that are still blank."
              >
                <RefreshCw className={cn("size-3.5", pfSyncLoading && "animate-spin")} />
                {pfSyncLoading ? "Syncing…" : "Sync"}
              </Button>
            ) : null}
          </div>
        </div>

        {monthStatus && (
          <div className="border-t border-border bg-muted/30 px-5 py-1.5 text-[11.5px] text-muted-foreground">{monthStatus}</div>
        )}

        {visiblePfSyncReview.length > 0 && (
          <div className="border-t border-border bg-amber-50 px-5 py-2 text-[12px] text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5 shrink-0" />
                {visiblePfSyncReview.length} value{visiblePfSyncReview.length === 1 ? "" : "s"} already filled in for {currentBankPeriod}, but Ops Dashboard now
                computes something different — worth a double-check:
              </div>
              {props.onApplyPfSyncValue && (() => {
                const frozenCount = visiblePfSyncReview.filter((r) => frozenScorecardsForReviewItem(r).length > 0).length;
                return (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 border-amber-300 bg-transparent px-2 text-[11px] text-amber-900 hover:bg-amber-100 dark:text-amber-200"
                      disabled={pfApplyingAll}
                      onClick={() => handleApplyAllPfSyncValues(false)}
                      title={frozenCount > 0
                        ? `${frozenCount} of ${visiblePfSyncReview.length} won't reach an already-submitted scorecard until it's reopened.`
                        : undefined}
                    >
                      {pfApplyingAll ? "Updating…" : `Update all ${visiblePfSyncReview.length}`}
                    </Button>
                    {frozenCount > 0 && props.onReopenScorecard && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 gap-1 border-[#9B2C2C]/40 bg-transparent px-2 text-[11px] text-[#9B2C2C] hover:bg-[#9B2C2C]/10"
                        disabled={pfApplyingAll}
                        onClick={() => handleApplyAllPfSyncValues(true)}
                        title="Reopens every already-submitted scorecard these values affect, then applies all — reopened cards land in Returned status for a person to review and resubmit."
                      >
                        {pfApplyingAll ? "Working…" : `Reopen ${frozenCount} & update all`}
                      </Button>
                    )}
                  </div>
                );
              })()}
            </div>
            <ul className="mt-1 space-y-0.5 pl-5">
              {visiblePfSyncReview.map((r) => {
                const key = pfReviewKey(r);
                const applying = pfApplyingKeys.has(key);
                const frozenScorecards = frozenScorecardsForReviewItem(r);
                const frozenNames = frozenScorecards.map((sc) => sc.employeeName);
                return (
                  <li key={key} className="list-disc">
                    <span className="flex flex-wrap items-center gap-x-1.5">
                      <span className="font-medium">
                        {r.displayGoalName ?? r.goalName}
                        {r.variant ? ` — ${r.variant === "goal" ? "Goal" : "Min"}` : ""}
                      </span>{" "}
                      ({locLabel(r.displayLocation ?? r.location)}/{r.displayDepartment ?? r.department}) — entered:{" "}
                      <span className="tabular-nums">{formatNumber(r.manualValue)}</span>, Ops Dashboard:{" "}
                      <span className="tabular-nums">{formatNumber(r.computedValue)}</span>
                      {/* Rounded display can make two genuinely different values look identical
                          (e.g. 0.5661 vs 0.57 both show as "0.57") — the diff makes clear it's real. */}
                      {r.diffPct !== null && (
                        <span className="text-[11px] text-amber-700/80 dark:text-amber-300/70">({r.diffPct.toFixed(2)}% diff)</span>
                      )}
                      {props.onApplyPfSyncValue && (
                        <button
                          type="button"
                          className="ml-1 text-[11px] font-medium underline decoration-dotted disabled:opacity-50"
                          disabled={applying || pfApplyingAll}
                          onClick={() => handleApplyPfSyncValue(r)}
                        >
                          {applying ? "Updating…" : "Update to Ops Dashboard value"}
                        </button>
                      )}
                      {frozenNames.length > 0 && props.onReopenScorecard && (
                        <button
                          type="button"
                          className="text-[11px] font-medium text-[#9B2C2C] underline decoration-dotted disabled:opacity-50"
                          disabled={applying || pfApplyingAll}
                          onClick={() => handleApplyPfSyncValue(r, true)}
                        >
                          {applying ? "Working…" : "Reopen & update"}
                        </button>
                      )}
                    </span>
                    {frozenNames.length > 0 && (
                      <span className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[#9B2C2C]">
                        <AlertTriangle className="size-3 shrink-0" />
                        Won't reach {frozenNames.join(", ")}'s already-submitted scorecard{frozenNames.length === 1 ? "" : "s"} — reopen to apply.
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {pfSubmittedMismatches && pfSubmittedMismatches.length > 0 && (
          <div className="border-t border-border bg-[#FDECEC] px-5 py-2 text-[12px] text-[#7A1F1F] dark:bg-[#3a1414] dark:text-[#f2b8b8]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5 shrink-0" />
                {pfSubmittedMismatches.length} value{pfSubmittedMismatches.length === 1 ? "" : "s"} on an already-submitted scorecard
                {pfSubmittedMismatches.length === 1 ? "" : "s"} no longer match{pfSubmittedMismatches.length === 1 ? "es" : ""} Ops Dashboard:
              </div>
              {props.onReopenScorecard && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 shrink-0 gap-1 border-[#7A1F1F]/40 bg-transparent px-2 text-[11px] text-[#7A1F1F] hover:bg-[#7A1F1F]/10 dark:text-[#f2b8b8]"
                  disabled={pfMismatchApplyingAll}
                  onClick={handleFixAllSubmittedMismatches}
                  title="Reopens each affected scorecard and applies the corrected value — reopened cards land in Returned status for a person to review and resubmit."
                >
                  {pfMismatchApplyingAll ? "Working…" : `Reopen & update all ${pfSubmittedMismatches.length}`}
                </Button>
              )}
            </div>
            <ul className="mt-1 space-y-0.5 pl-5">
              {pfSubmittedMismatches.map((m) => {
                const applying = pfMismatchApplyingIds.has(m.scorecardId + "|" + pfReviewKey(m));
                return (
                  <li key={m.scorecardId + "|" + pfReviewKey(m)} className="list-disc">
                    <span className="font-medium">{m.employeeName}</span> — <span className="font-medium">{m.goalName}</span> ({locLabel(m.location)}/{m.department}) — submitted:{" "}
                    <span className="tabular-nums">{formatNumber(m.frozenValue)}</span>, Ops Dashboard:{" "}
                    <span className="tabular-nums">{formatNumber(m.computedValue)}</span>
                    {props.onReopenScorecard && (
                      <button
                        type="button"
                        className="ml-1 text-[11px] font-medium underline decoration-dotted disabled:opacity-50"
                        disabled={applying || pfMismatchApplyingAll}
                        onClick={() => handleFixSubmittedMismatch(m)}
                      >
                        {applying ? "Working…" : "Reopen & update"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {pfSyncReview && visiblePfSyncReview.length === 0 && (!pfSubmittedMismatches || pfSubmittedMismatches.length === 0) && (
          <div className="border-t border-border bg-muted/30 px-5 py-1.5 text-[11.5px] text-muted-foreground">
            Synced from Ops Dashboard — everything already filled in matches, including submitted scorecards.
          </div>
        )}
      </section>

      {/* ── Filter bar ── */}
      <section style={{ padding: 0, borderBottom: "1px solid var(--border)" }}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={props.filters.search} onChange={(e) => props.onFilters({ ...props.filters, search: e.target.value })} placeholder="Search goal, dept, location…" className="h-8 w-[200px] pl-8 text-[12px]" />
          </div>
          <MultiSelectDropdown
            label="All types"
            triggerClassName="w-auto min-w-[7rem]"
            options={[
              ...(canManageCompany ? [{ value: "company", label: "Company" }] : []),
              { value: "department", label: "Department" },
              { value: "individual", label: "Individual" }
            ]}
            selected={props.filters.types.filter((t) => canManageCompany || t !== "company")}
            onChange={(types) => props.onFilters({ ...props.filters, types: canManageCompany ? types : types.filter((t) => t !== "company") })}
          />
          <Select value={props.filters.location || ALL_LOCATIONS} onValueChange={(v) => props.onFilters({ ...props.filters, location: v === ALL_LOCATIONS ? "" : v })}>
            <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
              <SelectItem value="Utah">Utah</SelectItem>
              <SelectItem value="Georgia">Georgia</SelectItem>
              <SelectItem value="Remote">Remote</SelectItem>
            </SelectContent>
          </Select>
          <MultiSelectDropdown
            label="All departments"
            triggerClassName="w-auto min-w-[8rem]"
            options={departments.map((d) => ({ value: d, label: d }))}
            selected={props.filters.departments}
            onChange={(depts) => props.onFilters({ ...props.filters, departments: depts })}
          />
          <Select value={props.filters.sort} onValueChange={(v) => props.onFilters({ ...props.filters, sort: v })}>
            <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="goalTier">Sort: Type</SelectItem>
              <SelectItem value="department">Sort: Dept</SelectItem>
              <SelectItem value="location">Sort: Location</SelectItem>
              <SelectItem value="name">Sort: Name</SelectItem>
            </SelectContent>
          </Select>
          <div className="ml-auto flex items-center gap-3 pl-1">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <Checkbox id="goal-show-inactive" checked={props.filters.showInactive} onCheckedChange={(c) => props.onFilters({ ...props.filters, showInactive: c === true })} />
              <Label htmlFor="goal-show-inactive" className="cursor-pointer text-[12px] font-normal text-muted-foreground">Show inactive</Label>
            </div>
            <Button variant="ghost" size="sm" className="text-[12px] font-normal text-muted-foreground" onClick={() => props.onFilters({ types: canManageCompany ? ["company", "department", "individual"] : ["department", "individual"], location: "", departments: [...departments], sort: "goalTier", showInactive: false, search: "" })}>Reset</Button>
          </div>
        </div>
      </section>
      <section style={{ padding: 0 }} className="overflow-hidden">
        <Table className="table-fixed text-[12.5px]">
          <colgroup>
            <col style={{ width: "44px" }} />
            <col style={{ width: "38px" }} />
            <col style={{ width: "68px" }} />
            <col />
            <col style={{ width: "42px" }} />
            <col style={{ width: "68px" }} />
            <col style={{ width: "92px" }} />
            <col style={{ width: "90px" }} />
            <col style={{ width: "92px" }} />
            <col style={{ width: "66px" }} />
            <col style={{ width: "46px" }} />
          </colgroup>
          <TableHeader className="bg-muted/40 [&_th]:h-9 [&_th]:px-2 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
            <TableRow className="hover:bg-transparent">
              <TableHead>Type</TableHead>
              <TableHead>Loc</TableHead>
              <TableHead>Dept</TableHead>
              <TableHead>Goal Name</TableHead>
              <TableHead>Lower</TableHead>
              <TableHead>Cap</TableHead>
              <TableHead className="text-right">Goal</TableHead>
              <TableHead className="text-right">Min</TableHead>
              <TableHead className="text-right">Actual</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody className="[&_td]:px-2 [&_td]:py-2">
            {(periodTab === "monthly" ? monthlyGoals : quarterlyGoals).map(renderGoalRow)}
          </TableBody>
        </Table>
        {(periodTab === "monthly" ? monthlyGoals : quarterlyGoals).length === 0 && <div className="no-goals-msg" style={{ display: "block" }}>No {periodTab} goals match the current filter</div>}
        {!effectiveReadonly && (
          <div style={{ padding: "12px 16px" }}>
            <button className="add-goal-btn" onClick={() => props.onEdit({ ...emptyGoal, id: `goal-${Date.now()}`, periodType: periodTab, startMonth: props.month })}>+ Add {periodTab === "quarterly" ? "Quarterly" : "Monthly"} Goal to Bank</button>
          </div>
        )}
      </section>

      <Sheet open={!!props.editingGoal} onOpenChange={(open) => { if (!open) props.onEdit(null); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {props.editingGoal ? (
            <GoalEditor
              key={props.editingGoal.id}
              goal={props.editingGoal}
              actuals={props.editingGoal.periodType === "quarterly" ? quarterActuals : props.actuals}
              periodLabel={props.editingGoal.periodType === "quarterly" ? quarterKey : formatMonthLabel(props.month)}
              isAdmin={props.isAdmin}
              companyGoalAccess={props.companyGoalAccess}
              allowedDepartments={props.allowedDepartments}
              allowedLocations={props.allowedLocations}
              teamEmployees={props.teamEmployees}
              onCancel={() => props.onEdit(null)}
              onSave={props.onSave}
              onSaveTargetPair={handleSaveTargetPair}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Assignment Sheet — Add company goal to one or more individual scorecards */}
      <Sheet open={!!assigningGoal} onOpenChange={(open) => { if (!open) { setAssigningGoal(null); setAssignEmployeeNames([]); } }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-sm">
          <SheetHeader className="border-b px-5 py-4">
            <SheetTitle>Add to Individual Scorecards</SheetTitle>
            <SheetDescription>
              {assigningGoal?.name}
              {" · "}
              <span className="capitalize">{assigningGoal?.periodType ?? "monthly"}</span>
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium text-foreground">Starting from</Label>
              <Select value={assignStartMonth} onValueChange={setAssignStartMonth}>
                <SelectTrigger className="h-8 text-[12.5px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(() => {
                    const now = new Date();
                    if (assigningGoal?.periodType === "quarterly") {
                      // Quarterly goals start on a quarter's first month — the month quarterly scorecards are keyed on.
                      const opts: string[] = [];
                      const qStart = Math.floor(now.getMonth() / 3) * 3;
                      for (let i = -4; i <= 2; i++) {
                        const d = new Date(now.getFullYear(), qStart + i * 3, 1);
                        opts.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
                      }
                      return opts.reverse().map((m) => (
                        <SelectItem key={m} value={m} className="text-[12.5px]">{quarterKeyForMonth(m)}</SelectItem>
                      ));
                    }
                    const opts: string[] = [];
                    for (let i = -11; i <= 2; i++) {
                      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
                      opts.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
                    }
                    return opts.reverse().map((m) => (
                      <SelectItem key={m} value={m} className="text-[12.5px]">{formatMonthLabel(m)}</SelectItem>
                    ));
                  })()}
                </SelectContent>
              </Select>
              <p className="text-[11.5px] text-muted-foreground">Goal will appear on scorecards from this {assigningGoal?.periodType === "quarterly" ? "quarter" : "month"} forward.</p>
            </div>
            {assignEligibleEmployees.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium text-foreground">
                    Employees
                    {assignEmployeeNames.length > 0 && (
                      <span className="ml-1.5 font-normal text-muted-foreground">
                        ({assignEmployeeNames.length} selected)
                      </span>
                    )}
                  </Label>
                  <button
                    className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                    onClick={() => {
                      if (assignEmployeeNames.length === assignEligibleEmployees.length) {
                        setAssignEmployeeNames([]);
                      } else {
                        setAssignEmployeeNames(assignEligibleEmployees.map((e) => e.name));
                      }
                    }}
                  >
                    {assignEmployeeNames.length === assignEligibleEmployees.length ? "Deselect all" : "Select all"}
                  </button>
                </div>
                <div className="rounded-md border divide-y overflow-y-auto max-h-80">
                  {assignEligibleEmployees.map((emp) => {
                    const checked = assignEmployeeNames.includes(emp.name);
                    return (
                      <label
                        key={emp.name}
                        className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-accent/50 transition-colors"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) => {
                            setAssignEmployeeNames(v
                              ? [...assignEmployeeNames, emp.name]
                              : assignEmployeeNames.filter((n) => n !== emp.name)
                            );
                          }}
                        />
                        <span className="text-sm select-none">{emp.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                No employees have{" "}
                {assigningGoal?.periodType === "quarterly" ? "quarterly" : "monthly"} goals in the bank.
                Add {assigningGoal?.periodType === "quarterly" ? "quarterly" : "monthly"} department or individual goals first, or upload Rippling data.
              </div>
            )}
          </div>
          <SheetFooter className="border-t px-5 py-4 flex gap-2">
            <SheetClose asChild>
              <Button variant="outline" className="flex-1">Cancel</Button>
            </SheetClose>
            <Button
              className="flex-1"
              disabled={assignEmployeeNames.length === 0}
              onClick={() => {
                if (assigningGoal && assignEmployeeNames.length > 0 && props.onAssignGoal) {
                  props.onAssignGoal(assigningGoal.id, assignEmployeeNames, assignStartMonth);
                  setAssigningGoal(null);
                  setAssignEmployeeNames([]);
                }
              }}
            >
              {assignEmployeeNames.length > 0
                ? `Assign to ${assignEmployeeNames.length} employee${assignEmployeeNames.length > 1 ? "s" : ""}`
                : "Assign Goal"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Deactivate confirmation sheet */}
      <Sheet open={!!confirmDeactivate} onOpenChange={(o) => { if (!o) setConfirmDeactivate(null); }}>
        <SheetContent side="bottom" className="pb-8">
          <SheetHeader>
            <SheetTitle>Deactivate &ldquo;{confirmDeactivate?.name}&rdquo;?</SheetTitle>
            <SheetDescription>
              This goal will stop appearing on scorecards from <strong>{formatMonthLabel(props.month)}</strong> forward. Past months are unaffected, and you can reactivate it later from the goal bank.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 flex gap-2">
            <Button
              size="sm"
              className="bg-[#9B2C2C] text-white hover:bg-[#7f2020]"
              onClick={() => { if (confirmDeactivate) { props.onToggle(confirmDeactivate); setConfirmDeactivate(null); } }}
            >
              Deactivate goal
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDeactivate(null)}>Cancel</Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function MultiSelectDropdown({ label, options, selected, onChange, emptyLabel, triggerClassName }: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (values: string[]) => void;
  emptyLabel?: string;
  triggerClassName?: string;
}) {
  const allChecked = selected.length === options.length && options.length > 0;
  const noneChecked = selected.length === 0;

  let displayLabel = label;
  if (noneChecked) displayLabel = emptyLabel ?? "None";
  else if (!allChecked) displayLabel = selected.length === 1 ? (options.find((o) => o.value === selected[0])?.label ?? label) : `${selected.length} selected`;

  function toggleAll() {
    onChange(allChecked ? [] : options.map((o) => o.value));
  }

  function toggleOne(value: string) {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={`flex h-8 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-[12px] text-foreground shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:border-ring ${triggerClassName ?? "w-full"}`}>
        <span className="truncate">{displayLabel}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground opacity-50" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 min-w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto">
        <DropdownMenuCheckboxItem checked={allChecked} onCheckedChange={toggleAll} onSelect={(e) => e.preventDefault()} className="text-[13px] font-medium">
          Select all
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {options.map((opt) => (
          <DropdownMenuCheckboxItem
            key={opt.value}
            checked={selected.includes(opt.value)}
            onCheckedChange={() => toggleOne(opt.value)}
            onSelect={(e) => e.preventDefault()}
            className="text-[13px]"
          >
            {opt.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const tierColors: Record<string, { bg: string; color: string }> = {
  company: { bg: "#f5e6d3", color: "#7a3010" },
  department: { bg: "#d6e8d6", color: "#1a5c1a" },
  individual: { bg: "#d3e4f5", color: "#0a3d6b" }
};

function TierBadge({ tier }: { tier: string }) {
  const c = tierColors[tier] || { bg: "#eee", color: "#333" };
  const label = tier === "individual" ? "Indiv" : tier === "department" ? "Dept" : "Co";
  return <span style={{ fontSize: "9px", padding: "1px 5px", borderRadius: "99px", background: c.bg, color: c.color, fontWeight: 700, fontFamily: "var(--mono)", whiteSpace: "nowrap" }}>{label}</span>;
}

function GoalScopeTags({ location, department }: { location?: string; department?: string }) {
  if (!location && !department) return null;
  const tagStyle: React.CSSProperties = { fontSize: "9px", padding: "1px 5px", borderRadius: "99px", background: "#e9e9e9", color: "#555", fontWeight: 600, fontFamily: "var(--mono)", whiteSpace: "nowrap", marginLeft: "4px" };
  return (
    <>
      {location && <span style={tagStyle}>{location}</span>}
      {department && <span style={tagStyle}>{department}</span>}
    </>
  );
}

// Sentinel for the "all locations / all departments" Select option (Radix forbids empty values).
const GOAL_ALL = "__all__";

function DrawerField({ label, required, htmlFor, className, children }: {
  label: string;
  required?: boolean;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`grid gap-1.5 ${className ?? ""}`}>
      <Label htmlFor={htmlFor} className="text-[12px] font-medium text-muted-foreground">
        {label}{required ? <span className="text-primary"> *</span> : null}
      </Label>
      {children}
    </div>
  );
}

function GoalEditor({ goal, actuals, periodLabel, isAdmin, companyGoalAccess, allowedDepartments, allowedLocations, teamEmployees, onSave, onSaveTargetPair, onCancel }: { goal: Goal; actuals: ActualsByKey; periodLabel?: string; isAdmin?: boolean; companyGoalAccess?: boolean; allowedDepartments?: string[]; allowedLocations?: string[]; teamEmployees?: Employee[]; onSave: (goal: Goal) => Goal | null | void | Promise<Goal | null | void>; onSaveTargetPair: (goal: Goal, target: string, min: string) => void | Promise<void>; onCancel: () => void }) {
  const canManageCompany = isAdmin || companyGoalAccess;
  const isNew = goal.name === "";
  const [draft, setDraft] = useState(goal);
  // Only prefill with this period's own values. Prefilling with the bank default (goalValue/minValue,
  // often last quarter's numbers) made an unset period look set, and saving the drawer for any other
  // edit silently wrote those stale numbers into the period.
  const periodHasTargets = actuals[metaKey("target", goal)] != null || actuals[metaKey("min", goal)] != null;
  const [target, setTarget] = useState(actuals[metaKey("target", goal)] != null ? String(actuals[metaKey("target", goal)]) : "");
  const [min, setMin] = useState(actuals[metaKey("min", goal)] != null ? String(actuals[metaKey("min", goal)]) : "");
  const [weightVal, setWeightVal] = useState(goal.weight != null ? String(goal.weight) : "");

  // Required fields that must be explicitly chosen — blank ("" or "__unset__") on new goals
  const [tierVal, setTierVal] = useState<string>(isNew ? "" : goal.goalTier);
  const [locVal, setLocVal] = useState<string>(isNew ? "__unset__" : (goal.location ?? ""));
  const [deptVal, setDeptVal] = useState<string>(isNew ? "__unset__" : (goal.department ?? ""));
  // Individual goals can target either a position (role) or one specific employee
  const initAssignType = !isNew && goal.employeeName ? "employee" : "position";
  const [indivAssignType, setIndivAssignType] = useState<"position" | "employee">(initAssignType);
  const [roleVal, setRoleVal] = useState<string>(isNew ? "__unset__" : (goal.role ?? "__unset__"));
  const [empVal, setEmpVal] = useState<string>(isNew ? "__unset__" : (goal.employeeName ?? "__unset__"));
  const [lowerVal, setLowerVal] = useState<string>(isNew ? "" : String(goal.lowerBetter));
  const [cappedVal, setCappedVal] = useState<string>(isNew ? "" : goal.capped);
  const [periodVal, setPeriodVal] = useState<string>(isNew ? "" : (goal.periodType || "monthly"));

  const visibleDepartments = allowedDepartments?.length ? allowedDepartments : departments;
  const allLocations = ["Utah", "Georgia", "Remote"];
  const visibleLocations = allowedLocations?.length ? allowedLocations : allLocations;

  const isIndividual = tierVal === "individual";
  const isDepartment = tierVal === "department";

  // For individual goals: derive unique roles from team employees filtered by dept/location
  const filteredEmployees = (teamEmployees || []).filter((e) => {
    if (deptVal && deptVal !== "__unset__" && deptVal !== "" && e.department !== deptVal) return false;
    if (locVal && locVal !== "__unset__" && locVal !== "" && e.location !== locVal) return false;
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name));
  const rolesFromDept = deptVal && deptVal !== "__unset__" && deptVal !== "" ? (rolesByDepartment[deptVal] ?? []) : Object.values(rolesByDepartment).flat();
  const filteredRoles = [...new Set([...filteredEmployees.map((e) => e.role).filter(Boolean), ...rolesFromDept])].sort();

  const missing: string[] = [];
  if (!draft.name.trim()) missing.push("Goal Name");
  if (!tierVal) missing.push("Type");
  if (!isDepartment && locVal === "__unset__") missing.push("Location");
  if (deptVal === "__unset__") missing.push("Department");
  if (isIndividual && indivAssignType === "position" && roleVal === "__unset__") missing.push("Position");
  if (isIndividual && indivAssignType === "employee" && empVal === "__unset__") missing.push("Employee");
  if (!lowerVal) missing.push("Lower is Better");
  if (!cappedVal) missing.push("Capped");
  if (!periodVal) missing.push("Period Type");
  if (!weightVal || isNaN(Number(weightVal)) || Number(weightVal) <= 0) missing.push("Weight");
  const canSave = missing.length === 0;

  async function handleSave() {
    if (!canSave) return;
    const finalGoal: Goal = {
      ...draft,
      goalTier: tierVal as GoalTier,
      location: locVal === "" || locVal === GOAL_ALL ? undefined : locVal,
      department: deptVal === "" ? undefined : deptVal,
      employeeName: isIndividual && indivAssignType === "employee" && empVal !== "__unset__" ? empVal : undefined,
      role: isIndividual && indivAssignType === "position" && roleVal !== "__unset__" ? roleVal : undefined,
      lowerBetter: lowerVal === "true",
      capped: cappedVal as "yes" | "no",
      periodType: periodVal as "monthly" | "quarterly",
      weight: Number(weightVal) || undefined,
    };
    const savedGoal = await onSave(finalGoal);
    if (savedGoal === null) return;
    await onSaveTargetPair(savedGoal || finalGoal, target, min);
    onCancel(); // close the drawer on success
  }

  return (
    <>
      <SheetHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="grid gap-1">
            <SheetTitle>{isNew ? "New goal" : "Edit goal"}</SheetTitle>
            <SheetDescription>
              {isNew ? "Add a goal to the bank." : (draft.name || "Edit this goal’s details.")}
            </SheetDescription>
          </div>
          <SheetClose className="-mr-1 -mt-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
            <X className="size-4" />
            <span className="sr-only">Close</span>
          </SheetClose>
        </div>
      </SheetHeader>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        <div className="grid gap-4">
          <DrawerField label="Goal Name" required htmlFor="goal-name">
            <Input id="goal-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Monthly Revenue" />
          </DrawerField>

          <DrawerField label="Type" required>
            <Select value={tierVal || undefined} onValueChange={(v) => { setTierVal(v); setRoleVal("__unset__"); setEmpVal("__unset__"); }}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select type…" /></SelectTrigger>
              <SelectContent>
                {canManageCompany && <SelectItem value="company">Company</SelectItem>}
                <SelectItem value="department">Department</SelectItem>
                <SelectItem value="individual">Individual</SelectItem>
              </SelectContent>
            </Select>
          </DrawerField>

          <DrawerField label="Location" required>
            <Select value={locVal === "__unset__" ? undefined : (locVal === "" ? GOAL_ALL : locVal)} onValueChange={(v) => setLocVal(v === GOAL_ALL ? "" : v)}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select location…" /></SelectTrigger>
              <SelectContent>
                {!allowedLocations?.length && !isIndividual && <SelectItem value={GOAL_ALL}>All locations</SelectItem>}
                {visibleLocations.map((loc) => <SelectItem key={loc} value={loc}>{loc}</SelectItem>)}
              </SelectContent>
            </Select>
          </DrawerField>

          <DrawerField label="Department" required>
            <Select value={deptVal === "__unset__" ? undefined : (deptVal === "" ? GOAL_ALL : deptVal)} onValueChange={(v) => { setDeptVal(v === GOAL_ALL ? "" : v); setRoleVal("__unset__"); setEmpVal("__unset__"); }}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select department…" /></SelectTrigger>
              <SelectContent>
                {(isAdmin || (companyGoalAccess && tierVal === "company")) && !isIndividual && <SelectItem value={GOAL_ALL}>All departments</SelectItem>}
                {visibleDepartments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </DrawerField>

          {isIndividual ? (
            <DrawerField label="Assign to">
              <div className="flex rounded-md border border-input overflow-hidden text-sm">
                <button
                  type="button"
                  className={`flex-1 px-3 py-1.5 text-center transition-colors ${indivAssignType === "position" ? "bg-primary text-primary-foreground font-medium" : "bg-background text-muted-foreground hover:bg-accent"}`}
                  onClick={() => { setIndivAssignType("position"); setEmpVal("__unset__"); }}
                >
                  Position
                </button>
                <button
                  type="button"
                  className={`flex-1 px-3 py-1.5 text-center transition-colors ${indivAssignType === "employee" ? "bg-primary text-primary-foreground font-medium" : "bg-background text-muted-foreground hover:bg-accent"}`}
                  onClick={() => { setIndivAssignType("employee"); setRoleVal("__unset__"); }}
                >
                  Specific employee
                </button>
              </div>
            </DrawerField>
          ) : null}

          {isIndividual && indivAssignType === "position" ? (
            <DrawerField label="Position" required>
              <Select value={roleVal === "__unset__" ? undefined : roleVal} onValueChange={(v) => setRoleVal(v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select position…" /></SelectTrigger>
                <SelectContent>
                  {(filteredRoles.length > 0 ? filteredRoles : [...new Set((teamEmployees || []).map((e) => e.role).filter(Boolean))].sort()).map((r) => (
                    <SelectItem key={r} value={r}>{r}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </DrawerField>
          ) : null}

          {isIndividual && indivAssignType === "employee" ? (
            <DrawerField label="Employee" required>
              <Select value={empVal === "__unset__" ? undefined : empVal} onValueChange={(v) => setEmpVal(v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select employee…" /></SelectTrigger>
                <SelectContent>
                  {filteredEmployees.map((e) => (
                    <SelectItem key={e.name} value={e.name}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </DrawerField>
          ) : null}

          <DrawerField label="Period" required>
            <Select value={periodVal || undefined} onValueChange={(v) => setPeriodVal(v)}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select period…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">Monthly</SelectItem>
                <SelectItem value="quarterly">Quarterly</SelectItem>
              </SelectContent>
            </Select>
          </DrawerField>

          <div className="grid grid-cols-2 gap-3">
            <DrawerField label="Goal" htmlFor="goal-target">
              <Input id="goal-target" type="number" value={target} placeholder={goal.goalValue ? String(goal.goalValue) : undefined} onChange={(e) => setTarget(e.target.value)} />
            </DrawerField>
            <DrawerField label="Minimum" htmlFor="goal-min">
              <Input id="goal-min" type="number" value={min} placeholder={goal.minValue ? String(goal.minValue) : undefined} onChange={(e) => setMin(e.target.value)} />
            </DrawerField>
          </div>
          {!isNew && !periodHasTargets && periodLabel && (
            <p className="-mt-2 text-[12px] text-muted-foreground">
              No goal set for {periodLabel} yet.{goal.goalValue ? " Grey numbers are the bank defaults, shown for reference only." : ""}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <DrawerField label="Lower is better" required>
              <Select value={lowerVal || undefined} onValueChange={(v) => setLowerVal(v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="false">No</SelectItem>
                  <SelectItem value="true">Yes</SelectItem>
                </SelectContent>
              </Select>
            </DrawerField>
            <DrawerField label="Capped" required>
              <Select value={cappedVal || undefined} onValueChange={(v) => setCappedVal(v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="no">No</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                </SelectContent>
              </Select>
            </DrawerField>
          </div>

          {cappedVal === "yes" && (
            <DrawerField label="Cap %" htmlFor="goal-cap">
              <Input id="goal-cap" type="number" value={draft.capPct} onChange={(e) => setDraft({ ...draft, capPct: Number(e.target.value) })} />
            </DrawerField>
          )}

          <DrawerField label="Weight %" required htmlFor="goal-weight">
            <Input id="goal-weight" type="number" min="0" max="100" step="0.1" value={weightVal} onChange={(e) => setWeightVal(e.target.value)} placeholder="e.g. 25" />
          </DrawerField>

          {!isNew && (
            <div style={{ paddingTop: "8px", borderTop: "1px solid #e2ddd8", display: "flex", flexDirection: "column", gap: "3px" }}>
              <p style={{ margin: 0, fontSize: "11px", color: "#6b6560", fontFamily: "monospace" }}>
                <span style={{ fontWeight: 600 }}>Created by:</span>{" "}
                {goal.createdBy
                  ? <>
                      {goal.createdBy}
                      {goal.createdAt && <> &middot; {new Date(goal.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</>}
                    </>
                  : <span style={{ color: "#aaa" }}>not recorded</span>
                }
              </p>
              <p style={{ margin: 0, fontSize: "11px", color: "#6b6560", fontFamily: "monospace" }}>
                <span style={{ fontWeight: 600 }}>Last updated:</span>{" "}
                {goal.updatedAt
                  ? new Date(goal.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
                  : <span style={{ color: "#aaa" }}>not recorded</span>
                }
              </p>
            </div>
          )}
        </div>
      </div>

      <SheetFooter>
        {!canSave && missing.length > 0 && (
          <p className="mr-auto text-[11.5px] text-muted-foreground sm:self-center">Required: {missing.join(", ")}</p>
        )}
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        <Button onClick={handleSave} disabled={!canSave} title={!canSave ? `Complete required fields: ${missing.join(", ")}` : undefined}>
          {isNew ? "Create goal" : "Save changes"}
        </Button>
      </SheetFooter>
    </>
  );
}

function ScorecardsScreen(props: {
  selectedMonths: string[];
  months: string[];
  profile: ManagerProfile | null;
  rippling: Record<string, Employee[]>;
  allEmployees: Employee[];
  scorecards: Scorecard[];
  allGoals: Goal[];
  allActuals: Record<string, ActualsByKey>;
  goalAssignments: GoalAssignment[];
  employeeScorecardSettings: EmployeeScorecardSettings[];
  onMonths: (months: string[]) => void;
  onSubmitScorecard: (scorecard: Scorecard) => void;
  onDeleteGoal: (value: { scorecardId: string; goalName: string }) => void;
  onApproveScorecard: (scorecardId: string) => void;
  onReturnScorecard: (scorecardId: string, note: string) => void;
  onScorecardSettingsChange: (employeeName: string, periodType: "monthly" | "quarterly", patch: { excludedGoalIds: string[]; addedGoalIds: string[]; weightOverrides: Record<string, number> }) => void;
  onSaveGoal: (goal: Goal) => Promise<Goal | null>;
  onSaveTargetPair: (goal: Goal, period: string, target: string, min: string) => void;
  onSaveProrate: (employeeName: string, isoMonth: string, day: number | null, periodType?: "monthly" | "quarterly") => void;
  // Admin-only manual department/manager corrections (see saveEmployeeOverride).
  employeeOverrides?: EmployeeOverride[];
  manualEmployees?: Record<string, Employee[]>;
  managerOptions?: { id: string; label: string }[];
  onSaveEmployeeOverride?: (employeeName: string, isoMonth: string, patch: { department?: string; managerId?: string }) => void;
  onClearEmployeeOverride?: (employeeName: string) => void;
  isAdmin?: boolean;
  companyGoalAccess?: boolean;
  allowedDepartments?: string[];
  allowedLocations?: string[];
  reopenableEmployeeNames?: Set<string>;
  currentUserEmail: string;
  currentUserProfileId?: string;
  reviewChainIds?: Set<string>;
  // Display name of the current user's own supervisor — who a scorecard routes to for review.
  reviewerName?: string;
  employeePeriodTypes?: Record<string, "monthly" | "quarterly">;
  onDeactivateEmployee?: (employeeName: string, isoMonth: string, mode: "month" | "from" | "reactivate") => void;
  // Set by a "Go to scorecard" to-do link — scrolls to and auto-expands this employee's card.
  focusEmployeeKey?: string | null;
  focusPeriodType?: "monthly" | "quarterly";
  focusNonce?: number;
}) {
  const [filterEmployees, setFilterEmployees] = useState<string[]>([]);
  const [filterDepts, setFilterDepts] = useState<string[]>([]);
  const [filterLocations, setFilterLocations] = useState<string[]>([]);
  const [globalPeriodType, setGlobalPeriodType] = useState<"monthly" | "quarterly">("monthly");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [hideIneligible, setHideIneligible] = useState(false);
  const [directReportsOnly, setDirectReportsOnly] = useState(false);
  const [viewMode, setViewMode] = useState<"cards" | "progress">("cards");
  const [progressStatusFilter, setProgressStatusFilter] = useState<ScorecardCompletionStatus[]>([]);
  const [cardOpenOverride, setCardOpenOverride] = useState<boolean | undefined>(undefined);
  const [cardOpenNonce, setCardOpenNonce] = useState(0);

  // Deep-link from a "Go to scorecard" to-do: switch to the right period type/view, then
  // scroll to the target employee's card once it's rendered (double rAF — one to let the
  // period/view state above commit, one to let the resulting card list paint).
  useEffect(() => {
    if (props.focusNonce == null || !props.focusEmployeeKey) return;
    if (props.focusPeriodType) setGlobalPeriodType(props.focusPeriodType);
    setViewMode("cards");
    const targetKey = props.focusEmployeeKey;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        document.getElementById(`scorecard-card-${targetKey}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focusNonce]);

  // Single-month mode = exactly one month selected → live draft cards
  // Multi/all mode = 0 or 2+ months → live draft cards per month, grouped by month
  const singleMonthMode = props.selectedMonths.length === 1;
  // The viewer's own names as they appear in Rippling's Manager column — to tell whether they're
  // a team member's direct manager when submitting.
  const currentUserNames = [props.profile?.linkedEmployeeName, ...(props.profile?.linkedNameAliases || [])].filter((n): n is string => !!n);
  const selectedMonth = singleMonthMode ? props.selectedMonths[0] : "";
  const periodLabel = globalPeriodType === "quarterly" ? quarterKeyForMonth(selectedMonth) : formatMonthLabel(selectedMonth);

  // Deduplicated latest employees — fallback when selected month has no Rippling upload
  const latestEmployees = useMemo(() => {
    const periods = Object.keys(props.rippling).sort().reverse();
    const seen = new Set<string>();
    const result: Employee[] = [];
    for (const period of periods) {
      for (const emp of props.rippling[period] || []) {
        // Standing in for a later month, so any held-back mid-month change now applies.
        if (!seen.has(emp.name)) { seen.add(emp.name); result.push(unlockMonthStartProfile(emp)); }
      }
    }
    return result;
  }, [props.rippling]);

  // People entered by hand for a period join that period's list; a Rippling row for them wins.
  function withManualEmployees(isoMonth: string, employees: Employee[]): Employee[] {
    const manual = manualEmployeesForPeriod(props.manualEmployees, isoMonth).filter((m) => !employees.some((e) => e.name === m.name));
    return manual.length ? [...employees, ...manual] : employees;
  }

  // Use selected month's data if available, otherwise fall back to latest employees
  const monthRaw = singleMonthMode ? (props.rippling[selectedMonth] || []) : [];
  // The fallback rows come from an earlier upload, so apply overrides as of the month shown.
  const monthEmployees = withManualEmployees(selectedMonth, monthRaw.length > 0 ? monthRaw : (singleMonthMode ? applyEmployeeOverrides(selectedMonth, latestEmployees, props.employeeOverrides) : []));
  const teamEmployees = scopedEmployeesForProfile(monthEmployees, props.profile, props.allEmployees);

  // Earnings (hours + gross pay) come from the upload tagged to the same month being scored.
  // payrollAvailable = false for current/future months that have no upload yet.
  const earningsUpload = props.rippling[selectedMonth] || [];
  const payrollAvailable = earningsUpload.length > 0;
  function overrideControlsFor(employeeName: string, isoMonth: string) {
    if (!props.isAdmin || !props.onSaveEmployeeOverride) return undefined;
    // Manually entered people are edited from Build Scorecard on the Users page, not as Rippling corrections.
    if (manualEmployeesForPeriod(props.manualEmployees, isoMonth).some((e) => e.name === employeeName) && !(props.rippling[isoMonth] || []).some((e) => e.name === employeeName)) return undefined;
    return {
      managerOptions: props.managerOptions || [],
      override: props.employeeOverrides?.find((o) => o.employeeName === employeeName),
      onSave: (patch: { department?: string; managerId?: string }) => props.onSaveEmployeeOverride!(employeeName, isoMonth, patch),
      onClear: () => props.onClearEmployeeOverride?.(employeeName),
    };
  }
  function withActualEarnings(emp: Employee): Employee {
    if (emp.manual) return emp; // pay and hours were entered for the period
    const src = earningsUpload.find((e) => e.name === emp.name);
    // Always override — if no upload for this month, earnings become undefined
    // so buildScorecard's payrollAvailable=false gate can enforce zero.
    return { ...emp, grossEarnings: src?.grossEarnings, hoursWorked: src?.hoursWorked };
  }
  const periodActuals = {
    ...(props.allActuals[periodLabel] || {}),
    ...(props.allActuals[quarterKeyForMonth(selectedMonth)] || {}),
  };

  // Latest employees scoped to profile — used for multi-month mode filters
  const multiMonthTeam = scopedEmployeesForProfile(latestEmployees, props.profile, props.allEmployees);

  // Who someone reports to for a period. Quarterly views list the team from the quarter's first
  // month, but use the latest upload in the quarter for reporting lines, so a manager change
  // during the quarter (e.g. Lauren Cox moving to Braden in September) counts for that quarter.
  function reportingRowFor(name: string, isoMonth: string): Employee | undefined {
    if (globalPeriodType !== "quarterly" || !/^\d{4}-\d{2}$/.test(isoMonth)) return undefined;
    return latestRowInQuarter(props.rippling, name, quarterToIsoMonth(quarterKeyForMonth(isoMonth)));
  }

  // "Direct reports only" is offered to anyone whose team spans more than one level.
  const isDirectReport = (e: Employee, isoMonth: string = selectedMonth) =>
    isDirectReportOf(reportingRowFor(e.name, isoMonth) ?? e, props.profile?.id, currentUserNames);
  const visibleTeam = singleMonthMode ? teamEmployees : multiMonthTeam;
  const hasMultipleLevels = visibleTeam.some((e) => isDirectReport(e)) && visibleTeam.some((e) => !isDirectReport(e) && e.name !== props.profile?.linkedEmployeeName);
  const directOnly = directReportsOnly && hasMultipleLevels;

  // Filter options from team employees (single) or latest scoped team (multi/all)
  const teamDepts = singleMonthMode
    ? Array.from(new Set(teamEmployees.map((e) => e.department).filter(Boolean))).sort()
    : Array.from(new Set(multiMonthTeam.map((e) => e.department).filter(Boolean))).sort();
  const teamLocations = singleMonthMode
    ? Array.from(new Set(teamEmployees.map((e) => e.location).filter(Boolean))).sort()
    : Array.from(new Set(multiMonthTeam.map((e) => e.location).filter(Boolean))).sort();
  const showDeptFilter = teamDepts.length > 1;
  const showLocationFilter = teamLocations.length > 1;

  function goalsForEmployee(employee: Employee, actuals: Record<string, number | null> = periodActuals, month: string = selectedMonth): Goal[] {
    return employeeGoalsForPeriod(employee, props.allGoals, props.goalAssignments, actuals, month);
  }

  // Which tab someone's scorecard lives on: an explicit period type wins; everyone else is
  // monthly-only. Manually edited employees stay visible even without goals, so the edit can be undone.
  function onCurrentPeriodTab(e: Employee, goals: Goal[]): boolean {
    const forcedPeriod = props.employeePeriodTypes?.[e.name];
    if (forcedPeriod) return forcedPeriod === globalPeriodType;
    if (globalPeriodType === "quarterly") return false;
    return goals.some((g) => g.periodType !== "quarterly") || !!e.uploaded || !!e.manual;
  }

  // A submitted scorecard (anything but returned) renders as a normal card with no hours lock,
  // so "Hide ineligible" must not hide it — hours can drop under the minimum after approval.
  function hasSubmittedScorecard(employeeName: string, label: string): boolean {
    return props.scorecards.some((s) => s.employeeName === employeeName && s.scorecardMonth === label && s.reviewStatus !== "returned");
  }

  const sortedTeam = [...teamEmployees].sort((a, b) => a.name.localeCompare(b.name));
  const filteredEmployees = sortedTeam.filter((e) => {
    if (filterEmployees.length > 0 && !filterEmployees.includes(e.name)) return false;
    if (filterDepts.length > 0 && !filterDepts.includes(e.department)) return false;
    if (filterLocations.length > 0 && !filterLocations.includes(e.location)) return false;
    if (singleMonthMode && isDeactivatedForMonth(props.allActuals, e.name, selectedMonth)) return false;
    // A manual entry after an old last day (e.g. a rehire) keeps them visible.
    if (singleMonthMode && leftBeforeMonth(props.allActuals, e.name, selectedMonth) && lastDayStillApplies(e, employeeLastDay(props.allActuals, e.name)!)) return false;
    if (hideIneligible && !hasSubmittedScorecard(e.name, periodLabel) && isBelowMinHours(scorecardHours(withActualEarnings(e), props.allActuals[formatMonthLabel(selectedMonth)]))) return false;
    if (directOnly && !isDirectReport(e)) return false;
    if (hideCompleted) {
      const sc = props.scorecards.find((s) => s.employeeName === e.name && s.scorecardMonth === periodLabel);
      if (sc && (sc.reviewStatus === "approved" || !sc.reviewStatus)) return false;
    }
    return onCurrentPeriodTab(e, goalsForEmployee(e));
  });

  // Employees deactivated for the selected month — shown separately with a Reactivate option
  const deactivatedEmployees = singleMonthMode
    ? sortedTeam.filter((e) => isDeactivatedForMonth(props.allActuals, e.name, selectedMonth))
    : [];

  const noRippling = singleMonthMode && latestEmployees.length === 0;

  const employeeOptions = singleMonthMode
    ? sortedTeam.filter((e) =>
        (!directOnly || isDirectReport(e)) &&
        (filterLocations.length === 0 || filterLocations.includes(e.location)) &&
        (filterDepts.length === 0 || filterDepts.includes(e.department))
      ).map((e) => e.name)
    : [...multiMonthTeam]
        .filter((e) =>
          (!directOnly || isDirectReport(e)) &&
          (filterDepts.length === 0 || filterDepts.includes(e.department)) &&
          (filterLocations.length === 0 || filterLocations.includes(e.location))
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => e.name);

  // Limit month picker to 12 months back through last completed month (no current or future months)
  const relevantMonths = (() => {
    const now = new Date();
    const cur = now.getFullYear() * 12 + now.getMonth(); // months since year 0
    return props.months.filter((m) => {
      if (!/^\d{4}-\d{2}$/.test(m)) return false;
      const [y, mo] = m.split("-").map(Number);
      const val = y * 12 + (mo - 1);
      return val >= cur - 12 && val <= cur + 3;
    });
  })();

  // In quarterly mode, derive unique quarters from relevantMonths (ordered newest-first).
  // Each quarter is represented by its first ISO month (what selectedMonths stores).
  const relevantQuarters: string[] = (() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const m of [...relevantMonths].sort().reverse()) {
      const firstOfQ = quarterToIsoMonth(quarterKeyForMonth(m));
      if (!seen.has(firstOfQ)) { seen.add(firstOfQ); result.push(firstOfQ); }
    }
    return result;
  })();

  // Display periods for multi-period mode (each quarter is its first ISO month, like selectedMonths):
  //   "All months/quarters" (0 selected) → only periods with rippling data, submitted scorecards, or a
  //   finished month still awaiting its Rippling upload (avoid showing 36 empty months)
  //   Specific periods selected → exactly those, descending
  const isQuarterly = globalPeriodType === "quarterly";
  const periodLabelFor = (isoMonth: string) => (isQuarterly ? quarterKeyForMonth(isoMonth) : formatMonthLabel(isoMonth));
  const awaitingUpload = new Set(monthsAwaitingUpload(Object.keys(props.rippling).filter((m) => (props.rippling[m]?.length ?? 0) > 0)));
  const displayMonths = !singleMonthMode
    ? (props.selectedMonths.length === 0
        ? Array.from(new Set(props.months
            .filter((m) =>
              /^\d{4}-\d{2}$/.test(m) &&
              ((props.rippling[m]?.length ?? 0) > 0 || awaitingUpload.has(m) || props.scorecards.some((sc) => sc.scorecardMonth === periodLabelFor(m)))
            )
            .map((m) => (isQuarterly ? quarterToIsoMonth(quarterKeyForMonth(m)) : m))))
            .sort().reverse()
        : [...props.selectedMonths].sort().reverse()
      )
    : [];

  const periodPickerLabel = props.selectedMonths.length === 0
    ? globalPeriodType === "quarterly" ? "All quarters" : "All months"
    : props.selectedMonths.length === 1
      ? globalPeriodType === "quarterly"
        ? quarterKeyForMonth(props.selectedMonths[0])
        : formatMonthLabel(props.selectedMonths[0])
      : globalPeriodType === "quarterly"
        ? `${props.selectedMonths.length} quarters selected`
        : `${props.selectedMonths.length} months selected`;

  return (
    <div className="screen active">
      <section style={{ background: "transparent", border: "none", boxShadow: "none", padding: 0, marginBottom: 8 }}>
        <Tabs value={viewMode} onValueChange={(v) => setViewMode(v as "cards" | "progress")}>
          <TabsList className="h-8">
            <TabsTrigger value="cards" className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground">Cards</TabsTrigger>
            <TabsTrigger value="progress" data-testid="scorecard-progress-view" className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground">Progress</TabsTrigger>
          </TabsList>
        </Tabs>
      </section>
      <section style={{ padding: 0 }} className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 p-2.5">
          <Tabs value={globalPeriodType} onValueChange={(v) => {
            setGlobalPeriodType(v as "monthly" | "quarterly");
            props.onMonths([]);
            setFilterEmployees([]);
          }}>
            <TabsList className="h-8">
              <TabsTrigger value="monthly" className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground">Monthly</TabsTrigger>
              <TabsTrigger value="quarterly" className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground">Quarterly</TabsTrigger>
            </TabsList>
          </Tabs>

          <DropdownMenu>
            <DropdownMenuTrigger className="flex h-8 w-auto min-w-[9rem] items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-[12px] text-foreground shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:border-ring">
              <span className="truncate">{periodPickerLabel}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground opacity-50" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[320px] overflow-y-auto">
              <DropdownMenuCheckboxItem
                checked={props.selectedMonths.length === 0}
                onCheckedChange={() => { props.onMonths([]); setFilterEmployees([]); }}
                onSelect={(e) => e.preventDefault()}
                className="text-[13px] font-medium"
              >{globalPeriodType === "quarterly" ? "All quarters" : "All months"}</DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              {globalPeriodType === "quarterly"
                ? relevantQuarters.map((firstMonth) => {
                    const qLabel = quarterKeyForMonth(firstMonth);
                    const isChecked = props.selectedMonths.includes(firstMonth);
                    return (
                      <DropdownMenuCheckboxItem
                        key={firstMonth}
                        checked={isChecked}
                        onCheckedChange={(checked) => {
                          const next = checked
                            ? [...props.selectedMonths, firstMonth].sort().reverse()
                            : props.selectedMonths.filter((x) => x !== firstMonth);
                          props.onMonths(next);
                          setFilterEmployees([]);
                        }}
                        onSelect={(e) => e.preventDefault()}
                        className="text-[13px]"
                      >{qLabel}</DropdownMenuCheckboxItem>
                    );
                  })
                : relevantMonths.map((m) => (
                    <DropdownMenuCheckboxItem
                      key={m}
                      checked={props.selectedMonths.includes(m)}
                      onCheckedChange={(checked) => {
                        const next = checked
                          ? [...props.selectedMonths, m].sort().reverse()
                          : props.selectedMonths.filter((x) => x !== m);
                        props.onMonths(next);
                        setFilterEmployees([]);
                      }}
                      onSelect={(e) => e.preventDefault()}
                      className="text-[13px]"
                    >{formatMonthLabel(m)}</DropdownMenuCheckboxItem>
                  ))
              }
            </DropdownMenuContent>
          </DropdownMenu>

          <Separator orientation="vertical" className="mx-0.5 hidden h-5 sm:block" />

          {showLocationFilter && (
            <MultiSelectDropdown
              label="All locations"
              emptyLabel="All locations"
              triggerClassName="w-auto min-w-[8rem]"
              options={teamLocations.map((l) => ({ value: l, label: l }))}
              selected={filterLocations}
              onChange={(v) => { setFilterLocations(v); setFilterEmployees([]); }}
            />
          )}
          {showDeptFilter && (
            <MultiSelectDropdown
              label="All departments"
              emptyLabel="All departments"
              triggerClassName="w-auto min-w-[8rem]"
              options={teamDepts.map((d) => ({ value: d, label: d }))}
              selected={filterDepts}
              onChange={(v) => { setFilterDepts(v); setFilterEmployees([]); }}
            />
          )}
          <MultiSelectDropdown
            label="All employees"
            emptyLabel="All employees"
            triggerClassName="w-auto min-w-[9rem]"
            options={employeeOptions.map((name) => ({ value: name, label: name }))}
            selected={filterEmployees}
            onChange={setFilterEmployees}
          />
          {viewMode === "progress" && (
            <MultiSelectDropdown
              label="All statuses"
              emptyLabel="All statuses"
              triggerClassName="w-auto min-w-[10rem]"
              options={PROGRESS_STATUS_ORDER.map((s) => ({ value: s, label: PROGRESS_STATUS_BADGE[s].label }))}
              selected={progressStatusFilter}
              onChange={(v) => setProgressStatusFilter(v as ScorecardCompletionStatus[])}
            />
          )}
          {/* The checkboxes sit together on their own line, left-aligned under the filters. */}
          <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-2 px-0.5">
            <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-muted-foreground" title="Hides scorecards that are Approved or Submitted with no reviewer — i.e. already finalized">
              <Checkbox checked={hideCompleted} onCheckedChange={(v) => setHideCompleted(v === true)} />
              Hide completed
            </label>
            <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-muted-foreground" title={`Hides scorecards for team members who worked under ${MIN_HOURS_FOR_SCORECARD} hours in the period`}>
              <Checkbox checked={hideIneligible} onCheckedChange={(v) => setHideIneligible(v === true)} />
              Hide ineligible (&lt;{MIN_HOURS_FOR_SCORECARD} hrs)
            </label>
            {hasMultipleLevels && (
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-muted-foreground" title="Shows only team members who report directly to you">
                <Checkbox checked={directReportsOnly} onCheckedChange={(v) => setDirectReportsOnly(v === true)} />
                Direct reports only
              </label>
            )}
          </div>
        </div>
      </section>

      {viewMode === "progress" ? (
        singleMonthMode ? (
          <ScorecardProgressTable
            employees={filteredEmployees}
            periodLabel={periodLabel}
            isoMonth={selectedMonth}
            periodType={globalPeriodType}
            scorecards={props.scorecards}
            allGoals={props.allGoals}
            goalAssignments={props.goalAssignments}
            periodActuals={periodActuals}
            employeeScorecardSettings={props.employeeScorecardSettings}
            hideCompleted={hideCompleted}
            statusFilter={progressStatusFilter}
          />
        ) : (
          <div className="no-goals-msg" style={{ display: "block" }}>
            Select a single {globalPeriodType === "quarterly" ? "quarter" : "month"} above to see completion progress.
          </div>
        )
      ) : singleMonthMode ? (
        <section style={{ background: "transparent", border: "none", boxShadow: "none", padding: 0 }}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-0.5 pb-3 pt-1">
            <h2 className="text-[13px] font-semibold text-foreground">{filteredEmployees.length} team member{filteredEmployees.length !== 1 ? "s" : ""}</h2>
            <span className="text-[12px] text-muted-foreground">
              {filterEmployees.length === 1
                ? filterEmployees[0]
                : [
                    filterLocations.length > 0 && filterLocations.length < teamLocations.length ? filterLocations.join(", ") : "",
                    filterDepts.length > 0 && filterDepts.length < teamDepts.length ? filterDepts.join(", ") : "",
                  ].filter(Boolean).join(" · ") || periodLabel}
            </span>
            <div className="ml-auto flex gap-1">
              <button className="text-[11px] text-muted-foreground hover:text-foreground transition-colors" onClick={() => { setCardOpenOverride(true); setCardOpenNonce((n) => n + 1); }}>Open all</button>
              <span className="text-[11px] text-muted-foreground">·</span>
              <button className="text-[11px] text-muted-foreground hover:text-foreground transition-colors" onClick={() => { setCardOpenOverride(false); setCardOpenNonce((n) => n + 1); }}>Close all</button>
            </div>
          </div>
          <div className="scorecard-list" style={{ padding: 0 }}>
            {noRippling && (
              <div className="no-goals-msg" style={{ display: "block" }}>No employee data available. Upload a Rippling CSV first.</div>
            )}
            {filteredEmployees.map((emp, empIdx) => {
              const submitted = props.scorecards.find((sc) => sc.employeeName === emp.name && sc.scorecardMonth === periodLabel);
              return (
                <div key={emp.id || emp.name} id={`scorecard-card-${emp.id || emp.name}`} className="relative group/card">
                  {props.onDeactivateEmployee && (
                    <div className="absolute right-2 top-2 z-20 opacity-0 group-hover/card:opacity-100 transition-opacity">
                      <DropdownMenu>
                        <DropdownMenuTrigger className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent data-[state=open]:text-foreground">
                          <MoreHorizontal className="size-3.5" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Deactivate scorecard</DropdownMenuLabel>
                          <DropdownMenuItem onSelect={() => props.onDeactivateEmployee!(emp.name, selectedMonth, "month")}>
                            For {periodLabel} only
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => props.onDeactivateEmployee!(emp.name, selectedMonth, "from")}>
                            From {periodLabel} forward
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                  <LiveScorecardCard
                    employee={withActualEarnings(emp)}
                    isoMonth={selectedMonth}
                    month={periodLabel}
                    payrollAvailable={payrollAvailable || !!emp.manual}
                    baseGoals={goalsForEmployee(emp)}
                    allGoals={props.allGoals}
                    periodActuals={periodActuals}
                    allRippling={props.rippling}
                    submittedScorecard={submitted}
                    globalPeriodType={globalPeriodType}
                    forcePeriodType={props.employeePeriodTypes?.[emp.name]}
                    empSettings={props.employeeScorecardSettings.filter((s) => s.employeeName === emp.name)}
                    onSettingsChange={(pt, patch) => props.onScorecardSettingsChange(emp.name, pt, patch)}
                    onSubmit={props.onSubmitScorecard}
                    onDeleteGoal={props.onDeleteGoal}
                    onApprove={props.onApproveScorecard}
                    onReturn={props.onReturnScorecard}
                    onSaveGoal={props.onSaveGoal}
                    onSaveTargetPair={props.onSaveTargetPair}
                    onSaveProrate={props.onSaveProrate}
                    overrideControls={overrideControlsFor(emp.name, selectedMonth)}
                    teamEmployees={teamEmployees}
                    isAdmin={props.isAdmin}
                    companyGoalAccess={props.companyGoalAccess}
                    allowedDepartments={props.allowedDepartments}
                    allowedLocations={props.allowedLocations}
                    reopenableEmployeeNames={props.reopenableEmployeeNames}
                    currentUserEmail={props.currentUserEmail}
                    currentUserProfileId={props.currentUserProfileId}
                    reviewChainIds={props.reviewChainIds}
                    reviewerName={props.reviewerName}
                    isDirectReport={isDirectReport(emp)}
                    autoOpen={!!props.focusEmployeeKey && props.focusEmployeeKey === (emp.id || emp.name)}
                    autoOpenNonce={props.focusNonce}
                    openOverride={cardOpenOverride}
                    openOverrideNonce={cardOpenNonce}
                    openOverrideIndex={empIdx}
                  />
                </div>
              );
            })}
            {!noRippling && filteredEmployees.length === 0 && deactivatedEmployees.length === 0 && (
              <div className="no-goals-msg" style={{ display: "block" }}>No employees match the current filter.</div>
            )}
            {deactivatedEmployees.length > 0 && (
              <div className="mt-3 flex flex-col gap-1.5">
                <p className="px-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Deactivated for {periodLabel} ({deactivatedEmployees.length})
                </p>
                {deactivatedEmployees.map((emp) => (
                  <div key={emp.name} className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-2.5">
                    <span className="text-[13px] text-muted-foreground">{emp.name}</span>
                    {props.onDeactivateEmployee && (
                      <Button size="sm" variant="outline" className="h-7 text-[12px]" onClick={() => props.onDeactivateEmployee!(emp.name, selectedMonth, "reactivate")}>
                        Reactivate
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section style={{ background: "transparent", border: "none", boxShadow: "none", padding: 0 }}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-0.5 pb-3 pt-1">
            <h2 className="text-[13px] font-semibold text-foreground">{displayMonths.length} {isQuarterly ? "quarter" : "month"}{displayMonths.length !== 1 ? "s" : ""}</h2>
            <span className="text-[12px] text-muted-foreground">
              {filterEmployees.length === 1
                ? filterEmployees[0]
                : [
                    filterLocations.length > 0 && filterLocations.length < teamLocations.length ? filterLocations.join(", ") : "",
                    filterDepts.length > 0 && filterDepts.length < teamDepts.length ? filterDepts.join(", ") : "",
                  ].filter(Boolean).join(" · ") || periodPickerLabel.toLowerCase()}
            </span>
          </div>
          <div className="scorecard-list" style={{ padding: 0 }}>
            {displayMonths.length === 0 ? (
              <div className="no-goals-msg" style={{ display: "block" }}>No data available. Upload a Rippling CSV to get started.</div>
            ) : displayMonths.map((m) => {
              const mLabel = periodLabelFor(m);
              const mActuals = {
                ...(props.allActuals[mLabel] || {}),
                ...(props.allActuals[quarterKeyForMonth(m)] || {}),
              };
              const mRaw = withManualEmployees(m, (props.rippling[m]?.length ?? 0) > 0 ? props.rippling[m] : applyEmployeeOverrides(m, latestEmployees, props.employeeOverrides));
              const mTeam = scopedEmployeesForProfile(mRaw, props.profile, props.allEmployees);
              const mFiltered = mTeam
                .filter((e) => {
                  if (filterEmployees.length > 0 && !filterEmployees.includes(e.name)) return false;
                  if (filterDepts.length > 0 && !filterDepts.includes(e.department)) return false;
                  if (filterLocations.length > 0 && !filterLocations.includes(e.location)) return false;
                  if (leftBeforeMonth(props.allActuals, e.name, m) && lastDayStillApplies(e, employeeLastDay(props.allActuals, e.name)!)) return false;
                  if (hideIneligible && !hasSubmittedScorecard(e.name, mLabel) && isBelowMinHours(scorecardHours({ name: e.name, isManager: e.isManager, hoursWorked: e.manual ? e.hoursWorked : (props.rippling[m] || []).find((r) => r.name === e.name)?.hoursWorked }, props.allActuals[formatMonthLabel(m)]))) return false;
                  if (directOnly && !isDirectReport(e, m)) return false;
                  if (hideCompleted) {
                    const sc = props.scorecards.find((s) => s.employeeName === e.name && s.scorecardMonth === mLabel);
                    if (sc && (sc.reviewStatus === "approved" || !sc.reviewStatus)) return false;
                  }
                  return onCurrentPeriodTab(e, goalsForEmployee(e, mActuals, m));
                })
                .sort((a, b) => a.name.localeCompare(b.name));
              const mEarningsUpload = props.rippling[m] || [];
              const mPayrollAvailable = mEarningsUpload.length > 0;
              return (
                <div key={m} className="flex flex-col gap-2.5">
                  <div className="px-0.5 pb-0 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {mLabel}
                  </div>
                  {mFiltered.length === 0 ? (
                    <div className="no-goals-msg" style={{ display: "block" }}>No employees match the current filter.</div>
                  ) : mFiltered.map((emp) => {
                    const src = mEarningsUpload.find((e) => e.name === emp.name);
                    // Always override earnings — if no upload for this month, strip them to undefined
                    // so baseEarnings() can't fall back to annualPay/12 estimates.
                    const empWithEarnings = emp.manual ? emp : { ...emp, grossEarnings: src?.grossEarnings, hoursWorked: src?.hoursWorked };
                    const submitted = props.scorecards.find((sc) => sc.employeeName === emp.name && sc.scorecardMonth === mLabel);
                    return (
                      <LiveScorecardCard
                        key={`${m}-${emp.id || emp.name}`}
                        employee={empWithEarnings}
                        isoMonth={m}
                        month={mLabel}
                        payrollAvailable={mPayrollAvailable || !!emp.manual}
                        baseGoals={goalsForEmployee(emp, mActuals, m)}
                        allGoals={props.allGoals}
                        periodActuals={mActuals}
                        allRippling={props.rippling}
                        submittedScorecard={submitted}
                        globalPeriodType={globalPeriodType}
                        forcePeriodType={props.employeePeriodTypes?.[emp.name]}
                        empSettings={props.employeeScorecardSettings.filter((s) => s.employeeName === emp.name)}
                        onSettingsChange={(pt, patch) => props.onScorecardSettingsChange(emp.name, pt, patch)}
                        onSubmit={props.onSubmitScorecard}
                        onDeleteGoal={props.onDeleteGoal}
                        onApprove={props.onApproveScorecard}
                        onReturn={props.onReturnScorecard}
                        onSaveGoal={props.onSaveGoal}
                        onSaveTargetPair={props.onSaveTargetPair}
                        onSaveProrate={props.onSaveProrate}
                        overrideControls={overrideControlsFor(emp.name, m)}
                        teamEmployees={mTeam}
                        isAdmin={props.isAdmin}
                        companyGoalAccess={props.companyGoalAccess}
                        allowedDepartments={props.allowedDepartments}
                        allowedLocations={props.allowedLocations}
                        reopenableEmployeeNames={props.reopenableEmployeeNames}
                        currentUserEmail={props.currentUserEmail}
                        currentUserProfileId={props.currentUserProfileId}
                        reviewChainIds={props.reviewChainIds}
                        reviewerName={props.reviewerName}
                    isDirectReport={isDirectReport(emp, m)}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

const PROGRESS_STATUS_BADGE: Record<ScorecardCompletionStatus, { label: string; className?: string; style?: React.CSSProperties }> = {
  no_scorecard_required: { label: "Not eligible", className: "text-muted-foreground" },
  not_started: { label: "Not started" },
  in_progress: { label: "In progress", style: { background: "#FEF3C7", color: "#92400E", borderColor: "#FDE68A" } },
  ready: { label: "Ready to submit", style: { background: "#DBEAFE", color: "#1E40AF", borderColor: "#BFDBFE" } },
  pending_review: { label: "Pending Review", style: { background: "#F3E8FF", color: "#6B21A8", borderColor: "#E9D5FF" } },
  approved: { label: "Approved", style: { background: "#DCFCE7", color: "#166534", borderColor: "#BBF7D0" } },
  returned: { label: "Returned", style: { background: "#FEE2E2", color: "#991B1B", borderColor: "#FECACA" } },
};

const PROGRESS_STATUS_ORDER: ScorecardCompletionStatus[] = [
  "not_started", "in_progress", "ready", "pending_review", "approved", "returned", "no_scorecard_required"
];

function ProgressStatusBadge({ status }: { status: ScorecardCompletionStatus }) {
  const { label, className, style } = PROGRESS_STATUS_BADGE[status];
  return <Badge variant="secondary" className={`shrink-0 font-medium ${className || ""}`} style={style}>{label}</Badge>;
}

// Rollup view of scorecard completion across every employee in a manager's scope (any depth of
// their reporting tree, via scopedEmployeesForProfile) for the currently selected single period.
// Read-only — reuses computeScorecardCompletion (lib/scorecardCompletion.ts) instead of mounting
// a LiveScorecardCard per employee.
function ScorecardProgressTable({
  employees, periodLabel, isoMonth, periodType, scorecards, allGoals, goalAssignments, periodActuals, employeeScorecardSettings, hideCompleted, statusFilter
}: {
  employees: Employee[];
  periodLabel: string;
  isoMonth: string;
  periodType: "monthly" | "quarterly";
  scorecards: Scorecard[];
  allGoals: Goal[];
  goalAssignments: GoalAssignment[];
  periodActuals: ActualsByKey;
  employeeScorecardSettings: EmployeeScorecardSettings[];
  hideCompleted: boolean;
  statusFilter: ScorecardCompletionStatus[];
}) {
  const rows = useMemo(() => {
    return employees.map((employee) => {
      const submittedScorecard = scorecards.find((sc) => sc.employeeName === employee.name && sc.scorecardMonth === periodLabel);
      const completion = computeScorecardCompletion({
        employee, isoMonth, periodType, allGoals, goalAssignments, actuals: periodActuals, employeeScorecardSettings, submittedScorecard
      });
      return { employee, completion };
    });
  }, [employees, periodLabel, isoMonth, periodType, scorecards, allGoals, goalAssignments, periodActuals, employeeScorecardSettings]);

  const counts = rows.reduce((acc, r) => {
    acc[r.completion.status] = (acc[r.completion.status] || 0) + 1;
    return acc;
  }, {} as Record<ScorecardCompletionStatus, number>);

  // "Expected" excludes employees who fell below the minimum-hours threshold this period —
  // same population the Dashboard's Submitted KPI counts against.
  const eligibleCount = rows.length - (counts.no_scorecard_required || 0);
  const doneCount = (counts.approved || 0) + (counts.pending_review || 0) + (counts.returned || 0);
  const donePct = eligibleCount > 0 ? Math.round((doneCount / eligibleCount) * 100) : 0;

  const visibleRows = rows
    .filter((r) => !hideCompleted || (r.completion.status !== "approved" && r.completion.status !== "no_scorecard_required"))
    .filter((r) => statusFilter.length === 0 || statusFilter.includes(r.completion.status));

  // Grouped by immediate supervisor so a manager auditing a multi-level tree can see at a glance
  // which branch is behind, mirroring the month-grouping headers used in the Cards view above.
  const groups = useMemo(() => {
    const byManager = new Map<string, typeof visibleRows>();
    for (const row of visibleRows) {
      const key = row.employee.manager || "No manager on file";
      if (!byManager.has(key)) byManager.set(key, []);
      byManager.get(key)!.push(row);
    }
    return Array.from(byManager.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([manager, groupRows]) => [manager, [...groupRows].sort((a, b) => a.employee.name.localeCompare(b.employee.name))] as const);
  }, [visibleRows]);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiTile label="Submitted" value={`${doneCount}/${eligibleCount}`} sub={periodLabel}>
          <Progress value={donePct} className="mt-2.5" />
        </KpiTile>
        <KpiTile label="Not started" value={counts.not_started || 0} sub="no goals attached" />
        <KpiTile label="In progress" value={counts.in_progress || 0} sub="weights don't total 100%" />
        <KpiTile label="Ready to submit" value={counts.ready || 0} sub="100% weighted, unsubmitted" />
      </div>

      {groups.length === 0 ? (
        <div className="no-goals-msg" style={{ display: "block" }}>No employees match the current filter.</div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="overflow-x-auto">
            <Table className="text-[12px] min-w-[720px]">
              <TableHeader className="bg-muted/40 [&_th]:h-8 [&_th]:px-2.5 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
                <TableRow className="hover:bg-transparent">
                  <TableHead>Employee</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Weight</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_td]:px-2.5 [&_td]:py-2">
                {groups.map(([manager, groupRows]) => (
                  <React.Fragment key={manager}>
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={5} className="bg-muted/20 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Reports to {manager} ({groupRows.length})
                      </TableCell>
                    </TableRow>
                    {groupRows.map(({ employee, completion }) => (
                      <TableRow key={employee.id || employee.name}>
                        <TableCell className="font-medium text-foreground">{employee.name}</TableCell>
                        <TableCell className="text-muted-foreground">{employee.department}</TableCell>
                        <TableCell className="text-muted-foreground">{employee.location}</TableCell>
                        <TableCell><ProgressStatusBadge status={completion.status} /></TableCell>
                        <TableCell className="text-right tabular-nums">
                          {completion.goalCount === 0 ? <span className="text-[var(--text-faint)]">—</span> : `${completion.totalWeight}% / 100%`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </React.Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}

function GoalRowMenu({ goalName, currentWeight, onApplyWeight, onRemove }: {
  goalName: string;
  currentWeight: string;
  onApplyWeight: (weight: string) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [weight, setWeight] = useState(currentWeight);
  return (
    <DropdownMenu open={open} onOpenChange={(o) => { setOpen(o); if (o) setWeight(currentWeight); }}>
      <DropdownMenuTrigger
        aria-label="Goal options"
        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent data-[state=open]:text-foreground"
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
        <DropdownMenuLabel className="truncate">{goalName}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5">
          <Label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Weight %</Label>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { onApplyWeight(weight); setOpen(false); } }}
              className="h-7 w-20 text-[12px] tabular-nums"
            />
            <Button size="sm" className="h-7 text-[12px]" onClick={() => { onApplyWeight(weight); setOpen(false); }}>Apply</Button>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onRemove}>Remove goal</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LiveScorecardCard({
  employee, isoMonth, month, baseGoals, allGoals, periodActuals, allRippling, submittedScorecard, globalPeriodType, forcePeriodType, payrollAvailable, empSettings, onSettingsChange, onSubmit, onDeleteGoal, onApprove, onReturn, onSaveGoal, onSaveTargetPair, onSaveProrate, overrideControls, teamEmployees, isAdmin, companyGoalAccess, allowedDepartments, allowedLocations, reopenableEmployeeNames, currentUserEmail, currentUserProfileId, isDirectReport, reviewChainIds, reviewerName, autoOpen, autoOpenNonce, openOverride, openOverrideNonce,
  openOverrideIndex
}: {
  employee: Employee;
  isoMonth: string;
  month: string;
  baseGoals: Goal[];
  allGoals: Goal[];
  periodActuals: ActualsByKey;
  allRippling: Record<string, Employee[]>;
  submittedScorecard: Scorecard | undefined;
  globalPeriodType: "monthly" | "quarterly";
  forcePeriodType?: "monthly" | "quarterly";
  payrollAvailable?: boolean;
  empSettings: EmployeeScorecardSettings[];
  onSettingsChange: (periodType: "monthly" | "quarterly", patch: { excludedGoalIds: string[]; addedGoalIds: string[]; weightOverrides: Record<string, number> }) => void;
  onSubmit: (scorecard: Scorecard) => void;
  onDeleteGoal: (value: { scorecardId: string; goalName: string }) => void;
  onApprove: (scorecardId: string) => void;
  onReturn: (scorecardId: string, note: string) => void;
  onSaveGoal: (goal: Goal) => Promise<Goal | null>;
  onSaveTargetPair: (goal: Goal, period: string, target: string, min: string) => void;
  onSaveProrate: (employeeName: string, isoMonth: string, day: number | null, periodType?: "monthly" | "quarterly") => void;
  overrideControls?: {
    managerOptions: { id: string; label: string }[];
    override?: EmployeeOverride;
    onSave: (patch: { department?: string; managerId?: string }) => void;
    onClear: () => void;
  };
  teamEmployees: Employee[];
  isAdmin?: boolean;
  companyGoalAccess?: boolean;
  allowedDepartments?: string[];
  allowedLocations?: string[];
  reopenableEmployeeNames?: Set<string>;
  currentUserEmail: string;
  currentUserProfileId?: string;
  reviewChainIds?: Set<string>;
  reviewerName?: string;
  isDirectReport?: boolean; // whether the viewer is this team member's direct manager for the period
  autoOpen?: boolean;
  autoOpenNonce?: number;
  openOverride?: boolean;
  openOverrideNonce?: number;
  openOverrideIndex?: number;
}) {
  // --- helpers for computing goalIds from settings + baseGoals ---
  function baseIdsForPeriod(pt: "monthly" | "quarterly"): string[] {
    return baseGoals
      .filter((g) => (pt === "quarterly" ? g.periodType === "quarterly" : g.periodType !== "quarterly"))
      .map((g) => g.id);
  }

  function computeGoalIds(pt: "monthly" | "quarterly", s?: EmployeeScorecardSettings): string[] {
    const base = baseIdsForPeriod(pt);
    if (!s) return dedupeGoalIds(base, [...baseGoals, ...allGoals]);
    const excluded = new Set(s.excludedGoalIds);
    const kept = base.filter((id) => !excluded.has(id));
    // Extra goals the manager manually added that aren't in base (and still exist in allGoals)
    const extras = s.addedGoalIds.filter((id) => !base.includes(id) && allGoals.some((g) => g.id === id));
    return dedupeGoalIds([...kept, ...extras], [...baseGoals, ...allGoals]);
  }

  function settingsForPeriod(pt: "monthly" | "quarterly"): EmployeeScorecardSettings | undefined {
    return empSettings.find((s) => s.periodType === pt);
  }

  // --- state ---
  const [open, setOpen] = useState(false);
  // Deep-linked from a "Go to scorecard" to-do — expand this card. Keyed on autoOpenNonce
  // (not just autoOpen) so clicking the same to-do again re-expands a card the user closed.
  useEffect(() => {
    if (autoOpen) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, autoOpenNonce]);
  useEffect(() => {
    if (openOverride === undefined) return;
    const t = setTimeout(() => setOpen(openOverride), (openOverrideIndex ?? 0) * 15);
    return () => clearTimeout(t);
  }, [openOverrideNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const [creatingGoal, setCreatingGoal] = useState<Goal | null>(null);
  const [addingGoals, setAddingGoals] = useState(false);
  const ratioTierTargets = React.useContext(RatioTierTargetsContext);
  const effectivePeriodType = forcePeriodType ?? globalPeriodType;

  // Proration: optional last-day date input. Edits are held per period type so switching a
  // card between monthly and quarterly shows that period's own last day.
  const [lastDayEdits, setLastDayEdits] = useState<Partial<Record<"monthly" | "quarterly", string>>>({});
  const [cardPeriodType, setCardPeriodType] = useState<"monthly" | "quarterly">(effectivePeriodType);
  const initSettings = settingsForPeriod(effectivePeriodType);
  const [goalIds, setGoalIds] = useState<string[]>(() => computeGoalIds(globalPeriodType, initSettings));
  const [indActuals, setIndActuals] = useState<Record<string, string>>({});
  const [weightOverrides, setWeightOverrides] = useState<Record<string, string>>(() =>
    initSettings ? Object.fromEntries(Object.entries(initSettings.weightOverrides).map(([k, v]) => [k, String(v)])) : {}
  );

  // Refs so the sync effect always reads latest values without stale closures
  const empSettingsRef = useRef(empSettings);
  empSettingsRef.current = empSettings;
  const allGoalsRef = useRef(allGoals);
  allGoalsRef.current = allGoals;
  const cardPeriodTypeRef = useRef(cardPeriodType);
  cardPeriodTypeRef.current = cardPeriodType;

  // Stable string key — changes only when the actual set of base goal IDs changes.
  // Avoids firing the sync effect on every parent render (baseGoals is a new array ref each time).
  const baseGoalIdsString = useMemo(
    () => baseGoals.map((g) => g.id).sort().join(","),
    [baseGoals]
  );

  // Re-derive goalIds when the base goal list changes externally (goal added/deleted in Goals & Actuals).
  // If there's a pending user-driven change (goal removed/added on this card), preserve it so
  // the sync never clobbers an in-flight save.
  useEffect(() => {
    if (pendingGoalIdsRef.current !== null) {
      setGoalIds(pendingGoalIdsRef.current);
      return;
    }
    const pt = cardPeriodTypeRef.current;
    const s = empSettingsRef.current.find((st) => st.periodType === pt);
    const base = baseGoals
      .filter((g) => pt === "quarterly" ? g.periodType === "quarterly" : g.periodType !== "quarterly")
      .map((g) => g.id);
    if (!s) { setGoalIds(base); return; }
    const excluded = new Set(s.excludedGoalIds);
    const kept = base.filter((id) => !excluded.has(id));
    const extras = s.addedGoalIds.filter(
      (id) => !base.includes(id) && allGoalsRef.current.some((g) => g.id === id)
    );
    setGoalIds([...kept, ...extras]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseGoalIdsString]);

  // Tracks the user's intended goalIds immediately on every change.
  // The sync effect checks this so it never clobbers a pending save that hasn't fired yet.
  const pendingGoalIdsRef = useRef<string[] | null>(null);

  // Re-derive goalIds whenever the base goal list changes externally (goal added/edited/deleted
  // in Goals & Actuals). If there's a pending user-driven change in flight, preserve it instead
  // of resetting to stale saved settings.
  // (Replaces the useEffect above — keep only this one sync path.)

  // Debounced settings persistence — debounce only for weight edits (typed fields).
  // Goal add/remove calls onSettingsChange immediately via saveSettingsNow.
  const settingsDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function buildSettingsPayload(newGoalIds: string[], newWeightOverrides: Record<string, string>, pt: "monthly" | "quarterly") {
    const base = new Set(baseIdsForPeriod(pt));
    const newSet = new Set(newGoalIds);
    const excludedGoalIds = Array.from(base).filter((id) => !newSet.has(id));
    const addedGoalIds = newGoalIds.filter((id) => !base.has(id));
    const weightOverridesParsed: Record<string, number> = {};
    for (const [k, v] of Object.entries(newWeightOverrides)) {
      if (v !== "") weightOverridesParsed[k] = Number(v);
    }
    return { excludedGoalIds, addedGoalIds, weightOverrides: weightOverridesParsed };
  }

  function saveSettingsNow(newGoalIds: string[], newWeightOverrides: Record<string, string>, pt: "monthly" | "quarterly") {
    if (settingsDebounceRef.current) clearTimeout(settingsDebounceRef.current);
    pendingGoalIdsRef.current = newGoalIds;
    onSettingsChange(pt, buildSettingsPayload(newGoalIds, newWeightOverrides, pt));
    // Clear pending after a short delay (enough for any concurrent sync effect to read it)
    setTimeout(() => { pendingGoalIdsRef.current = null; }, 2000);
  }

  function scheduleSettingsSave(newGoalIds: string[], newWeightOverrides: Record<string, string>, pt: "monthly" | "quarterly") {
    pendingGoalIdsRef.current = newGoalIds;
    if (settingsDebounceRef.current) clearTimeout(settingsDebounceRef.current);
    settingsDebounceRef.current = setTimeout(() => {
      pendingGoalIdsRef.current = null;
      onSettingsChange(pt, buildSettingsPayload(newGoalIds, newWeightOverrides, pt));
    }, 600);
  }

  // Sync period type when the global toggle changes (forcePeriodType overrides the global tab)
  useEffect(() => {
    handlePeriodTypeChange(forcePeriodType ?? globalPeriodType);
  }, [globalPeriodType, forcePeriodType]); // eslint-disable-line react-hooks/exhaustive-deps


  // Actuals can only be entered for past months, not current or future months
  const isCurrentMonth = isoMonth === currentMonthValue();
  const isFutureMonth = isoMonth > currentMonthValue();
  const [lastSubmitted, setLastSubmitted] = useState<Scorecard | null>(null);

  const quarterKey = quarterKeyForMonth(isoMonth);

  // Sum earnings across all 3 months of the quarter from Rippling uploads.
  // estimateQuarterlyEmployee prices each month by its own pay basis so mid-quarter role changes
  // (hourly → salaried) blend correctly, and counts a month without a row for this person at the
  // latest uploaded month's pay, so a quarter is never priced at fewer than three months. The
  // blended total rides in grossEarnings so baseEarnings uses it verbatim for the quarter.
  type QuarterPayEstimate = { from: string; notInUpload: string[]; notUploaded: string[] } | null;
  const [quarterlyEmployee, quarterlyPayrollAvailable, quarterlyEstimatedMonths, quarterlyPayEstimate] = useMemo((): [Employee, boolean, string[], QuarterPayEstimate] => {
    if (employee.manual) return [employee, true, [], null]; // entered for the whole quarter
    const [y, m] = isoMonth.split("-").map(Number);
    if (!y || !m) return [employee, false, [], null];
    const q = Math.ceil(m / 3);
    const start = (q - 1) * 3 + 1;
    const qMonths = [0, 1, 2].map((i) => `${y}-${String(start + i).padStart(2, "0")}`);
    const est = estimateQuarterlyEmployee({
      employeeName: employee.name,
      qMonths,
      ripplingByMonth: allRippling
    });
    const estimate = est.estimatedFrom ? { from: est.estimatedFrom, notInUpload: est.notInUpload, notUploaded: est.notUploaded } : null;
    return [{ ...employee, grossEarnings: est.quarterlyEarnings, hoursWorked: est.hoursWorked }, est.uploadFound, est.estimatedMonths, estimate];
  }, [isoMonth, employee, allRippling]);

  function isGoalApplicable(goal: Goal): boolean {
    // A goal inactive for this specific month (e.g. startMonth in the future) would silently
    // fail to appear once added — currentGoals filters by goalActiveForMonth too. Excluding it
    // here keeps the "+ Add goal" list from offering goals that can't actually be added yet.
    if (!goalActiveForMonth(goal, isoMonth)) return false;
    if (goal.goalTier === "company") return false;
    if (goal.goalTier === "department") return goal.department === employee.department && (!goal.location || goal.location === employee.location);
    // Individual: match by employeeName if set (new), else fall back to role match (legacy)
    if (goal.employeeName) return goal.employeeName === employee.name;
    return (!goal.role || goal.role === employee.role) && goal.department === employee.department && (!goal.location || goal.location === employee.location);
  }

  const hasQuarterlyGoals = allGoals.some((g) => g.periodType === "quarterly" && isGoalApplicable(g));

  function handlePeriodTypeChange(newType: "monthly" | "quarterly") {
    setCardPeriodType(newType);
    setIndActuals({});
    const s = settingsForPeriod(newType);
    const newGoalIds = computeGoalIds(newType, s);
    setGoalIds(newGoalIds);
    setWeightOverrides(s ? Object.fromEntries(Object.entries(s.weightOverrides).map(([k, v]) => [k, String(v)])) : {});
  }

  // Returned scorecards fall through to the editable builder below instead of the read-only
  // card, so the submitting manager can actually revise goals/actuals and resubmit. Once
  // resubmitted (lastSubmitted set) or once the parent reflects a non-returned status, the
  // read-only review card takes over again.
  const displayedSubmitted = (submittedScorecard && submittedScorecard.reviewStatus !== "returned") ? submittedScorecard : lastSubmitted;
  if (displayedSubmitted) {
    return <ScorecardCard scorecard={displayedSubmitted} onDeleteGoal={onDeleteGoal} onApprove={onApprove} onReturn={onReturn} onReopen={onReturn} isAdmin={isAdmin} canReopen={isAdmin || !!reopenableEmployeeNames?.has(displayedSubmitted.employeeName)} currentUserProfileId={currentUserProfileId} reviewChainIds={reviewChainIds} reviewerName={reviewerName} openOverride={openOverride} openOverrideNonce={openOverrideNonce} openOverrideIndex={openOverrideIndex} />;
  }
  const returnedScorecard = !lastSubmitted && submittedScorecard?.reviewStatus === "returned" ? submittedScorecard : null;
  // Under the minimum-hours threshold: the card stays visible with a "Not Eligible" badge but
  // is locked — it can't be expanded, so goals/actuals/weights can't be edited or submitted.
  const monthHours = scorecardHours(employee, periodActuals);
  const ineligible = isBelowMinHours(monthHours);

  const activeEmployee = cardPeriodType === "quarterly" ? quarterlyEmployee : employee;
  const cardHoursFromOps = cardPeriodType === "monthly" && opsScorecardHours(employee.name, periodActuals) != null;
  const cardHours = cardPeriodType === "quarterly" ? quarterlyEmployee.hoursWorked : monthHours;
  const activeMonth = cardPeriodType === "quarterly" ? quarterKey : month;

  const currentGoals: EditableGoal[] = (() => {
    const goals = goalIds
      .map((id) => allGoals.find((g) => g.id === id))
      .filter((g): g is Goal => !!g && goalActiveForMonth(g, isoMonth));
    const editable: EditableGoal[] = goals.map((g) => {
      // Weight comes from Goals Bank. Manager overrides take precedence.
      // Never auto-distribute — if no weight is set the goal shows blank and
      // blocks submission until weights are configured in Goals & Actuals.
      const defaultWeight = g.weight ?? 0;
      const scWeight = weightOverrides[g.name] !== undefined
        ? (weightOverrides[g.name] === "" ? 0 : Number(weightOverrides[g.name]))
        : defaultWeight;
      const bankActual = periodActuals[personalActualKey(g, employee.name)] != null ? Number(periodActuals[personalActualKey(g, employee.name)]) : null;
      return {
        ...g,
        scTarget: periodActuals[metaKey("target", g)] != null ? Number(periodActuals[metaKey("target", g)]) : g.goalValue,
        scMin: periodActuals[metaKey("min", g)] != null ? Number(periodActuals[metaKey("min", g)]) : g.minValue,
        scActual: g.goalTier === "individual"
          ? (indActuals[g.name] !== undefined ? (indActuals[g.name] === "" ? null : Number(indActuals[g.name])) : bankActual)
          : bankActual,
        scWeight
      };
    });
    // Per-department hours are stored per month, so the cross-department split is monthly-only.
    if (cardPeriodType !== "monthly") return editable;
    return applyCrossDeptSplit({
      goals: editable,
      isoMonth,
      role: employee.role,
      deptHours: readDeptHours(periodActuals, employee.name),
      tierTargets: ratioTierTargets
    }).map((g) => (g.split && !g.split.isHome && indActuals[g.name] !== undefined
      ? { ...g, scActual: indActuals[g.name] === "" ? null : Number(indActuals[g.name]) }
      : g));
  })();

  // For quarterly cards, payrollAvailable reflects whether a Rippling upload was found
  // for this employee in any month of the quarter (not whether it had gross earnings —
  // salaried employees fall back to annualPay and never have a gross figure).
  // For monthly cards, use the prop passed from the parent.
  const activePayrollAvailable = cardPeriodType === "quarterly"
    ? quarterlyPayrollAvailable
    : (payrollAvailable ?? false);

  const liveScorecard = buildScorecard({ employee: activeEmployee, month: activeMonth, periodType: cardPeriodType, goals: currentGoals, submittedBy: currentUserEmail, payrollAvailable: activePayrollAvailable });

  // Proration factor — 1 unless a last day is set. The window is the card's month, or the whole
  // quarter on a quarterly card; the stored value is the day number within that window.
  const [py, pm] = isoMonth.split("-").map(Number);
  const prorateStartMonth = cardPeriodType === "quarterly" && pm ? Math.floor((pm - 1) / 3) * 3 + 1 : pm;
  const prorateMonthCount = cardPeriodType === "quarterly" ? 3 : 1;
  const prorateStart = (py && pm) ? new Date(py, prorateStartMonth - 1, 1, 12) : null;
  const prorateEnd = (py && pm) ? new Date(py, prorateStartMonth - 1 + prorateMonthCount, 0, 12) : null;
  const toIsoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dayOfWindow = (d: Date) => prorateStart ? Math.round((d.getTime() - prorateStart.getTime()) / 86400000) + 1 : d.getDate();
  const totalDaysInMonth = prorateEnd ? dayOfWindow(prorateEnd) : 30;
  const storedProrateDay = periodActuals[`${cardPeriodType === "quarterly" ? "__prorate_qday__" : "__prorate_day__"}|${employee.name}`];
  const storedLastDay = storedProrateDay != null && prorateStart
    ? toIsoDate(new Date(prorateStart.getFullYear(), prorateStart.getMonth(), Math.round(storedProrateDay), 12))
    : "";
  const lastDayInput = lastDayEdits[cardPeriodType] ?? storedLastDay;
  const lastDayDate = lastDayInput ? new Date(lastDayInput + "T12:00:00") : null;
  const proratedDays = lastDayDate ? dayOfWindow(lastDayDate) : null;
  const prorationFactor = proratedDays != null ? proratedDays / totalDaysInMonth : 1;
  const proratedBonus = liveScorecard.bonusAmount * prorationFactor;

  // A goal is missing a target only when neither a per-month override nor the goal default provides
  // a non-zero value. scTarget/scMin already incorporate the fallback to goalValue/minValue.
  const hasNoTarget = currentGoals.some((g) => !g.scTarget);
  // A goal has an unset weight when it has no stored weight in Goals Bank and no manager override.
  const hasUnsetWeights = currentGoals.some((g) =>
    (g.weight == null || g.weight === 0) && weightOverrides[g.name] === undefined
  );
  const totalWeight = Number(currentGoals.reduce((sum, g) => sum + g.scWeight, 0).toFixed(1));
  const weightsValid = currentGoals.length === 0 || (!hasUnsetWeights && totalWeight === 100);
  const hasQuarterlyMismatch = cardPeriodType === "monthly" && currentGoals.some((g) => g.periodType === "quarterly");
  // A scorecard saves its actuals at submission, so every goal needs one first —
  // otherwise an actual entered later never reaches the submitted scorecard.
  const missingActualGoals = scorecardGoalsMissingActuals(liveScorecard);
  const availableToAdd = allGoals.filter((g) => {
    if (goalIds.includes(g.id)) return false;
    // Company-tier goals are normally excluded from this list (they're assigned via Goals &
    // Actuals, not picked per-employee) — but if one is already assigned to this employee
    // (present in baseGoals) and got excluded from this scorecard, it needs a way back in.
    const isExcludedAssignedCompanyGoal = g.goalTier === "company" && baseGoals.some((bg) => bg.id === g.id);
    if (!isGoalApplicable(g) && !isExcludedAssignedCompanyGoal) return false;
    return cardPeriodType === "quarterly" ? g.periodType === "quarterly" : g.periodType !== "quarterly";
  });
  // Every other goal already in the bank for this period type, so a manager can search the whole
  // bank from the card. Company goals need company-goal access; department/individual goals stay
  // within the viewer's own department/location scope (unrestricted for admins).
  const suggestedIds = new Set(availableToAdd.map((g) => g.id));
  const otherGoalsToAdd = allGoals.filter((g) => {
    if (goalIds.includes(g.id) || suggestedIds.has(g.id)) return false;
    if (!goalActiveForMonth(g, isoMonth)) return false;
    if (cardPeriodType === "quarterly" ? g.periodType !== "quarterly" : g.periodType === "quarterly") return false;
    if (g.goalTier === "company") return !!(isAdmin || companyGoalAccess);
    if (isAdmin) return true;
    const deptOk = !allowedDepartments?.length || !g.department || allowedDepartments.includes(g.department);
    const locOk = !allowedLocations?.length || !g.location || allowedLocations.includes(g.location);
    return deptOk && locOk;
  });
  const achColor = liveScorecard.weightedAchievement >= 100 ? "#2D6B1A" : "var(--brick)";
  const hasAnyActual = liveScorecard.goals.some((g) => g.actual != null);

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <button
        type="button"
        onClick={() => { if (!ineligible) setOpen(!open); }}
        disabled={ineligible}
        aria-disabled={ineligible}
        className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${ineligible ? "cursor-not-allowed opacity-60" : "hover:bg-muted/40"}`}
      >
        {ineligible
          ? <Lock className="size-4 shrink-0 text-muted-foreground" />
          : <ChevronRight className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />}
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-foreground">{dashInitials(employee.name)}</span>
        <span className="min-w-0 flex-1">
          <NameWithPeriod name={employee.name} period={activeMonth} className="text-[13.5px] font-medium text-foreground" />
          <span className="block truncate text-[11.5px] text-muted-foreground">
            {/* A submitted scorecard shows the title/department it was scored under. */}
            {(displayedSubmitted ?? employee).role}{(displayedSubmitted ?? employee).department ? ` · ${(displayedSubmitted ?? employee).department}` : ""}{(displayedSubmitted ?? employee).location ? ` · ${(displayedSubmitted ?? employee).location}` : ""}
            {employee.uploaded ? <span title="Department or manager was changed manually and overrides Rippling" className="font-medium text-foreground"> · Edited</span> : null}
            {employee.monthStartHeld && !displayedSubmitted ? (
              <span
                title={`Locked to their ${formatMonthLabel(isoMonth)} start. Rippling shows ${[employee.monthStartHeld.role, employee.monthStartHeld.department, employee.monthStartHeld.location].filter(Boolean).join(" · ")}, which applies from ${formatMonthLabel(nextIsoMonth(isoMonth))}.`}
                className="font-medium text-foreground"
              > · Changed mid-month</span>
            ) : null}
          </span>
        </span>
        {currentGoals.length > 0 && !ineligible ? (
          <>
            <span className="hidden text-right sm:block">
              <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Achievement</span>
              {hasAnyActual
                ? <span className="block text-[15px] font-semibold tabular-nums" style={{ color: achColor }}>{liveScorecard.weightedAchievement.toFixed(1)}%</span>
                : <span className="block text-[13px] font-medium text-muted-foreground">Pending</span>}
            </span>
            <span className="min-w-[5rem] text-right">
              <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">
                Est. Bonus{prorationFactor < 1 ? ` (${(prorationFactor * 100).toFixed(0)}%)` : ""}
              </span>
              {hasAnyActual
                ? <span className="block text-[15px] font-semibold tabular-nums text-primary">{formatCurrency(proratedBonus)}</span>
                : <span className="block text-[13px] font-medium text-muted-foreground">Pending</span>}
            </span>
          </>
        ) : null}
        {ineligible ? (
          <Badge variant="secondary" title={`Worked ${monthHours!.toFixed(2)} hrs this period — below the ${MIN_HOURS_FOR_SCORECARD}-hour minimum, so this scorecard is locked`} className="shrink-0 font-medium text-muted-foreground">
            Ineligible due to hours ({monthHours!.toFixed(1)} hrs)
          </Badge>
        ) : returnedScorecard ? (
          <Badge variant="secondary" className="shrink-0 font-medium" style={{ background: "#FEE2E2", color: "#991B1B", borderColor: "#FECACA" }}>Returned</Badge>
        ) : (
          <Badge variant="secondary" title="This scorecard hasn't been submitted yet" className="shrink-0 font-medium">Not Submitted</Badge>
        )}
      </button>

      {returnedScorecard?.reviewNote && !ineligible && (
        <div style={{ borderTop: "1px solid #FECACA", background: "#FEF2F2", padding: "8px 16px" }}>
          <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#991B1B" }}>Returned</span>
          {returnedScorecard.reviewedBy && <span style={{ fontSize: "11.5px", color: "#991B1B" }}> by {returnedScorecard.reviewedBy}</span>}
          <span style={{ fontSize: "11.5px", color: "#7F1D1D" }}>: {returnedScorecard.reviewNote}</span>
        </div>
      )}

      {open && !ineligible && (
        <>
          <div className="flex flex-wrap items-end gap-6 border-t border-border bg-muted/30 px-4 py-2.5">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{cardPeriodType === "quarterly" ? `Quarterly earnings · ${quarterKey}` : "Base earnings"}</div>
              <div className="text-[13px] font-semibold tabular-nums">{formatCurrency(liveScorecard.baseEarnings)}</div>
            </div>
            {cardHours ? (
              <div title={cardHoursFromOps ? "Ops Dashboard hours for weeks starting this month — used for the minimum-hours check. Earnings still come from Rippling payroll." : undefined}>
                <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Hours worked{cardPeriodType === "quarterly" ? " (qtr)" : cardHoursFromOps ? " (Ops Dashboard)" : ""}</div>
                <div className="text-[13px] font-semibold tabular-nums">{cardHours.toFixed(2)}</div>
              </div>
            ) : null}
            <div onClick={(e) => e.stopPropagation()}>
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Last day (optional)</div>
              <Input
                type="date"
                value={lastDayInput}
                min={prorateStart ? toIsoDate(prorateStart) : undefined}
                max={prorateEnd ? toIsoDate(prorateEnd) : undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  setLastDayEdits((prev) => ({ ...prev, [cardPeriodType]: val }));
                  const day = val ? dayOfWindow(new Date(val + "T12:00:00")) : null;
                  onSaveProrate(employee.name, isoMonth, day, cardPeriodType);
                }}
                className="h-7 w-[140px] text-[12px]"
              />
            </div>
            {prorationFactor < 1 && (
              <div>
                <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Proration</div>
                <div className="text-[13px] font-semibold tabular-nums text-primary">
                  {proratedDays}/{totalDaysInMonth} days · {(prorationFactor * 100).toFixed(1)}% · {formatCurrency(proratedBonus)}
                </div>
              </div>
            )}
            {overrideControls && (() => {
              // Only an override that covers this card's month is shown as the current value.
              const active = overrideControls.override && isoMonth >= overrideControls.override.effectiveFrom ? overrideControls.override : undefined;
              const uploaded = employee.uploaded ?? { department: employee.department, manager: employee.manager };
              const departmentOptions = Array.from(new Set([...SCORECARD_DEPARTMENTS, uploaded.department].filter(Boolean))).sort();
              return (
                <div className="flex flex-wrap items-end gap-2" onClick={(e) => e.stopPropagation()}>
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Department{active?.department ? " · edited" : ""}</div>
                    <Select
                      value={active?.department || uploaded.department || undefined}
                      onValueChange={(v) => overrideControls.onSave({ department: v === uploaded.department ? undefined : v, managerId: active?.managerId })}
                    >
                      <SelectTrigger className="h-7 w-[170px] text-[12px]" aria-label="Department override"><SelectValue placeholder="Department" /></SelectTrigger>
                      <SelectContent>
                        {departmentOptions.map((d) => <SelectItem key={d} value={d}>{d}{d === uploaded.department ? " (Rippling)" : ""}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Manager{active?.managerId ? " · edited" : ""}</div>
                    <Select
                      value={active?.managerId || "__rippling__"}
                      onValueChange={(v) => overrideControls.onSave({ department: active?.department, managerId: v === "__rippling__" ? undefined : v })}
                    >
                      <SelectTrigger className="h-7 w-[190px] text-[12px]" aria-label="Manager override"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__rippling__">{uploaded.manager ? `${uploaded.manager} (Rippling)` : "From Rippling"}</SelectItem>
                        {overrideControls.managerOptions.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  {active && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-[12px]"
                      title={`Manual change since ${formatMonthLabel(active.effectiveFrom)}${active.updatedBy ? ` by ${active.updatedBy}` : ""}`}
                      onClick={overrideControls.onClear}
                    >
                      Reset to Rippling
                    </Button>
                  )}
                </div>
              );
            })()}
          </div>

          {hasNoTarget && (
            <div className="flex items-start gap-2 border-t border-[#f0e0a0] bg-[#fffbf0] px-4 py-2 text-[11.5px] text-[#7a5c00]">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>Some goals are missing a goal value or minimum for {activeMonth}. Set them in Goals &amp; Actuals before submitting.</span>
            </div>
          )}

          <SplitNote goals={currentGoals} />

          {cardPeriodType === "quarterly" && quarterlyEstimatedMonths.length > 0 && (
            <div className="flex items-start gap-2 border-t border-[#f0e0a0] bg-[#fffbf0] px-4 py-2 text-[11.5px] text-[#7a5c00]">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                No gross pay reported in the {quarterlyEstimatedMonths.map((m) => formatMonthLabel(m)).join(", ")} Rippling upload
                for this employee — {quarterlyEstimatedMonths.length > 1 ? "those months were" : "that month was"} estimated from
                hourly rate × hours, so quarterly earnings above are approximate.
              </span>
            </div>
          )}

          {cardPeriodType === "quarterly" && quarterlyPayEstimate && (() => {
            const e = quarterlyPayEstimate;
            const list = (ms: string[]) => ms.map((m) => formatMonthLabel(m)).join(" and ");
            const estimated = [...e.notInUpload, ...e.notUploaded].sort();
            return (
              <div className="flex items-start gap-2 border-t border-[#f0e0a0] bg-[#fffbf0] px-4 py-2 text-[11.5px] text-[#7a5c00]">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {list(estimated)} {estimated.length > 1 ? "are" : "is"} counted at {formatMonthLabel(e.from)} pay, so quarterly
                  earnings above cover three months.
                  {e.notInUpload.length > 0 && <> This employee has no row in the {list(e.notInUpload)} Rippling upload; re-upload it if their pay that month differed.</>}
                  {e.notUploaded.length > 0 && <> {list(e.notUploaded)} payroll {e.notUploaded.length > 1 ? "aren't" : "isn't"} uploaded yet.</>}
                </span>
              </div>
            );
          })()}

          {currentGoals.length > 0 ? (
            <div className="overflow-x-auto">
            <Table className="border-t border-border text-[12px] min-w-[720px]">
              <TableHeader className="bg-muted/40 [&_th]:h-8 [&_th]:px-2.5 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[72px]">Type</TableHead>
                  <TableHead>Goal Name</TableHead>
                  <TableHead className="w-[72px] text-center">Goal</TableHead>
                  <TableHead className="w-[72px] text-center">Min</TableHead>
                  <TableHead className="w-[88px] text-center">Actual</TableHead>
                  <TableHead className="w-[68px] text-center">Weight</TableHead>
                  <TableHead className="w-[80px] text-center">Achieve</TableHead>
                  <TableHead className="w-[90px] text-right">Est. Bonus</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody className="[&_td]:px-2.5 [&_td]:py-2">
                {currentGoals.map((goal) => {
                  const sc = liveScorecard.goals.find((g) => g.name === goal.name);
                  const noTarget = !goal.scTarget;
                  const isInd = goal.goalTier === "individual";
                  const isSplit = !!goal.split;
                  const isSplitSlice = isSplit && !goal.split!.isHome;
                  return (
                    <TableRow key={goal.id}>
                      <TableCell><TierBadge tier={goal.goalTier} /></TableCell>
                      <TableCell className="font-medium text-foreground">
                        <span className="flex items-center gap-1.5">{goal.name}<GoalScopeTags location={goal.location} department={goal.department} /></span>
                        {isSplit && (
                          <span
                            className="mt-0.5 block text-[10.5px] font-normal text-muted-foreground"
                            title={isSplitSlice
                              ? "Weight split from the home Individual Ratio by production hours. Goal is this department's target for their seniority; Min is its Specialist target."
                              : "Home share of the Individual Ratio, including any departments under the split threshold."}
                          >
                            {(goal.split!.share * 100).toFixed(0)}% of production time · {goal.split!.hours.toFixed(1)} hrs
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">{noTarget ? <span className="text-[10px] text-[var(--text-faint)]">not set</span> : formatNumber(goal.scTarget)}</TableCell>
                      <TableCell className="text-center tabular-nums">{noTarget ? <span className="text-[10px] text-[var(--text-faint)]">not set</span> : formatNumber(goal.scMin)}</TableCell>
                      <TableCell className="text-center tabular-nums" onClick={(e) => e.stopPropagation()}>
                        {isInd && !isCurrentMonth && !isFutureMonth ? (
                          <Input
                            aria-label={`Actual for ${goal.name}`}
                            type="number"
                            value={indActuals[goal.name] ?? (goal.scActual != null ? String(goal.scActual) : "")}
                            onChange={(e) => setIndActuals((prev) => ({ ...prev, [goal.name]: e.target.value }))}
                            className="h-7 w-[72px] text-center text-[12px] tabular-nums"
                          />
                        ) : (
                          <span className={goal.scActual == null ? "text-[var(--text-faint)]" : undefined}>{goal.scActual != null ? formatNumber(goal.scActual) : "—"}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {isSplit
                          ? `${goal.scWeight.toFixed(1)}%`
                          : weightOverrides[goal.name] != null
                          ? `${Number(weightOverrides[goal.name]).toFixed(1)}%`
                          : goal.weight != null && goal.weight > 0
                            ? `${goal.weight.toFixed(1)}%`
                            : <span className="text-[var(--text-faint)]">—</span>}
                      </TableCell>
                      <TableCell className="text-center font-semibold tabular-nums">
                        {sc?.actual != null
                          ? (sc.metMin
                            ? <span style={{ color: sc.achievement >= 100 ? "#2D6B1A" : "var(--brick)" }}>{sc.achievement.toFixed(1)}%</span>
                            : <span className="text-[#9B2C2C]" title="Below the minimum — this goal pays $0">{sc.achievement.toFixed(1)}%<span className="block text-[10.5px] font-normal">Below min</span></span>)
                          : <span className="text-[var(--text-faint)]">—</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(sc?.bonusContribution ?? 0)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        {!isSplitSlice && <GoalRowMenu
                          goalName={goal.name}
                          // A split home row edits the whole Individual Ratio weight, not just its slice.
                          currentWeight={weightOverrides[goal.name] ?? (isSplit ? (goal.weight ?? 0) : goal.scWeight).toFixed(1)}
                          onApplyWeight={(w) => {
                            const next = { ...weightOverrides, [goal.name]: w };
                            setWeightOverrides(next);
                            scheduleSettingsSave(goalIds, next, cardPeriodType);
                          }}
                          onRemove={() => {
                            const next = goalIds.filter((id) => id !== goal.id);
                            setGoalIds(next);
                            saveSettingsNow(next, weightOverrides, cardPeriodType);
                          }}
                        />}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </div>
          ) : (
            <div className="border-t border-border px-4 py-4 text-center text-[12.5px] text-muted-foreground">
              {cardPeriodType === "quarterly" ? `No quarterly goals assigned for ${employee.name}.` : "No goals assigned for this employee and month."}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-border px-4 py-3" onClick={(e) => e.stopPropagation()}>
            <Button variant="outline" size="sm" className="text-[12px]" onClick={() => setAddingGoals(true)}>+ Add goal</Button>
            <AddGoalSheet
              open={addingGoals}
              onOpenChange={setAddingGoals}
              employeeName={employee.name}
              periodType={cardPeriodType}
              periodLabel={activeMonth}
              suggested={availableToAdd}
              others={otherGoalsToAdd}
              onAdd={(ids) => {
                const next = [...goalIds, ...ids.filter((id) => !goalIds.includes(id))];
                setGoalIds(next);
                saveSettingsNow(next, weightOverrides, cardPeriodType);
              }}
              onCreateNew={() => {
                setCreatingGoal({
                  ...emptyGoal,
                  id: `goal-${Date.now()}`,
                  goalTier: "individual",
                  location: employee.location,
                  department: employee.department,
                  role: employee.role || undefined,
                  periodType: cardPeriodType,
                  startMonth: cardPeriodType === "quarterly" ? quarterStartMonth(isoMonth) : isoMonth,
                  name: "",
                });
              }}
            />

            <Sheet open={!!creatingGoal} onOpenChange={(open) => { if (!open) setCreatingGoal(null); }}>
              <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
                {creatingGoal ? (
                  <GoalEditor
                    key={creatingGoal.id}
                    goal={creatingGoal}
                    actuals={periodActuals}
                    isAdmin={isAdmin}
                    companyGoalAccess={companyGoalAccess}
                    allowedDepartments={allowedDepartments}
                    allowedLocations={allowedLocations}
                    teamEmployees={teamEmployees}
                    onSave={async (goal) => {
                      const saved = await onSaveGoal(goal);
                      if (saved) {
                        const next = [...goalIds, saved.id];
                        setGoalIds(next);
                        saveSettingsNow(next, weightOverrides, cardPeriodType);
                      }
                      return saved ?? null;
                    }}
                    onSaveTargetPair={(goal, target, min) => onSaveTargetPair(goal, activeMonth, target, min)}
                    onCancel={() => setCreatingGoal(null)}
                  />
                ) : null}
              </SheetContent>
            </Sheet>
            {(isCurrentMonth || isFutureMonth) && (
              <span className="text-[11.5px] italic text-muted-foreground">Actuals can only be entered for past months</span>
            )}
            {currentGoals.length > 0 && (
              <span className={`text-[11.5px] tabular-nums ${weightsValid ? "text-muted-foreground" : "font-semibold text-primary"}`}>
                {hasUnsetWeights
                  ? "Weights not set — assign weights in Goals & Actuals"
                  : `Weights: ${totalWeight.toFixed(1)}%${!weightsValid ? " — must equal 100" : ""}`}
              </span>
            )}
            {hasQuarterlyMismatch && (
              <span className="text-[11.5px] font-semibold text-destructive">
                Remove quarterly goals before submitting a monthly scorecard
              </span>
            )}
            {!isCurrentMonth && !isFutureMonth && missingActualGoals.length > 0 && (
              <span className="text-[11.5px] font-semibold text-destructive">
                Missing actual{missingActualGoals.length === 1 ? "" : "s"}: {missingActualGoals.join(", ")}
              </span>
            )}
            <Button
              size="sm"
              className="ml-auto"
              disabled={isCurrentMonth || isFutureMonth || hasNoTarget || currentGoals.length === 0 || !weightsValid || hasQuarterlyMismatch || missingActualGoals.length > 0}
              title={isCurrentMonth || isFutureMonth ? "Scorecards can only be submitted for past months" : hasNoTarget ? "Set goal values and minimums first" : hasUnsetWeights ? "Assign goal weights in Goals & Actuals first" : !weightsValid ? "Weights must add up to 100%" : hasQuarterlyMismatch ? "Remove quarterly goals before submitting a monthly scorecard" : missingActualGoals.length > 0 ? "Enter every goal's actual before submitting" : undefined}
              onClick={() => {
                // An indirect manager can submit on the direct manager's behalf, but confirms first —
                // the scorecard routes to the submitter's own manager, not the direct manager's.
                if (employee.manager && isDirectReport === false) {
                  const routing = reviewerName ? `It will be sent to ${reviewerName} for approval.` : "It will be sent to your manager for approval.";
                  if (!window.confirm(`You are submitting the scorecard on behalf of ${employee.manager}. ${routing} Do you wish to proceed?`)) return;
                }
                const submitScorecard = prorationFactor < 1
                  ? { ...liveScorecard, bonusAmount: Math.round(proratedBonus * 100) / 100 }
                  : liveScorecard;
                onSubmit(submitScorecard);
                setLastSubmitted(submitScorecard);
              }}
            >
              Submit scorecard
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// "+ Add goal" from a team scorecard card: search the goal bank for this period type, tick one or
// more goals, and add them — or start a brand-new goal for this person.
function AddGoalSheet({ open, onOpenChange, employeeName, periodType, periodLabel, suggested, others, onAdd, onCreateNew }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeName: string;
  periodType: "monthly" | "quarterly";
  periodLabel: string;
  suggested: Goal[];
  others: Goal[];
  onAdd: (goalIds: string[]) => void;
  onCreateNew: () => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { if (open) { setSearch(""); setSelected([]); } }, [open]);

  const q = search.trim().toLowerCase();
  const matches = (g: Goal) => !q || [g.name, g.department, g.location, g.employeeName, g.goalTier].some((v) => v?.toLowerCase().includes(q));
  const byName = (a: Goal, b: Goal) => a.name.localeCompare(b.name);
  const groups = [
    { title: `Suggested for ${employeeName}`, goals: suggested.filter(matches).sort(byName) },
    { title: "Company goals", goals: others.filter((g) => g.goalTier === "company" && matches(g)).sort(byName) },
    { title: "Other department & individual goals", goals: others.filter((g) => g.goalTier !== "company" && matches(g)).sort(byName) },
  ].filter((group) => group.goals.length > 0);
  const periodWord = periodType === "quarterly" ? "quarterly" : "monthly";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>Add goals</SheetTitle>
          <SheetDescription>{employeeName} · <span className="capitalize">{periodWord}</span> · {periodLabel}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 border-b px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${periodWord} goals…`}
              aria-label={`Search ${periodWord} goals`}
              className="h-8 pl-8 text-[12.5px]"
            />
          </div>
          <Button variant="outline" size="sm" className="justify-start text-[12.5px]" onClick={() => { onOpenChange(false); onCreateNew(); }}>
            + Create new {periodWord} goal…
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {groups.length === 0 ? (
            <p className="py-8 text-center text-[12.5px] text-muted-foreground">
              {q ? `No ${periodWord} goals match “${search.trim()}”.` : `No other ${periodWord} goals in the bank for ${periodLabel}.`}
            </p>
          ) : groups.map((group) => (
            <div key={group.title} className="mb-4">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group.title}</div>
              <div className="divide-y rounded-md border">
                {group.goals.map((g) => {
                  const checked = selected.includes(g.id);
                  return (
                    <label key={g.id} data-slot="goal-option" className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50">
                      <Checkbox
                        className="mt-0.5"
                        checked={checked}
                        onCheckedChange={(v) => setSelected(v ? [...selected, g.id] : selected.filter((id) => id !== g.id))}
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-1 select-none">
                        <span className="text-[12.5px] leading-snug">{g.name}</span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <TierBadge tier={g.goalTier} />
                          <GoalScopeTags location={g.location} department={g.department} />
                          {g.employeeName && <span className="text-[11px] text-muted-foreground">{g.employeeName}</span>}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <SheetFooter className="flex gap-2 border-t px-5 py-4">
          <SheetClose asChild>
            <Button variant="outline" className="flex-1">Cancel</Button>
          </SheetClose>
          <Button
            className="flex-1"
            disabled={selected.length === 0}
            onClick={() => { onAdd(selected); onOpenChange(false); }}
          >
            {selected.length > 0 ? `Add ${selected.length} goal${selected.length > 1 ? "s" : ""}` : "Add goals"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// Shown on any scorecard whose Individual Ratio was split across departments by time spent —
// live, submitted, and on the employee's own view — so reviewers know why there are extra rows.
function SplitNote({ goals }: { goals: { department?: string; split?: { share: number; hours: number } }[] }) {
  const summary = splitSummary(goals);
  if (!summary) return null;
  return (
    <div className="flex items-start gap-2 border-t border-border bg-[#f3f6fb] px-4 py-2 text-[11.5px] text-[#2b4a6f]">
      <Info className="mt-0.5 size-3.5 shrink-0" />
      <span><span className="font-semibold">{SPLIT_NOTE}</span> {summary}</span>
    </div>
  );
}

function ScorecardSummary({ scorecard }: { scorecard: Scorecard }) {
  return (
    <div className="results-section">
      <div className="section-title">Calculated Bonus</div>
      <div className="metrics-grid">
        <Metric label="Base Earnings" value={formatCurrency(scorecard.baseEarnings)} />
        <Metric label="Weighted Achievement" value={`${scorecard.weightedAchievement.toFixed(1)}%${scorecard.scorecardCapped ? " cap 200%" : ""}`} highlight />
        <Metric label="Bonus Amount" value={formatCurrency(scorecard.bonusAmount)} highlight />
        <Metric label="Total Pay" value={formatCurrency(scorecard.baseEarnings + scorecard.bonusAmount)} />
      </div>
    </div>
  );
}

function Metric({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return <div className="metric-card"><div className="mlabel">{label}</div><div className={`mval ${highlight ? "highlight" : ""}`}>{value}</div></div>;
}

// The month (or quarter) a scorecard covers, shown beside the person's name so it's
// visible whether the card is collapsed or expanded.
function PeriodTag({ period, className }: { period: string; className?: string }) {
  if (!period) return null;
  return (
    <span
      data-testid="scorecard-period-tag"
      className={cn("inline-flex shrink-0 items-center rounded-full border border-border bg-muted/60 px-2 py-px text-[11px] font-medium leading-4 text-muted-foreground", className)}
    >
      {formatMonthLabel(period)}
    </span>
  );
}

function NameWithPeriod({ name, period, className }: { name: string; period: string; className?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className={cn("truncate", className)}>{name}</span>
      <PeriodTag period={period} />
    </span>
  );
}

function ScorecardCard({ scorecard, onDeleteGoal, onApprove, onReturn, onReopen, isAdmin, canReopen, currentUserProfileId, reviewChainIds, reviewerName, openOverride, openOverrideNonce, openOverrideIndex }: {
  scorecard: Scorecard;
  onDeleteGoal: (value: { scorecardId: string; goalName: string }) => void;
  onApprove: (scorecardId: string) => void;
  onReturn: (scorecardId: string, note: string) => void;
  onReopen?: (scorecardId: string, note: string) => void;
  isAdmin?: boolean;
  // Whether the current viewer can use the Reopen escape hatch on this specific card — true for
  // admins, or for a manager when this employee is in their reporting tree. Falls back to isAdmin
  // when omitted so other ScorecardCard call sites (e.g. read-only history) keep prior behavior.
  canReopen?: boolean;
  currentUserProfileId?: string;
  reviewChainIds?: Set<string>;
  // Name of the manager this scorecard was submitted to for review/approval — the current
  // viewer's own supervisor, since that's who any scorecard they (or their reports) submit
  // routes to. Shown on the "Pending Review" state in Team Scorecards.
  reviewerName?: string;
  openOverride?: boolean;
  openOverrideNonce?: number;
  openOverrideIndex?: number;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openOverride === undefined) return;
    const t = setTimeout(() => setOpen(openOverride), (openOverrideIndex ?? 0) * 15);
    return () => clearTimeout(t);
  }, [openOverrideNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const [returning, setReturning] = useState(false);
  const [returnNote, setReturnNote] = useState("");
  const [reopening, setReopening] = useState(false);
  const [reopenNote, setReopenNote] = useState("");
  // The assigned reviewer can always act; a manager above them in the chain can step in too
  // (e.g. the assigned reviewer is OOO), since the DB-level RLS scopes writes by reporting
  // tree (or department/location for unlinked managers) and doesn't require the specific reviewer_id.
  const canReview = !!currentUserProfileId && !!scorecard.reviewerId &&
    (scorecard.reviewerId === currentUserProfileId || !!reviewChainIds?.has(scorecard.reviewerId));
  const canReopenThis = canReopen ?? isAdmin;
  const achColor = scorecard.weightedAchievement >= 100 ? "#2D6B1A" : "var(--brick)";
  const effectiveHourly = scorecard.hours && scorecard.hours > 0
    ? ((scorecard.baseEarnings + scorecard.bonusAmount) / scorecard.hours).toFixed(2)
    : null;
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div
        role="button"
        tabIndex={0}
        data-testid={`scorecard-card-${scorecard.id}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(!open); } }}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <ChevronRight className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-foreground">{dashInitials(scorecard.employeeName)}</span>
        <span className="min-w-0 flex-1">
          <NameWithPeriod name={scorecard.employeeName} period={scorecard.scorecardMonth} className="text-[13.5px] font-medium text-foreground" />
          <span className="block truncate text-[11.5px] text-muted-foreground">
            {scorecard.role}{scorecard.department ? ` · ${scorecard.department}` : ""}{scorecard.location ? ` · ${scorecard.location}` : ""}
          </span>
          {scorecard.reviewStatus === "pending_review" && reviewerName && (
            <span className="block truncate text-[11px] text-muted-foreground">
              Submitted to {reviewerName} for review and approval
            </span>
          )}
        </span>
        <span className="hidden text-right sm:block">
          <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Achievement</span>
          <span className="block text-[15px] font-semibold tabular-nums" style={{ color: achColor }}>{scorecard.weightedAchievement.toFixed(1)}%{scorecard.scorecardCapped ? " cap" : ""}</span>
        </span>
        <span className="min-w-[5rem] text-right">
          <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Bonus</span>
          <span className="block text-[15px] font-semibold tabular-nums text-primary">{formatCurrency(scorecard.bonusAmount)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {scorecard.reviewStatus === "pending_review" ? (
            <Badge variant="secondary" className="shrink-0 font-medium" style={{ background: "#FEF3C7", color: "#92400E", borderColor: "#FDE68A" }}>Pending Review</Badge>
          ) : scorecard.reviewStatus === "approved" ? (
            <Badge variant="success" className="shrink-0 font-medium">Approved</Badge>
          ) : scorecard.reviewStatus === "returned" ? (
            <Badge variant="secondary" className="shrink-0 font-medium" style={{ background: "#FEE2E2", color: "#991B1B", borderColor: "#FECACA" }}>Returned</Badge>
          ) : (
            <Badge variant="success" className="shrink-0 font-medium">Submitted</Badge>
          )}
          {(scorecard.reviewStatus === "approved" || !scorecard.reviewStatus) && canReopenThis && onReopen && (
            <button
              type="button"
              title={scorecard.reviewStatus === "approved" ? `Approved by ${scorecard.reviewedBy} · reopen to correct and recalculate` : "Reopen to correct and recalculate"}
              onClick={(e) => { e.stopPropagation(); setReopening((v) => !v); }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--brick)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--brick)] transition-colors hover:bg-[var(--brick)] hover:text-white"
            >
              <RotateCcw className="size-3" /> Reopen
            </button>
          )}
        </span>
      </div>

      {/* Reopen an approved/submitted card — escape hatch for correcting a scorecard that's
          already done, e.g. a bonus miscalculation discovered after the fact. Available to admins
          for any card, and to managers for anyone in their reporting tree. Sends it back to
          "returned" status just like a normal Return, so it recalculates live from current
          goal/Rippling data and goes through the normal resubmit (+ re-approve, if a reviewer is
          configured) flow. Trigger lives in the header pill; this only renders the confirm panel
          on demand, so it doesn't take up a permanent row. */}
      {reopening && (scorecard.reviewStatus === "approved" || !scorecard.reviewStatus) && canReopenThis && onReopen && (
        <div style={{ borderTop: "1px solid var(--border)", background: "var(--muted)", padding: "10px 16px", display: "flex", flexDirection: "column", gap: "6px" }}>
          <textarea
            autoFocus
            placeholder="Reason for reopening (optional)…"
            value={reopenNote}
            onChange={(e) => setReopenNote(e.target.value)}
            style={{ width: "100%", fontSize: "12px", padding: "6px 8px", border: "1px solid var(--border)", borderRadius: "6px", fontFamily: "var(--sans)", resize: "vertical", minHeight: "60px" }}
          />
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              onClick={() => { onReopen(scorecard.id, reopenNote); setReopening(false); setReopenNote(""); }}
              style={{ padding: "5px 14px", fontSize: "12px", fontWeight: 600, background: "var(--brick)", color: "#fff", border: "none", borderRadius: "6px", cursor: "pointer", fontFamily: "var(--sans)" }}
            >Confirm Reopen</button>
            <button
              onClick={() => { setReopening(false); setReopenNote(""); }}
              style={{ padding: "5px 14px", fontSize: "12px", fontWeight: 600, background: "none", color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: "6px", cursor: "pointer", fontFamily: "var(--sans)" }}
            >Cancel</button>
          </div>
        </div>
      )}

      {/* Reviewer actions — shown to the assigned reviewer, or to a manager above them in the
          chain (e.g. the assigned reviewer is OOO and can't act) */}
      {scorecard.reviewStatus === "pending_review" && canReview && (
        <div style={{ borderTop: "1px solid var(--border)", background: "var(--muted)", padding: "10px 16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          {!returning ? (
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <span style={{ fontSize: "12px", color: "var(--text-muted)", flex: 1 }}>
                Submitted by {scorecard.submittedBy} · {scorecard.reviewerId === currentUserProfileId ? "awaiting your review" : "awaiting review — approving on behalf of the assigned reviewer"}
              </span>
              <button
                onClick={() => onApprove(scorecard.id)}
                style={{ padding: "5px 14px", fontSize: "12px", fontWeight: 600, background: "#166534", color: "#fff", border: "none", borderRadius: "6px", cursor: "pointer", fontFamily: "var(--sans)" }}
              >Approve</button>
              <button
                onClick={() => setReturning(true)}
                style={{ padding: "5px 14px", fontSize: "12px", fontWeight: 600, background: "none", color: "var(--brick)", border: "1.5px solid var(--brick)", borderRadius: "6px", cursor: "pointer", fontFamily: "var(--sans)" }}
              >Return</button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <textarea
                autoFocus
                placeholder="Note for the manager (optional)…"
                value={returnNote}
                onChange={(e) => setReturnNote(e.target.value)}
                style={{ width: "100%", fontSize: "12px", padding: "6px 8px", border: "1px solid var(--border)", borderRadius: "6px", fontFamily: "var(--sans)", resize: "vertical", minHeight: "60px" }}
              />
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  onClick={() => { onReturn(scorecard.id, returnNote); setReturning(false); setReturnNote(""); }}
                  style={{ padding: "5px 14px", fontSize: "12px", fontWeight: 600, background: "var(--brick)", color: "#fff", border: "none", borderRadius: "6px", cursor: "pointer", fontFamily: "var(--sans)" }}
                >Confirm Return</button>
                <button
                  onClick={() => { setReturning(false); setReturnNote(""); }}
                  style={{ padding: "5px 14px", fontSize: "12px", fontWeight: 600, background: "none", color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: "6px", cursor: "pointer", fontFamily: "var(--sans)" }}
                >Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Return note — shown to the submitting manager */}
      {scorecard.reviewStatus === "returned" && scorecard.reviewNote && (
        <div style={{ borderTop: "1px solid #FECACA", background: "#FEF2F2", padding: "8px 16px" }}>
          <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#991B1B" }}>Returned</span>
          {scorecard.reviewedBy && <span style={{ fontSize: "11.5px", color: "#991B1B" }}> by {scorecard.reviewedBy}</span>}
          <span style={{ fontSize: "11.5px", color: "#7F1D1D" }}>: {scorecard.reviewNote}</span>
        </div>
      )}

      {open && (
        <>
          <div className="flex flex-wrap gap-6 border-t border-border bg-muted/30 px-4 py-2.5">
            {[
              { label: scorecard.periodType === "quarterly" ? `Quarterly earnings · ${scorecard.scorecardMonth}` : "Monthly earnings", value: formatCurrency(scorecard.baseEarnings) },
              scorecard.hours ? { label: `Hours worked${scorecard.periodType === "quarterly" ? " (qtr)" : ""}`, value: scorecard.hours.toFixed(2) } : null,
              scorecard.hourlyRate ? { label: "Hourly rate", value: formatCurrency(scorecard.hourlyRate) } : null,
              effectiveHourly ? { label: "Effective hourly", value: `$${effectiveHourly}` } : null,
              { label: "Bonus amount", value: formatCurrency(scorecard.bonusAmount), color: "var(--brick)" }
            ].filter(Boolean).map((item) => item && (
              <div key={item.label}>
                <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{item.label}</div>
                <div className="text-[13px] font-semibold tabular-nums" style={item.color ? { color: item.color } : undefined}>{item.value}</div>
              </div>
            ))}
          </div>
          <SplitNote goals={scorecard.goals} />
          <Table className="border-t border-border text-[12px]">
            <TableHeader className="bg-muted/40 [&_th]:h-8 [&_th]:px-2.5 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
              <TableRow className="hover:bg-transparent">
                <TableHead>Type</TableHead>
                <TableHead>Goal Name</TableHead>
                <TableHead className="text-center">Goal</TableHead>
                <TableHead className="text-center">Min</TableHead>
                <TableHead className="text-center">Weight</TableHead>
                <TableHead className="text-center">Actual</TableHead>
                <TableHead className="text-center">Achieve</TableHead>
                <TableHead className="text-right">Bonus</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:px-2.5 [&_td]:py-2">
              {scorecard.goals.map((goal) => (
                <TableRow key={goal.name} className="group">
                  <TableCell><TierBadge tier={goal.goalTier} /></TableCell>
                  <TableCell className="font-medium text-foreground">
                    <span className="flex items-center gap-1.5">{goal.name}<GoalScopeTags location={goal.location} department={goal.department} /></span>
                    {goal.split && (
                      <span className="mt-0.5 block text-[10.5px] font-normal text-muted-foreground">
                        {(goal.split.share * 100).toFixed(0)}% of production time · {goal.split.hours.toFixed(1)} hrs
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-center tabular-nums">{goal.target ?? "—"}</TableCell>
                  <TableCell className="text-center tabular-nums">{goal.min ?? "—"}</TableCell>
                  <TableCell className="text-center tabular-nums">{goal.weight.toFixed(1)}%</TableCell>
                  <TableCell className="text-center tabular-nums">{goal.actual ?? "—"}</TableCell>
                  <TableCell className="text-center font-semibold tabular-nums" style={{ color: goal.metMin ? (goal.achievement >= 100 ? "#2D6B1A" : "var(--brick)") : "#9B2C2C" }}>
                    {goal.achievement.toFixed(1)}%
                    {!goal.metMin && <span className="block text-[10.5px] font-normal" title="Below the minimum — this goal pays $0">Below min</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(goal.bonusContribution)}</TableCell>
                  <TableCell className="text-right">
                    <button
                      type="button"
                      title="Remove goal"
                      onClick={() => onDeleteGoal({ scorecardId: scorecard.id, goalName: goal.name })}
                      className="inline-flex size-6 items-center justify-center rounded-md text-[#9B2C2C] opacity-0 transition-opacity hover:bg-[#9B2C2C]/10 focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <X className="size-3.5" />
                    </button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  );
}

const CHART_COLORS = ["#C0392B","#2980B9","#27AE60","#8E44AD","#E67E22","#16A085","#D35400","#1A5276","#7B241C","#1B4F72"];

// Converts "April 2026" → "2026-04" reliably (no Date constructor parsing)
const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
function parseMonthLabel(label: string): string {
  if (!label) return "";
  if (/^\d{4}-\d{2}$/.test(label)) return label; // already ISO
  const [name, yearStr] = label.trim().split(" ");
  const m = MONTH_NAMES.indexOf(name);
  const y = parseInt(yearStr ?? "");
  if (m === -1 || isNaN(y)) return "";
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

// Newest period first, then by name. Month labels can't be sorted as text ("September" > "October").
function sortScorecardsNewestFirst<T extends { scorecardMonth: string; employeeName: string }>(scorecards: T[]): T[] {
  return [...scorecards].sort((a, b) =>
    historyPeriodKey(b.scorecardMonth).localeCompare(historyPeriodKey(a.scorecardMonth)) || a.employeeName.localeCompare(b.employeeName)
  );
}

function isQuarterLabel(label: string): boolean {
  return /^Q[1-4] \d{4}$/.test(label.trim());
}

// Historical Data report periods: "YYYY-MM" for months, "YYYY-Qn" for quarters.
function historyPeriodKey(label: string): string {
  const qm = label.trim().match(/^Q([1-4]) (\d{4})$/);
  return qm ? `${qm[2]}-Q${qm[1]}` : parseMonthLabel(label);
}

// Chronological order: a quarter sorts right after its last month.
function historyPeriodOrder(key: string): string {
  const qm = key.match(/^(\d{4})-Q([1-4])$/);
  return qm ? `${qm[1]}-${String(Number(qm[2]) * 3).padStart(2, "0")}-1` : `${key}-0`;
}

function sortHistoryPeriods(keys: string[]): string[] {
  return keys.sort((a, b) => historyPeriodOrder(a).localeCompare(historyPeriodOrder(b)));
}

function historyPeriodLabel(key: string): string {
  const qm = key.match(/^(\d{4})-Q([1-4])$/);
  return qm ? `Q${qm[2]} ${qm[1]}` : formatMonthLabel(key);
}

function shortMonthLabel(iso: string): string {
  const qm = iso.match(/^(\d{4})-Q([1-4])$/);
  if (qm) return `Q${qm[2]} '${qm[1].slice(2)}`;
  const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const [y, m] = iso.split("-").map(Number);
  if (!y || !m) return iso;
  return `${names[m - 1]} '${String(y).slice(2)}`;
}

function niceYTicks(min: number, max: number): number[] {
  const range = max - min || 1;
  const rawStep = range / 5;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / magnitude;
  const step = norm <= 1 ? magnitude : norm <= 2 ? 2 * magnitude : norm <= 5 ? 5 * magnitude : 10 * magnitude;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let t = start; t <= end + step * 0.001; t += step) ticks.push(Math.round(t * 1000) / 1000);
  return ticks;
}

function ReportControl({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="px-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function HistoryScreen(props: {
  filters: HistoryFilters;
  view: HistoryView;
  scorecards: Scorecard[];
  allScorecards: Scorecard[];
  readonly?: boolean;
  onFilters: (filters: HistoryFilters) => void;
  onView: (view: HistoryView) => void;
}) {
  // Report builder local state
  const [fromMonth, setFromMonth] = useState("");
  const [toMonth, setToMonth] = useState("");
  const [selLocation, setSelLocation] = useState("");
  const [selDept, setSelDept] = useState<string[]>([]);
  const [metric, setMetric] = useState<"achievement" | "bonus" | "goal">("achievement");
  const [metricGoal, setMetricGoal] = useState("");
  const [groupBy, setGroupBy] = useState<"employee" | "department" | "location">("employee");
  const [histCardOpenOverride, setHistCardOpenOverride] = useState<boolean | undefined>(undefined);
  const [histCardOpenNonce, setHistCardOpenNonce] = useState(0);
  // The range options change with the scorecard type (months vs quarters), so start over.
  useEffect(() => { setFromMonth(""); setToMonth(""); }, [props.filters.periodType]);

  // Options derived from all scorecards
  const allMonthIsos = useMemo(() =>
    sortHistoryPeriods(Array.from(new Set(props.allScorecards.map((sc) => historyPeriodKey(sc.scorecardMonth)))).filter(Boolean)),
    [props.allScorecards]
  );
  const allLocations = useMemo(() =>
    Array.from(new Set(props.allScorecards.map((sc) => sc.location).filter(Boolean))).sort(),
    [props.allScorecards]
  );
  const allDepts = useMemo(() =>
    Array.from(new Set(props.allScorecards.map((sc) => sc.department).filter(Boolean))).sort(),
    [props.allScorecards]
  );
  // Newest first; a quarter sits just above its last month.
  const periodOptions = useMemo(() =>
    Array.from(new Set(props.allScorecards.map((sc) => sc.scorecardMonth)))
      .sort((a, b) => historyPeriodOrder(historyPeriodKey(b)).localeCompare(historyPeriodOrder(historyPeriodKey(a)))),
    [props.allScorecards]
  );
  // Only people with a scorecard in the chosen period (Table/Cards) or range (Grid/Chart)
  // are listed, so nobody without data for that time shows up as an option.
  const isReportView = props.view === "grid" || props.view === "chart";
  const allEmployeeNames = useMemo(() =>
    Array.from(new Set(props.allScorecards
      .filter((sc) => {
        if (isReportView) {
          const order = historyPeriodOrder(historyPeriodKey(sc.scorecardMonth));
          if (fromMonth && order < historyPeriodOrder(fromMonth)) return false;
          if (toMonth && order > historyPeriodOrder(toMonth)) return false;
          return true;
        }
        return !props.filters.period || sc.scorecardMonth === props.filters.period;
      })
      .map((sc) => sc.employeeName))).sort(),
    [props.allScorecards, isReportView, fromMonth, toMonth, props.filters.period]
  );
  const allGoalNames = useMemo(() =>
    Array.from(new Set(props.allScorecards.flatMap((sc) => sc.goals.map((g) => g.name)))).sort(),
    [props.allScorecards]
  );

  // Employee selection is shared by every view; empty means all employees. Drop anyone
  // picked earlier who has no scorecard in the period now chosen (unless that's everyone
  // picked — an empty selection means all employees, so keep it and show no results).
  const selEmployees = props.filters.employees;
  useEffect(() => {
    const kept = selEmployees.filter((n) => allEmployeeNames.includes(n));
    if (kept.length && kept.length !== selEmployees.length) props.onFilters({ ...props.filters, employees: kept });
  }, [allEmployeeNames]); // eslint-disable-line react-hooks/exhaustive-deps
  const employeeOptions = useMemo(() => allEmployeeNames.map((n) => ({ value: n, label: n })), [allEmployeeNames]);
  const teamStatusPicker = (
    <Select value={props.filters.teamStatus} onValueChange={(v) => props.onFilters({ ...props.filters, teamStatus: v as HistoryFilters["teamStatus"], employees: [] })}>
      <SelectTrigger size="sm" className="min-w-[8.5rem] text-[12px]" aria-label="Team members"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="current">Current team</SelectItem>
        <SelectItem value="former">Former team</SelectItem>
        <SelectItem value="all">All team members</SelectItem>
      </SelectContent>
    </Select>
  );
  const periodTypePicker = (
    <Select value={props.filters.periodType} onValueChange={(v) => props.onFilters({ ...props.filters, periodType: v as HistoryFilters["periodType"], period: "" })}>
      <SelectTrigger size="sm" className="min-w-[8.5rem] text-[12px]" aria-label="Scorecard type"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">Monthly &amp; quarterly</SelectItem>
        <SelectItem value="monthly">Monthly</SelectItem>
        <SelectItem value="quarterly">Quarterly</SelectItem>
      </SelectContent>
    </Select>
  );
  const flaggedToggle = (
    <Button
      variant={props.filters.flaggedOnly ? "default" : "outline"}
      size="sm"
      className="h-8 text-[12px]"
      aria-pressed={props.filters.flaggedOnly}
      onClick={() => props.onFilters({ ...props.filters, flaggedOnly: !props.filters.flaggedOnly })}
    >
      <AlertTriangle className="size-3.5" /> 120%+ only
    </Button>
  );
  const employeePicker = (triggerClassName: string) => (
    <MultiSelectDropdown
      label="All employees"
      emptyLabel="All employees"
      triggerClassName={triggerClassName}
      options={employeeOptions}
      selected={selEmployees}
      onChange={(values) => props.onFilters({ ...props.filters, employees: values.length === employeeOptions.length ? [] : values })}
    />
  );

  // Filtered scorecards for report views
  const reportScorecards = useMemo(() =>
    props.allScorecards.filter((sc) => {
      const order = historyPeriodOrder(historyPeriodKey(sc.scorecardMonth));
      if (fromMonth && order < historyPeriodOrder(fromMonth)) return false;
      if (toMonth && order > historyPeriodOrder(toMonth)) return false;
      if (selLocation && sc.location !== selLocation) return false;
      if (selDept.length && !selDept.includes(sc.department || "")) return false;
      if (selEmployees.length && !selEmployees.includes(sc.employeeName)) return false;
      return true;
    }),
    [props.allScorecards, fromMonth, toMonth, selLocation, selDept, selEmployees]
  );

  const reportMonths = useMemo(() =>
    sortHistoryPeriods(Array.from(new Set(reportScorecards.map((sc) => historyPeriodKey(sc.scorecardMonth)))).filter(Boolean)),
    [reportScorecards]
  );

  const groupKeys = useMemo(() => {
    if (groupBy === "employee") return Array.from(new Set(reportScorecards.map((sc) => sc.employeeName))).sort();
    if (groupBy === "department") return Array.from(new Set(reportScorecards.map((sc) => sc.department).filter(Boolean))).sort();
    return Array.from(new Set(reportScorecards.map((sc) => sc.location).filter(Boolean))).sort();
  }, [reportScorecards, groupBy]);

  function getMetricValue(sc: Scorecard): number | null {
    if (metric === "achievement") return sc.weightedAchievement;
    if (metric === "bonus") return sc.bonusAmount;
    if (metric === "goal" && metricGoal) {
      const g = sc.goals.find((g) => g.name === metricGoal);
      return g ? g.achievement : null;
    }
    return null;
  }

  function getGroupMonthValue(groupKey: string, isoMonth: string): number | null {
    const scs = reportScorecards.filter((sc) => {
      if (historyPeriodKey(sc.scorecardMonth) !== isoMonth) return false;
      if (groupBy === "employee") return sc.employeeName === groupKey;
      if (groupBy === "department") return sc.department === groupKey;
      return sc.location === groupKey;
    });
    const vals = scs.map(getMetricValue).filter((v): v is number => v !== null);
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }

  const isPercent = metric === "achievement" || metric === "goal";
  const isCurrency = metric === "bonus";
  const metricLabel = metric === "achievement" ? "Achievement %" : metric === "bonus" ? "Bonus Amount" : (metricGoal || "Goal Achievement") + " %";

  function formatMetric(v: number | null): string {
    if (v === null) return "—";
    if (isPercent) return v.toFixed(1) + "%";
    if (isCurrency) return formatCurrency(v);
    return v.toFixed(1);
  }

  function cellBg(v: number | null): string {
    if (v === null) return "transparent";
    if (isPercent) {
      if (v >= 100) return "rgba(45,107,26,0.13)";
      if (v >= 80) return "rgba(230,126,34,0.10)";
      return "rgba(192,57,43,0.08)";
    }
    return v > 0 ? "rgba(45,107,26,0.08)" : "transparent";
  }
  function cellFg(v: number | null): string {
    if (v === null) return "var(--text-muted)";
    if (isPercent) {
      if (v >= 100) return "#2D6B1A";
      if (v >= 80) return "#7A4400";
      return "var(--brick)";
    }
    return "var(--text)";
  }


  const VIEW_BTNS: { key: HistoryView; label: string }[] = [
    { key: "table", label: "Table" },
    { key: "grid", label: "Grid" },
    { key: "chart", label: "Chart" },
    { key: "scorecard", label: "Cards" },
  ];

  return (
    <div className="screen active">
      {/* View toggle header */}
      <section style={{ background: "transparent", border: "none", boxShadow: "none", padding: 0, marginBottom: 12 }}>
        <Tabs value={props.view} onValueChange={(v) => props.onView(v as HistoryView)}>
          <TabsList className="h-8">
            {VIEW_BTNS.map(({ key, label }) => (
              <TabsTrigger
                key={key}
                value={key}
                data-testid={key === "scorecard" ? "history-scorecard-view" : undefined}
                className="px-3 text-[12px] data-[state=active]:bg-card data-[state=active]:text-foreground"
              >{label}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </section>

      {/* TABLE view — existing filter + flat list */}
      {props.view === "table" && (
        <>
          {!props.readonly && (
            <section style={{ padding: 0 }} className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input value={props.filters.search} onChange={(e) => props.onFilters({ ...props.filters, search: e.target.value })} placeholder="Search employee, location…" className="h-8 w-[220px] pl-8 text-[12px]" />
                </div>
                <Separator orientation="vertical" className="mx-0.5 hidden h-5 sm:block" />
                {teamStatusPicker}
                {periodTypePicker}
                {employeePicker("min-w-[9rem]")}
                {flaggedToggle}
                <Select value={props.filters.period || ALL_LOCATIONS} onValueChange={(v) => props.onFilters({ ...props.filters, period: v === ALL_LOCATIONS ? "" : v })}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>All periods</SelectItem>
                    {periodOptions.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={props.filters.location || ALL_LOCATIONS} onValueChange={(v) => props.onFilters({ ...props.filters, location: v === ALL_LOCATIONS ? "" : v })}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
                    <SelectItem value="Utah">Utah</SelectItem>
                    <SelectItem value="Georgia">Georgia</SelectItem>
                    <SelectItem value="Remote">Remote</SelectItem>
                  </SelectContent>
                </Select>
                <MultiSelectDropdown
                  label="All departments"
                  emptyLabel="All departments"
                  triggerClassName="min-w-[8rem] text-[12px]"
                  options={departments.map((d) => ({ value: d, label: d }))}
                  selected={props.filters.departments}
                  onChange={(values) => props.onFilters({ ...props.filters, departments: values.length === departments.length ? [] : values })}
                />
                <Select value={props.filters.goal || ALL_LOCATIONS} onValueChange={(v) => props.onFilters({ ...props.filters, goal: v === ALL_LOCATIONS ? "" : v })}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>All goals</SelectItem>
                    {allGoalNames.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </section>
          )}
          <section style={{ padding: 0 }} className="overflow-hidden">
            <Table className="text-[12.5px]">
              <TableHeader className="bg-muted/40 [&_th]:h-9 [&_th]:px-3 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
                <TableRow className="hover:bg-transparent">
                  <TableHead>Employee</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead className="text-right">Achievement</TableHead>
                  <TableHead className="text-right">Bonus</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_td]:px-3 [&_td]:py-2.5">
                {props.scorecards.map((sc) => (
                  <TableRow key={sc.id}>
                    <TableCell className="font-medium text-foreground">
                      {sc.employeeName}
                      {sc.flag120 && <Badge variant="accent" className="ml-2 align-middle"><AlertTriangle />120%+</Badge>}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{sc.scorecardMonth}</TableCell>
                    <TableCell className="text-muted-foreground">{sc.department}</TableCell>
                    <TableCell className="text-muted-foreground">{sc.location}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums" style={{ color: sc.weightedAchievement >= 100 ? "#2D6B1A" : "var(--brick)" }}>{sc.weightedAchievement.toFixed(1)}%</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(sc.bonusAmount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {!props.scorecards.length && <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No scorecards match the current filters.</div>}
          </section>
          {!props.readonly && (
            <div className="mt-3 flex justify-end">
              <Button variant="outline" size="sm" className="text-[12px]" onClick={() => downloadCsv(scorecardsToCsv(props.scorecards), "scorecards-history.csv")}>
                <Download className="size-3.5" /> Export filtered results CSV
              </Button>
            </div>
          )}
        </>
      )}

      {/* CARDS view */}
      {props.view === "scorecard" && (
        <>
          {!props.readonly && (
            <section style={{ padding: 0 }} className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 p-2.5">
                {teamStatusPicker}
                {periodTypePicker}
                {employeePicker("min-w-[9rem]")}
                {flaggedToggle}
                <Select value={props.filters.period || ALL_LOCATIONS} onValueChange={(v) => props.onFilters({ ...props.filters, period: v === ALL_LOCATIONS ? "" : v })}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>All periods</SelectItem>
                    {periodOptions.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={props.filters.location || ALL_LOCATIONS} onValueChange={(v) => props.onFilters({ ...props.filters, location: v === ALL_LOCATIONS ? "" : v })}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
                    <SelectItem value="Utah">Utah</SelectItem>
                    <SelectItem value="Georgia">Georgia</SelectItem>
                    <SelectItem value="Remote">Remote</SelectItem>
                  </SelectContent>
                </Select>
                <MultiSelectDropdown
                  label="All departments"
                  emptyLabel="All departments"
                  triggerClassName="min-w-[8rem] text-[12px]"
                  options={departments.map((d) => ({ value: d, label: d }))}
                  selected={props.filters.departments}
                  onChange={(values) => props.onFilters({ ...props.filters, departments: values.length === departments.length ? [] : values })}
                />
              </div>
            </section>
          )}
          <section style={{ background: "transparent", border: "none", boxShadow: "none", padding: 0 }}>
            {props.scorecards.length > 0 && (
              <div className="flex justify-end gap-1 px-0.5 pb-2">
                <button className="text-[11px] text-muted-foreground hover:text-foreground transition-colors" onClick={() => { setHistCardOpenOverride(true); setHistCardOpenNonce((n) => n + 1); }}>Open all</button>
                <span className="text-[11px] text-muted-foreground">·</span>
                <button className="text-[11px] text-muted-foreground hover:text-foreground transition-colors" onClick={() => { setHistCardOpenOverride(false); setHistCardOpenNonce((n) => n + 1); }}>Close all</button>
              </div>
            )}
            <div className="scorecard-list" style={{ padding: 0 }}>{props.scorecards.map((sc, scIdx) => <ScorecardCard key={sc.id} scorecard={sc} onDeleteGoal={() => {}} onApprove={() => {}} onReturn={() => {}} openOverride={histCardOpenOverride} openOverrideNonce={histCardOpenNonce} openOverrideIndex={scIdx} />)}</div>
            {!props.scorecards.length && <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No scorecards match the current filters.</div>}
          </section>
        </>
      )}

      {/* REPORT BUILDER — Grid & Chart */}
      {(props.view === "grid" || props.view === "chart") && (
        <>
          {/* Config bar */}
          <section style={{ padding: 0 }} className="overflow-hidden">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2 p-3">
              <ReportControl label="From">
                <Select value={fromMonth || ALL_LOCATIONS} onValueChange={(v) => setFromMonth(v === ALL_LOCATIONS ? "" : v)}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>Earliest</SelectItem>
                    {allMonthIsos.map((m) => <SelectItem key={m} value={m}>{historyPeriodLabel(m)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </ReportControl>
              <ReportControl label="To">
                <Select value={toMonth || ALL_LOCATIONS} onValueChange={(v) => setToMonth(v === ALL_LOCATIONS ? "" : v)}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>Latest</SelectItem>
                    {allMonthIsos.map((m) => <SelectItem key={m} value={m}>{historyPeriodLabel(m)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </ReportControl>
              <ReportControl label="Location">
                <Select value={selLocation || ALL_LOCATIONS} onValueChange={(v) => setSelLocation(v === ALL_LOCATIONS ? "" : v)}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
                    {allLocations.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                  </SelectContent>
                </Select>
              </ReportControl>
              <ReportControl label="Department">
                <MultiSelectDropdown
                  label="All departments"
                  emptyLabel="All departments"
                  triggerClassName="min-w-[8rem] text-[12px]"
                  options={allDepts.map((d) => ({ value: d, label: d }))}
                  selected={selDept}
                  onChange={(values) => setSelDept(values.length === allDepts.length ? [] : values)}
                />
              </ReportControl>
              <ReportControl label="Team members">
                {teamStatusPicker}
              </ReportControl>
              <ReportControl label="Scorecard type">
                {periodTypePicker}
              </ReportControl>
              <ReportControl label="Employee">
                {employeePicker("min-w-[9rem]")}
              </ReportControl>
              <ReportControl label="Group by">
                <Select value={groupBy} onValueChange={(v) => setGroupBy(v as "employee" | "department" | "location")}>
                  <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="employee">Employee</SelectItem>
                    <SelectItem value="department">Department</SelectItem>
                    <SelectItem value="location">Location</SelectItem>
                  </SelectContent>
                </Select>
              </ReportControl>
              <ReportControl label="Metric">
                <Select value={metric} onValueChange={(v) => { setMetric(v as "achievement" | "bonus" | "goal"); setMetricGoal(""); }}>
                  <SelectTrigger size="sm" className="min-w-[9rem] text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="achievement">Achievement %</SelectItem>
                    <SelectItem value="bonus">Bonus Amount</SelectItem>
                    <SelectItem value="goal">Goal Achievement</SelectItem>
                  </SelectContent>
                </Select>
              </ReportControl>
              {metric === "goal" && (
                <ReportControl label="Goal Name">
                  <Select value={metricGoal || undefined} onValueChange={(v) => setMetricGoal(v)}>
                    <SelectTrigger size="sm" className="min-w-[9rem] text-[12px]"><SelectValue placeholder="Select a goal…" /></SelectTrigger>
                    <SelectContent>
                      {allGoalNames.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </ReportControl>
              )}
            </div>
          </section>

          {/* GRID — pivot table */}
          {props.view === "grid" && (
            <section style={{ padding: 0 }} className="overflow-hidden">
              <div className="flex items-baseline gap-2 border-b border-border px-3 py-2.5">
                <h2 className="text-[13px] font-semibold text-foreground">{metricLabel}</h2>
                <span className="text-[11.5px] text-muted-foreground">by {groupBy} × month</span>
              </div>
              {reportMonths.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No submitted scorecards in this range.</div>
              ) : (
                <Table style={{ minWidth: `${160 + reportMonths.length * 110}px` }} className="text-[12px]">
                  <TableHeader className="bg-muted/40 [&_th]:h-8 [&_th]:px-3 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="sticky left-0 z-20 bg-[var(--surface2)]" style={{ minWidth: 150 }}>{groupBy.charAt(0).toUpperCase() + groupBy.slice(1)}</TableHead>
                      {reportMonths.map((m) => <TableHead key={m} className="text-right tabular-nums">{shortMonthLabel(m)}</TableHead>)}
                      <TableHead className="border-l border-border text-right tabular-nums">AVG</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="[&_td]:px-3 [&_td]:py-2">
                    {groupKeys.map((key) => {
                      const vals = reportMonths.map((m) => getGroupMonthValue(key, m));
                      const defined = vals.filter((v): v is number => v !== null);
                      const avg = defined.length ? defined.reduce((a, b) => a + b, 0) / defined.length : null;
                      return (
                        <TableRow key={key} className="hover:bg-transparent">
                          <TableCell className="sticky left-0 z-10 bg-card font-medium text-foreground">{key}</TableCell>
                          {vals.map((v, i) => (
                            <TableCell key={i} className="text-right tabular-nums" style={{ background: cellBg(v), color: cellFg(v), fontWeight: v !== null ? 600 : 400 }}>
                              {formatMetric(v)}
                            </TableCell>
                          ))}
                          <TableCell className="border-l border-border text-right font-bold tabular-nums" style={{ background: cellBg(avg), color: cellFg(avg) }}>
                            {formatMetric(avg)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </section>
          )}

          {/* CHART — SVG line graph */}
          {props.view === "chart" && (
            <section>
              <div className="mb-3 flex items-baseline gap-2">
                <h2 className="text-[13px] font-semibold text-foreground">{metricLabel}</h2>
                <span className="text-[11.5px] text-muted-foreground">over time · by {groupBy}</span>
              </div>
              {reportMonths.length < 2 || groupKeys.length === 0 ? (
                <div className="px-4 py-8 text-center text-[13px] text-muted-foreground">Select a range with at least 2 months of submitted scorecards to draw a chart.</div>
              ) : (
                <ReportLineChart
                  months={reportMonths}
                  groupKeys={groupKeys}
                  getValue={getGroupMonthValue}
                  formatValue={formatMetric}
                  isPercent={isPercent}
                  isCurrency={isCurrency}
                />
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function ReportLineChart({
  months, groupKeys, getValue, formatValue, isPercent, isCurrency,
}: {
  months: string[];
  groupKeys: string[];
  getValue: (groupKey: string, isoMonth: string) => number | null;
  formatValue: (v: number | null) => string;
  isPercent: boolean;
  isCurrency: boolean;
}) {
  const series = groupKeys.map((key, i) => ({
    key,
    color: CHART_COLORS[i % CHART_COLORS.length],
    values: months.map((m) => getValue(key, m)),
  }));

  const allVals = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  if (!allVals.length) return <div className="no-goals-msg" style={{ display: "block" }}>No data to chart.</div>;

  const dataMax = Math.max(...allVals);
  const dataMin = Math.min(0, ...allVals);
  const ticks = niceYTicks(dataMin, dataMax * 1.08);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];

  const W = 760, H = 300;
  const pad = { top: 18, right: 24, bottom: 52, left: 62 };
  const cW = W - pad.left - pad.right;
  const cH = H - pad.top - pad.bottom;

  function xPos(i: number) { return pad.left + (months.length > 1 ? (i / (months.length - 1)) * cW : cW / 2); }
  function yPos(v: number) { return pad.top + cH - ((v - yMin) / (yMax - yMin)) * cH; }

  // Label every month up to a year's worth; past that, every few months so labels don't overlap.
  const labelEvery = Math.max(1, Math.ceil(months.length / 12));

  function yLabel(t: number): string {
    if (isPercent) return t.toFixed(0) + "%";
    if (isCurrency) return t >= 1000 ? "$" + (t / 1000).toFixed(0) + "k" : "$" + t;
    return t.toFixed(0);
  }

  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", minWidth: 400, display: "block" }}>
          {/* Horizontal grid lines + Y labels */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={W - pad.right} y1={yPos(t)} y2={yPos(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={pad.left - 8} y={yPos(t) + 4} textAnchor="end" fontSize={10} fontFamily="monospace" fill="#999">{yLabel(t)}</text>
            </g>
          ))}
          {/* X labels */}
          {months.map((m, i) => i % labelEvery === 0 && (
            <text key={m} x={xPos(i)} y={H - pad.bottom + 16} textAnchor="middle" fontSize={10} fontFamily="monospace" fill="#999">{shortMonthLabel(m)}</text>
          ))}
          {/* Axes */}
          <line x1={pad.left} x2={pad.left} y1={pad.top} y2={H - pad.bottom} stroke="#ccc" strokeWidth={1.5} />
          <line x1={pad.left} x2={W - pad.right} y1={H - pad.bottom} y2={H - pad.bottom} stroke="#ccc" strokeWidth={1.5} />
          {/* Series */}
          {series.map((s) => {
            let d = "";
            let open = false;
            s.values.forEach((v, i) => {
              if (v === null) { open = false; return; }
              const x = xPos(i), y = yPos(v);
              d += open ? ` L ${x} ${y}` : `M ${x} ${y}`;
              open = true;
            });
            return (
              <g key={s.key}>
                {d && <path d={d} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
                {s.values.map((v, i) => v !== null && (
                  <g key={i}>
                    <circle cx={xPos(i)} cy={yPos(v)} r={5} fill="#fff" stroke={s.color} strokeWidth={2} />
                    <title>{s.key} · {shortMonthLabel(months[i])}: {formatValue(v)}</title>
                  </g>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      {/* Legend */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", justifyContent: "center", paddingTop: "8px", paddingBottom: "4px" }}>
        {series.map((s) => (
          <div key={s.key} style={{ display: "flex", alignItems: "center", gap: "7px", fontSize: "12px", fontFamily: "var(--sans)", color: "var(--text)" }}>
            <svg width={20} height={3} style={{ flexShrink: 0 }}>
              <line x1={0} y1={1.5} x2={20} y2={1.5} stroke={s.color} strokeWidth={2.5} />
              <circle cx={10} cy={1.5} r={3} fill="#fff" stroke={s.color} strokeWidth={2} />
            </svg>
            {s.key}
          </div>
        ))}
      </div>
    </div>
  );
}

type PayMetric = "effective" | "bonus" | "base";
const PAY_METRICS: { key: PayMetric; label: string }[] = [
  { key: "effective", label: "Effective hourly rate" },
  { key: "bonus", label: "Bonus per hour" },
  { key: "base", label: "Base hourly rate" },
];

function formatRate(v: number | null) {
  return v === null ? "—" : formatCurrency(v);
}

function payMetricValue(totals: PayTotals | null, metric: PayMetric) {
  if (!totals) return null;
  return metric === "effective" ? totals.effectiveRate : metric === "bonus" ? totals.bonusPerHour : totals.baseRate;
}

function previousIsoMonth(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

function PayDelta({ pct, label }: { pct: number | null; label?: string }) {
  if (pct === null || Math.abs(pct) < 0.05) return null;
  const up = pct > 0;
  return (
    <span className="text-[10.5px] font-medium tabular-nums" style={{ color: up ? "#2D6B1A" : "var(--brick)" }} title={label}>
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

// Admin report: hourly rate + scorecard bonus ÷ hours worked, month to month and year to year.
function PayReportScreen({ scorecards, rippling }: { scorecards: Scorecard[]; rippling: Record<string, Employee[]> }) {
  // Older scorecards often didn't save hours or a rate, so those come from that month's Rippling upload.
  const { entries, skipped } = useMemo(() => buildPayReport(scorecards, payrollLookupFromRippling(rippling)), [scorecards, rippling]);
  const skippedNotes = (Object.keys(skipped) as PaySkipReason[])
    .filter((reason) => reason !== "notFinal" && skipped[reason] > 0)
    .map((reason) => `${skipped[reason]} ${PAY_SKIP_LABELS[reason]}`);
  const [year, setYear] = useState("");
  const [dept, setDept] = useState("");
  const [location, setLocation] = useState("");
  const [search, setSearch] = useState("");
  const [metric, setMetric] = useState<PayMetric>("effective");
  const [selected, setSelected] = useState("");

  const departments = useMemo(() => Array.from(new Set(entries.map((e) => e.department).filter(Boolean))).sort(), [entries]);
  const locations = useMemo(() => Array.from(new Set(entries.map((e) => e.location).filter(Boolean))).sort(), [entries]);
  const scoped = useMemo(() => entries.filter((e) => (!dept || e.department === dept) && (!location || e.location === location)), [entries, dept, location]);
  const years = useMemo(() => reportYears(scoped), [scoped]);
  const activeYear = years.includes(year) ? year : years[0] || String(new Date().getFullYear());
  const prevYear = String(Number(activeYear) - 1);
  const months = Array.from({ length: 12 }, (_, i) => `${activeYear}-${String(i + 1).padStart(2, "0")}`);
  const metricLabel = PAY_METRICS.find((m) => m.key === metric)!.label;

  const byEmployee = useMemo(() => {
    const map = new Map<string, PayReportEntry[]>();
    for (const e of scoped) map.set(e.employeeName, [...(map.get(e.employeeName) || []), e]);
    return map;
  }, [scoped]);

  function monthTotals(list: PayReportEntry[], iso: string) {
    const inMonth = entriesForMonth(list, iso);
    return inMonth.length ? payTotals(inMonth) : null;
  }
  function yearTotals(list: PayReportEntry[], y: string) {
    const inYear = entriesForYear(list, y);
    return inYear.length ? payTotals(inYear) : null;
  }

  const query = search.trim().toLowerCase();
  const names = Array.from(byEmployee.keys())
    .filter((name) => entriesForYear(byEmployee.get(name)!, activeYear).length > 0)
    .filter((name) => !query || name.toLowerCase().includes(query))
    .sort((a, b) => a.localeCompare(b));
  const selectedName = selected && byEmployee.has(selected) ? selected : "";
  const focus = selectedName ? byEmployee.get(selectedName)! : scoped;

  const teamYear = yearTotals(scoped, activeYear);
  const teamPrevYear = yearTotals(scoped, prevYear);
  const monthsWithData = months.filter((m) => entriesForMonth(scoped, m).length > 0);
  const latestMonth = monthsWithData[monthsWithData.length - 1];
  const latestTotals = latestMonth ? monthTotals(scoped, latestMonth) : null;
  const priorToLatest = latestMonth ? monthTotals(scoped, previousIsoMonth(latestMonth)) : null;

  // Every month from the first to the last scorecard in scope, for the trend chart.
  const chartMonths = useMemo(() => {
    const all = focus.flatMap((e) => e.months).sort();
    if (!all.length) return [];
    const out: string[] = [];
    for (let m = all[0]; m <= all[all.length - 1]; m = nextIsoMonth(m)) out.push(m);
    return out;
  }, [focus]);
  const chartValue = (key: string, iso: string) => {
    const t = monthTotals(focus, iso);
    return key === "Effective rate" ? t?.effectiveRate ?? null : t?.baseRate ?? null;
  };

  const focusYears = reportYears(focus).slice().reverse();
  const focusPeriods = selectedName ? byEmployee.get(selectedName)! : [];

  function exportCsv() {
    const rows: unknown[][] = [["Employee", "Department", "Location", "Pay type", "Period", "Hours", "Base rate", "Base pay", "Bonus", "Bonus per hour", "Effective rate"]];
    for (const e of scoped) rows.push([e.employeeName, e.department, e.location, e.payType, e.period, e.hours.toFixed(2), e.baseRate.toFixed(2), e.basePay.toFixed(2), e.bonus.toFixed(2), e.bonusPerHour.toFixed(2), e.effectiveRate.toFixed(2)]);
    downloadCsv(toCsv(rows), "effective-hourly-pay.csv");
  }

  function rateCell(v: number | null, prev: number | null, quarterly: boolean, key: string) {
    return (
      <TableCell key={key} className="text-right tabular-nums">
        {v === null ? <span className="text-muted-foreground">—</span> : (
          <div className="flex flex-col items-end leading-tight">
            <span className="font-semibold text-foreground">
              {formatRate(v)}{quarterly && <sup className="ml-0.5 text-[9px] font-medium text-muted-foreground" title="Quarterly scorecard: the quarter's rate">Q</sup>}
            </span>
            <PayDelta pct={changePct(v, prev)} label="vs previous month" />
          </div>
        )}
      </TableCell>
    );
  }

  function gridRow(name: string, list: PayReportEntry[], team = false) {
    const vals = months.map((m) => payMetricValue(monthTotals(list, m), metric));
    const quarterly = months.map((m) => entriesForMonth(list, m).some((e) => e.periodType === "quarterly"));
    const decPrev = payMetricValue(monthTotals(list, `${prevYear}-12`), metric);
    const yr = payMetricValue(yearTotals(list, activeYear), metric);
    const prevYr = payMetricValue(yearTotals(list, prevYear), metric);
    const yoy = changePct(yr, prevYr);
    const isSelected = !team && name === selectedName;
    return (
      <TableRow
        key={team ? "__team__" : name}
        onClick={team ? undefined : () => setSelected(isSelected ? "" : name)}
        className={cn(team ? "bg-muted/30 hover:bg-muted/30" : "cursor-pointer", isSelected && "bg-primary/5")}
        data-testid={team ? "pay-team-row" : "pay-row"}
      >
        <TableCell className={cn("sticky left-0 z-10 font-medium text-foreground", team || isSelected ? "bg-[var(--surface2)]" : "bg-card")}>
          {team ? "Team (hours-weighted)" : name}
        </TableCell>
        {vals.map((v, i) => rateCell(v, i === 0 ? decPrev : vals[i - 1], quarterly[i], months[i]))}
        <TableCell className="border-l border-border text-right font-bold tabular-nums">{formatRate(yr)}</TableCell>
        <TableCell className="text-right tabular-nums text-muted-foreground">{formatRate(prevYr)}</TableCell>
        <TableCell className="text-right tabular-nums">{yoy === null ? <span className="text-muted-foreground">—</span> : <PayDelta pct={yoy} label={`${activeYear} vs ${prevYear}`} />}</TableCell>
      </TableRow>
    );
  }

  const headerClass = "bg-muted/40 [&_th]:h-8 [&_th]:px-3 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground";

  return (
    <div className="screen active">
      <section style={{ padding: 0 }} className="overflow-hidden">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2 p-3">
          <ReportControl label="Year">
            <Select value={activeYear} onValueChange={setYear}>
              <SelectTrigger size="sm" className="min-w-[6rem] text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>{(years.length ? years : [activeYear]).map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
            </Select>
          </ReportControl>
          <ReportControl label="Department">
            <Select value={dept || ALL_LOCATIONS} onValueChange={(v) => setDept(v === ALL_LOCATIONS ? "" : v)}>
              <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_LOCATIONS}>All departments</SelectItem>
                {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </ReportControl>
          <ReportControl label="Location">
            <Select value={location || ALL_LOCATIONS} onValueChange={(v) => setLocation(v === ALL_LOCATIONS ? "" : v)}>
              <SelectTrigger size="sm" className="min-w-[8rem] text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
                {locations.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </ReportControl>
          <ReportControl label="Show">
            <Select value={metric} onValueChange={(v) => setMetric(v as PayMetric)}>
              <SelectTrigger size="sm" className="min-w-[10rem] text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>{PAY_METRICS.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
          </ReportControl>
          <ReportControl label="Search">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Team member" className="h-8 w-[11rem] text-[12px]" />
          </ReportControl>
          <Button variant="outline" size="sm" className="ml-auto h-8 text-[12px]" onClick={exportCsv} disabled={!scoped.length}>
            <Download className="size-3.5" /> Export CSV
          </Button>
        </div>
      </section>

      {!entries.length ? (
        <section className="px-4 py-8 text-center text-[13px] text-muted-foreground">
          No approved scorecards with hours yet. Effective pay shows up here once scorecards are submitted and approved.
        </section>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile
              label={`${activeYear} effective rate`}
              value={formatRate(teamYear?.effectiveRate ?? null)}
              sub={teamPrevYear
                ? <>{formatRate(teamPrevYear.effectiveRate)} in {prevYear} <PayDelta pct={changePct(teamYear?.effectiveRate ?? null, teamPrevYear.effectiveRate)} /></>
                : `No ${prevYear} scorecards to compare`}
              accent
            />
            <KpiTile
              label="Bonus adds"
              value={<>{formatRate(teamYear?.bonusPerHour ?? null)}<span className="text-[13px] font-medium text-muted-foreground"> /hr</span></>}
              sub={teamYear ? `${formatCurrency(teamYear.bonus)} bonus over ${formatNumber(Math.round(teamYear.hours))} hours` : undefined}
            />
            <KpiTile
              label="Base rate"
              value={formatRate(teamYear?.baseRate ?? null)}
              sub={teamYear ? `${formatCurrency(teamYear.basePay)} base pay in ${activeYear}` : undefined}
            />
            <KpiTile
              label={latestMonth ? `${shortMonthLabel(latestMonth)} effective rate` : "Latest month"}
              value={formatRate(latestTotals?.effectiveRate ?? null)}
              sub={latestTotals
                ? (priorToLatest
                  ? <>{formatRate(priorToLatest.effectiveRate)} the month before <PayDelta pct={changePct(latestTotals.effectiveRate, priorToLatest.effectiveRate)} /></>
                  : "No prior month to compare")
                : `No ${activeYear} scorecards`}
            />
          </div>

          <section style={{ padding: 0 }} className="overflow-hidden">
            <div className="flex flex-wrap items-baseline gap-2 border-b border-border px-3 py-2.5">
              <h2 className="text-[13px] font-semibold text-foreground">{metricLabel}</h2>
              <span className="text-[11.5px] text-muted-foreground">by team member × month · {activeYear} · click a name to see their trend</span>
            </div>
            {/* inline-size containment keeps the wide month grid scrolling here instead of widening the page */}
            <div className="overflow-x-auto" style={{ contain: "inline-size" }}>
              <Table style={{ minWidth: `${190 + 12 * 82 + 3 * 92}px` }} className="text-[12px]">
                <TableHeader className={headerClass}>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="sticky left-0 z-20 bg-[var(--surface2)]" style={{ minWidth: 180 }}>Team member</TableHead>
                    {months.map((m) => <TableHead key={m} className="text-right">{shortMonthLabel(m).split(" ")[0]}</TableHead>)}
                    <TableHead className="border-l border-border text-right">{activeYear}</TableHead>
                    <TableHead className="text-right">{prevYear}</TableHead>
                    <TableHead className="text-right">YoY</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="[&_td]:px-3 [&_td]:py-2">
                  {gridRow("", scoped, true)}
                  {names.map((name) => gridRow(name, byEmployee.get(name)!))}
                  {!names.length && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={16} className="py-6 text-center text-muted-foreground">No team members match.</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            <div className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
              Effective rate = hourly rate + bonus ÷ hours worked (salaried: base earnings ÷ hours). Team and yearly figures are weighted by hours. <sup>Q</sup> marks a quarterly scorecard, whose rate covers all three months. Includes approved scorecards from Resin, Recreation, Design, Fulfillment, Preservation and Client Care; when a scorecard didn't save hours or a rate, that month's Rippling upload is used. {entries.length} scorecard{entries.length === 1 ? "" : "s"} included{skippedNotes.length ? <> · left out: {skippedNotes.join(", ")}</> : null}.
            </div>
          </section>

          <section>
            <div className="mb-3 flex flex-wrap items-baseline gap-2">
              <h2 className="text-[13px] font-semibold text-foreground">{selectedName || "Team"} · month to month</h2>
              {selectedName && <button type="button" className="text-[11.5px] text-primary underline-offset-2 hover:underline" onClick={() => setSelected("")}>Back to team</button>}
            </div>
            {chartMonths.length < 2 ? (
              <div className="px-4 py-8 text-center text-[13px] text-muted-foreground">At least two months of scorecards are needed to draw a trend.</div>
            ) : (
              <ReportLineChart months={chartMonths} groupKeys={["Effective rate", "Base rate"]} getValue={chartValue} formatValue={formatRate} isPercent={false} isCurrency />
            )}
          </section>

          <section style={{ padding: 0 }} className="overflow-hidden">
            <div className="flex items-baseline gap-2 border-b border-border px-3 py-2.5">
              <h2 className="text-[13px] font-semibold text-foreground">{selectedName || "Team"} · year over year</h2>
            </div>
            <Table className="text-[12px]">
              <TableHeader className={headerClass}>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Year</TableHead>
                  <TableHead className="text-right">Hours</TableHead>
                  <TableHead className="text-right">Base rate</TableHead>
                  <TableHead className="text-right">Bonus paid</TableHead>
                  <TableHead className="text-right">Bonus / hr</TableHead>
                  <TableHead className="text-right">Effective rate</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_td]:px-3 [&_td]:py-2">
                {focusYears.map((y) => {
                  const t = payTotals(entriesForYear(focus, y));
                  const prev = yearTotals(focus, String(Number(y) - 1));
                  return (
                    <TableRow key={y} className="hover:bg-transparent">
                      <TableCell className="font-medium">{y}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(Math.round(t.hours))}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatRate(t.baseRate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(t.bonus)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatRate(t.bonusPerHour)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatRate(t.effectiveRate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{prev ? <PayDelta pct={changePct(t.effectiveRate, prev.effectiveRate)} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </section>

          {selectedName && (
            <section style={{ padding: 0 }} className="overflow-hidden">
              <div className="flex items-baseline gap-2 border-b border-border px-3 py-2.5">
                <h2 className="text-[13px] font-semibold text-foreground">{selectedName} · each scorecard</h2>
              </div>
              <div className="overflow-x-auto">
                <Table className="text-[12px]">
                  <TableHeader className={headerClass}>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Period</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead className="text-right">Hours</TableHead>
                      <TableHead className="text-right">Base rate</TableHead>
                      <TableHead className="text-right">Bonus</TableHead>
                      <TableHead className="text-right">Bonus / hr</TableHead>
                      <TableHead className="text-right">Effective rate</TableHead>
                      <TableHead className="text-right">Change</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="[&_td]:px-3 [&_td]:py-2">
                    {focusPeriods.slice().reverse().map((e, i, list) => (
                      <TableRow key={e.scorecardId} className="hover:bg-transparent">
                        <TableCell className="font-medium">{e.period}</TableCell>
                        <TableCell className="text-muted-foreground">{e.department}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatNumber(Math.round(e.hours * 100) / 100)}
                          {e.hoursFromRippling && <span className="ml-1 text-[10px] text-muted-foreground" title="This scorecard didn't save hours, so they come from the Rippling upload">Rippling</span>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatRate(e.baseRate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCurrency(e.bonus)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatRate(e.bonusPerHour)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{formatRate(e.effectiveRate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{list[i + 1] ? <PayDelta pct={changePct(e.effectiveRate, list[i + 1].effectiveRate)} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function RipplingScreen(props: {
  defaultMonth: string;
  users: AssignableUser[];
  usersLoading: boolean;
  employeeOverrides?: EmployeeOverride[];
  saved: Record<string, Employee[]>;
  onSaveForMonth: (month: string, employees: Employee[]) => void;
  onClearMonth: (month: string) => void;
  otherNames: string[];
  onRename: (oldName: string, newName: string, dryRun: boolean) => Promise<{ summary: RenameSummary; applied: boolean } | null>;
}) {
  const [uploadMonth, setUploadMonth] = useState(props.defaultMonth);
  const [parsed, setParsed] = useState<Employee[]>([]);
  const [previewFileName, setPreviewFileName] = useState("");
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null);
  // Uploader's manager picks for flagged rows, keyed by employee name.
  const [managerChoices, setManagerChoices] = useState<Record<string, string>>({});
  const [showManagerIssues, setShowManagerIssues] = useState(false);

  // Re-resolved whenever the user list arrives/changes, so a file dropped before users load
  // still gets checked.
  // Employees with a manual manager override aren't flagged — the override decides their manager.
  const resolveWithOverrides = (rows: Employee[], month: string) => {
    const resolved = resolveUploadManagers(rows, props.users);
    return { ...resolved, issues: resolved.issues.filter((i) => !activeOverride(i.employeeName, month, props.employeeOverrides)?.managerId) };
  };
  const { employees: preview, issues: managerIssues } = useMemo(
    () => resolveWithOverrides(parsed, uploadMonth),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsed, props.users, props.employeeOverrides, uploadMonth]
  );
  const unresolvedCount = managerIssues.filter((i) => !managerChoices[i.employeeName]).length;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const rows = parseRipplingEmployees(await file.text());
    setParsed(rows);
    setPreviewFileName(file.name);
    setManagerChoices({});
    setShowManagerIssues(resolveWithOverrides(rows, uploadMonth).issues.length > 0);
  }

  function discardPreview() {
    setParsed([]);
    setPreviewFileName("");
    setManagerChoices({});
    setShowManagerIssues(false);
  }

  function handleSave() {
    if (!preview.length || props.usersLoading) return;
    if (unresolvedCount > 0) { setShowManagerIssues(true); return; }
    props.onSaveForMonth(uploadMonth, applyManagerChoices(preview, managerChoices, props.users));
    discardPreview();
  }

  function handleDownload(month: string, employees: Employee[]) {
    const rows = employees.map((e) => [
      e.name, e.role ?? "", e.department ?? "", e.location ?? "",
      e.payType ?? "", e.annualPay ?? "", e.hourlyRate ?? "", e.hoursWorked ?? "", e.grossEarnings ?? "",
    ]);
    const csv = toCsv([["Name", "Role", "Department", "Location", "Pay Type", "Annual Pay", "Hourly Rate", "Hours Worked", "Gross Earnings"], ...rows]);
    downloadCsv(csv, `Rippling_${month}.csv`);
  }

  // Month picker: last 36 months + next 2
  const monthOptions: string[] = [];
  const now = new Date();
  for (let i = -35; i <= 2; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    monthOptions.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  monthOptions.reverse();

  const sortedSavedMonths = Object.keys(props.saved).sort().reverse();

  return (
    <div className="screen active">
      {/* Upload section */}
      <section>
        <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-primary">Upload Rippling CSV</div>
        <div className="mb-3 flex items-center gap-2">
          <span className="text-[12.5px] text-muted-foreground">Month:</span>
          <Select value={uploadMonth} onValueChange={setUploadMonth}>
            <SelectTrigger className="h-8 w-44 text-[12.5px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {monthOptions.map((m) => (
                <SelectItem key={m} value={m} className="text-[12.5px]">{formatMonthLabel(m)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {props.saved[uploadMonth] && (
            <span className="text-[11.5px] text-amber-600 font-medium">⚠ Data already uploaded — saving will replace it</span>
          )}
        </div>
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border bg-muted/20 px-6 py-10 text-center tracking-normal transition-colors [&_span]:normal-case hover:border-primary/40 hover:bg-accent/40">
          <Upload className="size-7 text-muted-foreground" />
          {previewFileName
            ? <span className="text-[14px] font-semibold text-foreground">{previewFileName}</span>
            : <span className="text-[14px] font-semibold text-foreground">Drop your Rippling CSV here</span>}
          <span className="text-[12px] text-muted-foreground">or click to browse — Active_Employees_with_Hourly_and_Annual_Base_Pay.csv</span>
          <input type="file" accept=".csv" hidden onChange={(e) => handleFile(e.target.files?.[0])} />
        </label>
        {preview.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/30 px-3 py-2">
            <span className="text-[12.5px] text-foreground">
              {preview.length} employees parsed from <span className="font-medium">{previewFileName}</span>
              {props.usersLoading ? (
                <span className="ml-2 text-muted-foreground">· Checking managers…</span>
              ) : managerIssues.length > 0 && (
                <button type="button" onClick={() => setShowManagerIssues(true)} className={`ml-2 font-medium underline-offset-2 hover:underline ${unresolvedCount > 0 ? "text-destructive" : "text-primary"}`}>
                  {unresolvedCount > 0
                    ? `⚠ ${unresolvedCount} manager mismatch${unresolvedCount !== 1 ? "es" : ""} to resolve`
                    : `✓ ${managerIssues.length} manager mismatch${managerIssues.length !== 1 ? "es" : ""} resolved — review`}
                </button>
              )}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="text-[12px]" onClick={discardPreview}>Discard</Button>
              <Button size="sm" onClick={handleSave} disabled={props.usersLoading}>Save for {formatMonthLabel(uploadMonth)}</Button>
            </div>
          </div>
        )}
        {showManagerIssues && managerIssues.length > 0 && (
          <ManagerIssuesModal
            issues={managerIssues}
            users={props.users}
            choices={managerChoices}
            onChoose={(employeeName, userId) => setManagerChoices((c) => ({ ...c, [employeeName]: userId }))}
            onAcceptSuggestions={() => setManagerChoices((c) => {
              const next = { ...c };
              for (const issue of managerIssues) if (!next[issue.employeeName] && issue.suggestedIds[0]) next[issue.employeeName] = issue.suggestedIds[0];
              return next;
            })}
            onClose={() => setShowManagerIssues(false)}
          />
        )}
      </section>

      {/* Uploaded months list */}
      <section style={{ padding: 0 }} className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 pb-2.5 pt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-primary">Uploaded Data</div>
          <span className="text-[11.5px] text-muted-foreground">{sortedSavedMonths.length} month{sortedSavedMonths.length !== 1 ? "s" : ""}</span>
        </div>
        {sortedSavedMonths.length === 0 ? (
          <div className="px-4 pb-6 pt-2 text-center text-[13px] text-muted-foreground">No Rippling data uploaded yet</div>
        ) : (
          <div className="divide-y divide-border">
            {sortedSavedMonths.map((month) => {
              const employees = props.saved[month] || [];
              const isOpen = expandedMonth === month;
              return (
                <div key={month}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
                    onClick={() => setExpandedMonth(isOpen ? null : month)}
                  >
                    <ChevronRight className={`size-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`} />
                    <span className="flex-1">
                      <span className="block text-[13.5px] font-medium text-foreground">{formatMonthLabel(month)}</span>
                      <span className="block text-[11.5px] text-muted-foreground">{employees.length} employee{employees.length !== 1 ? "s" : ""}</span>
                    </span>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-[11.5px] text-muted-foreground" onClick={() => handleDownload(month, employees)}>
                        <Download className="mr-1 size-3.5" />Download CSV
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-[11.5px] text-destructive hover:text-destructive" onClick={() => {
                        if (window.confirm(`Remove the ${formatMonthLabel(month)} Rippling data (${employees.length} employee${employees.length !== 1 ? "s" : ""})? You can re-upload the CSV afterwards.`)) props.onClearMonth(month);
                      }}>
                        Remove
                      </Button>
                    </div>
                  </button>
                  {isOpen && (
                    <div className="border-t border-border">
                      <Table className="text-[12.5px]">
                        <TableHeader className="bg-muted/40 [&_th]:h-9 [&_th]:px-4 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Name</TableHead>
                            <TableHead>Role</TableHead>
                            <TableHead>Department</TableHead>
                            <TableHead>Location</TableHead>
                            <TableHead className="text-right">Pay</TableHead>
                            <TableHead className="text-right">Hours</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody className="[&_td]:px-4 [&_td]:py-2.5">
                          {employees.map((e) => (
                            <TableRow key={e.id || e.name}>
                              <TableCell className="font-medium text-foreground">{e.name}</TableCell>
                              <TableCell className="text-muted-foreground">{e.role}</TableCell>
                              <TableCell className="text-muted-foreground">{e.department}</TableCell>
                              <TableCell className="text-muted-foreground">{e.location}</TableCell>
                              <TableCell className="text-right tabular-nums">{e.payType === "salary" ? formatCurrency(e.annualPay || 0) : formatCurrency(e.hourlyRate || 0)}</TableCell>
                              <TableCell className="text-right tabular-nums">{e.hoursWorked || "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <RenameEmployeePanel saved={props.saved} otherNames={props.otherNames} onRename={props.onRename} />
    </div>
  );
}

// Admin tool for a team member whose name changed in Rippling (e.g. a new last name): moves
// everything stored under the old name to the new one. Preview first, then confirm.
function RenameEmployeePanel(props: {
  saved: Record<string, Employee[]>;
  otherNames: string[];
  onRename: (oldName: string, newName: string, dryRun: boolean) => Promise<{ summary: RenameSummary; applied: boolean } | null>;
}) {
  const [oldName, setOldName] = useState("");
  const [newName, setNewName] = useState("");
  const [preview, setPreview] = useState<{ oldName: string; newName: string; summary: RenameSummary } | null>(null);
  const [busy, setBusy] = useState(false);
  const oldListId = React.useId();
  const newListId = React.useId();
  const clean = (name: string) => name.replace(/\s+/g, " ").trim();

  const latestMonth = Object.keys(props.saved).filter((m) => (props.saved[m] || []).length > 0).sort().pop();
  const latestNames = useMemo(() => Array.from(new Set((latestMonth ? props.saved[latestMonth] : []).map((e) => e.name))).sort(), [props.saved, latestMonth]);
  const allNames = useMemo(
    () => Array.from(new Set([...Object.values(props.saved).flat().map((e) => e.name), ...props.otherNames].filter(Boolean))).sort(),
    [props.saved, props.otherNames]
  );
  const suggestions = useMemo(() => suggestRenames(props.saved), [props.saved]);
  const oldKnown = allNames.includes(clean(oldName));
  const stale = !!preview && (preview.oldName !== clean(oldName) || preview.newName !== clean(newName));

  async function runPreview(from = oldName, to = newName) {
    setBusy(true);
    try {
      const result = await props.onRename(from, to, true);
      setPreview(result ? { oldName: clean(from), newName: clean(to), summary: result.summary } : null);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    if (!window.confirm(`Rename ${preview.oldName} to ${preview.newName} everywhere in the scorecard app? This rewrites past scorecards and uploads too.`)) return;
    setBusy(true);
    try {
      const result = await props.onRename(preview.oldName, preview.newName, false);
      if (result?.applied) { setPreview(null); setOldName(""); setNewName(""); }
      else if (result) setPreview({ ...preview, summary: result.summary });
    } finally {
      setBusy(false);
    }
  }

  const summary = preview?.summary;
  const total = summary ? renameTotal(summary) : 0;
  const areas = summary ? (Object.keys(summary.counts) as RenameArea[]).filter((a) => summary.counts[a] > 0) : [];

  return (
    <section data-testid="rename-employee">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-primary">Rename team member</div>
      <p className="mb-3 text-[12.5px] text-muted-foreground">
        When someone's name changes in Rippling (e.g. a new last name), move their scorecards, goals, settings and history to the new name so they stay one person.
      </p>
      {suggestions.length > 0 && (
        <div className="mb-3 flex flex-col gap-1.5 rounded-md border border-border bg-muted/30 px-3 py-2">
          <span className="text-[11.5px] font-medium text-foreground">Possible name changes in the {formatMonthLabel(suggestions[0].period)} upload</span>
          {suggestions.map((s) => (
            <div key={s.oldName} className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <span>{s.oldName} → {s.newName}</span>
              <Button variant="outline" size="sm" className="h-6 px-2 text-[11.5px]" disabled={busy} onClick={() => { setOldName(s.oldName); setNewName(s.newName); runPreview(s.oldName, s.newName); }}>
                Review
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
          Old name
          <Input list={oldListId} aria-label="Old name" placeholder="e.g. Jane Smith" className="h-8 w-56 text-[12.5px]" value={oldName} onChange={(e) => setOldName(e.target.value)} />
          <datalist id={oldListId}>{allNames.map((n) => <option key={n} value={n} />)}</datalist>
        </label>
        <span className="pb-1.5 text-muted-foreground">→</span>
        <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
          New name (as in Rippling)
          <Input list={newListId} aria-label="New name" placeholder="e.g. Jane Jones" className="h-8 w-56 text-[12.5px]" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <datalist id={newListId}>{latestNames.map((n) => <option key={n} value={n} />)}</datalist>
        </label>
        <Button variant="outline" size="sm" disabled={busy || !oldName.trim() || !newName.trim()} onClick={() => runPreview()}>
          Preview
        </Button>
      </div>
      {oldName.trim() && !oldKnown && <div className="mt-1 text-[11px] text-muted-foreground">No uploads or scorecards under that name.</div>}
      {preview && summary && !stale && (
        <div className="mt-3 rounded-md border border-border px-3 py-2.5 text-[12.5px]" data-testid="rename-preview">
          {summary.blocking.length > 0 ? (
            <div className="flex flex-col gap-1 text-destructive">
              <span className="font-medium">Can't rename — these look like two different people:</span>
              {summary.blocking.map((b) => <span key={b}>• {b}</span>)}
            </div>
          ) : total === 0 && summary.replaced === 0 ? (
            <span className="text-muted-foreground">Nothing is stored under {preview.oldName}.</span>
          ) : (
            <div className="flex flex-col gap-2">
              <span className="font-medium text-foreground">Moving to {preview.newName}:</span>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-0.5 sm:grid-cols-2">
                {areas.map((a) => (
                  <li key={a} className="flex justify-between gap-3"><span className="text-muted-foreground">{RENAME_AREA_LABELS[a]}</span><span className="tabular-nums">{summary.counts[a]}</span></li>
                ))}
              </ul>
              {summary.replaced > 0 && (
                <span className="text-[11.5px] text-amber-600">
                  {summary.replaced} record{summary.replaced !== 1 ? "s" : ""} already saved under {preview.newName} will be kept; the old name's copy will be dropped.
                </span>
              )}
              {summary.counts.users > 0 && (
                <span className="text-[11.5px] text-muted-foreground">Their app login will be relinked, keeping {preview.oldName} as an alternate name.</span>
              )}
              <div>
                <Button size="sm" disabled={busy} onClick={apply}>Rename everywhere</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function TodoGroupCard({ title, meta, done, total, showCompleted, onToggleCompleted, children }: {
  title: string;
  meta: React.ReactNode;
  done: number;
  total: number;
  showCompleted: boolean;
  onToggleCompleted: () => void;
  children: React.ReactNode;
}) {
  return (
    <section style={{ padding: 0 }} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-3">
        <div className="flex flex-col">
          <span className="text-[14px] font-semibold text-foreground">{title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">{meta}</span>
        </div>
        <Button variant="ghost" size="sm" className="h-7 text-[11px] font-medium text-muted-foreground" onClick={onToggleCompleted}>
          {showCompleted ? "Hide completed" : "Show completed"}
        </Button>
      </div>
      <Progress value={total > 0 ? (done / total) * 100 : 0} className="h-1 rounded-none" />
      <div className="px-4">{children}</div>
    </section>
  );
}

function TodoRow({ name, goalTier, location, department, saved, children }: {
  name: string;
  goalTier: string;
  location?: string;
  department?: string;
  saved: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border py-2.5 last:border-b-0 ${saved ? "opacity-55" : ""}`}>
      {saved ? <CheckCircle2 className="size-4 shrink-0 text-[var(--sage-dark)]" /> : <Circle className="size-4 shrink-0 text-[var(--text-faint)]" />}
      <span className="text-[13px] font-medium text-foreground">{name}</span>
      <TierBadge tier={goalTier} />
      <GoalScopeTags location={location} department={department} />
      {!saved && children}
    </div>
  );
}

function TodoIndividualRow({ employee, goals, done, onGoToScorecards }: {
  employee: Employee;
  goals: Goal[];
  done: boolean;
  onGoToScorecards: () => void;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border py-2.5 last:border-b-0 ${done ? "opacity-55" : ""}`}>
      {done ? <CheckCircle2 className="size-4 shrink-0 text-[var(--sage-dark)]" /> : <Circle className="size-4 shrink-0 text-[var(--text-faint)]" />}
      <span className="text-[13px] font-medium text-foreground">{employee.name}</span>
      <TierBadge tier="individual" />
      <GoalScopeTags location={employee.location} department={employee.department} />
      <span className="text-[12px] text-muted-foreground">{goals.map((g) => g.name).join(", ")}</span>
      {!done && (
        <Button size="sm" variant="outline" className="ml-auto h-8" onClick={onGoToScorecards}>Go to scorecard</Button>
      )}
    </div>
  );
}

// Row for the "scorecard readiness" to-do — whether an employee's scorecard has goals
// attached and weighted to 100%, independent of whether it's been submitted yet.
function TodoScorecardReadinessRow({ employee, completion, onGoToScorecards }: {
  employee: Employee;
  completion: ScorecardCompletion;
  onGoToScorecards: () => void;
}) {
  const done = completion.status !== "not_started" && completion.status !== "in_progress";
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border py-2.5 last:border-b-0 ${done ? "opacity-55" : ""}`}>
      {done ? <CheckCircle2 className="size-4 shrink-0 text-[var(--sage-dark)]" /> : <Circle className="size-4 shrink-0 text-[var(--text-faint)]" />}
      <span className="text-[13px] font-medium text-foreground">{employee.name}</span>
      <GoalScopeTags location={employee.location} department={employee.department} />
      <ProgressStatusBadge status={completion.status} />
      <span className="text-[12px] text-muted-foreground tabular-nums">
        {completion.goalCount === 0 ? "No goals attached" : `${completion.totalWeight}% / 100% weighted`}
      </span>
      {!done && (
        <Button size="sm" variant="outline" className="ml-auto h-8" onClick={onGoToScorecards}>Go to scorecard</Button>
      )}
    </div>
  );
}

function TodoNumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      <Input type="number" value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-[88px] text-[12px] tabular-nums" />
    </label>
  );
}

function TodosScreen({
  workMonth,
  bankMonth,
  profile,
  hasRippling,
  missingActuals,
  goals,
  allActuals,
  allGoals,
  companyGoalAccess,
  subordinateProfiles,
  rippling,
  scorecards,
  allEmployees,
  goalAssignments,
  employeeScorecardSettings,
  employeePeriodTypes,
  onSaveTarget,
  onSaveTargetPair,
  onSaveCurrentTargetPair,
  onSaveActual,
  onRipplingUpload,
  onGoToScorecards
}: {
  workMonth: string;
  bankMonth: string;
  profile: ManagerProfile | null;
  hasRippling: boolean;
  missingActuals: Goal[];
  goals: Goal[];
  allActuals: Record<string, ActualsByKey>;
  allGoals: Goal[];
  companyGoalAccess?: boolean;
  subordinateProfiles: ManagerProfile[];
  rippling: Record<string, Employee[]>;
  scorecards: Scorecard[];
  allEmployees: Employee[];
  goalAssignments: GoalAssignment[];
  employeeScorecardSettings: EmployeeScorecardSettings[];
  employeePeriodTypes: Record<string, "monthly" | "quarterly">;
  onSaveTarget: (goal: Goal, period: string, type: "target" | "min", value: string) => void;
  onSaveTargetPair: (goal: Goal, target: string, min: string) => void;
  onSaveCurrentTargetPair: (goal: Goal, target: string, min: string) => void;
  onSaveActual: (goal: Goal, value: string) => void;
  onRipplingUpload: (employees: Employee[]) => void;
  onGoToScorecards: (employee: Employee, month: string, periodType: "monthly" | "quarterly") => void;
}) {
  const [showCompletedSections, setShowCompletedSections] = useState(false);
  const [showCompletedAdmin, setShowCompletedAdmin] = useState(false);
  const [showCompletedAdminQ, setShowCompletedAdminQ] = useState(false);
  const [showCompletedIndividual, setShowCompletedIndividual] = useState(false);
  const [showCompletedIndividualQ, setShowCompletedIndividualQ] = useState(false);
  const [showCompletedTargets, setShowCompletedTargets] = useState(false);
  const [showCompletedTargetsQ, setShowCompletedTargetsQ] = useState(false);
  const [showCompletedCurrentTargets, setShowCompletedCurrentTargets] = useState(false);
  const [showCompletedCurrentTargetsQ, setShowCompletedCurrentTargetsQ] = useState(false);
  const [showCompletedReadiness, setShowCompletedReadiness] = useState(false);
  const [showCompletedReadinessQ, setShowCompletedReadinessQ] = useState(false);
  type MonthKey = "prev" | "current" | "next";
  const [selectedMonths, setSelectedMonths] = useState<Set<MonthKey>>(new Set());
  const [selectedQuarters, setSelectedQuarters] = useState<Set<string>>(new Set());
  function toggleMonth(v: MonthKey) {
    setSelectedMonths((prev) => { const s = new Set(prev); s.has(v) ? s.delete(v) : s.add(v); return s; });
  }
  function toggleQuarter(q: string) {
    setSelectedQuarters((prev) => { const s = new Set(prev); s.has(q) ? s.delete(q) : s.add(q); return s; });
  }
  const [assignFilter, setAssignFilter] = useState<"mine" | "managers">("mine");
  type MgrKey = "admin" | "current" | "next" | "adminQ" | "currentQ" | "nextQ" | "individual" | "individualQ" | "scorecardReady" | "scorecardReadyQ";
  const [mgrShowCompleted, setMgrShowCompleted] = useState<Record<string, Record<MgrKey, boolean>>>({});
  const getMgrCompleted = (id: string, key: MgrKey) => mgrShowCompleted[id]?.[key] ?? false;
  const toggleMgrCompleted = (id: string, key: MgrKey) =>
    setMgrShowCompleted((prev) => ({ ...prev, [id]: { ...prev[id], [key]: !prev[id]?.[key] } }));
  const [ripplingFile, setRipplingFile] = useState<File | null>(null);
  const [ripplingParsed, setRipplingParsed] = useState<Employee[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [draftTargets, setDraftTargets] = useState<Record<string, { target: string; min: string }>>({});
  const [draftCurrentTargets, setDraftCurrentTargets] = useState<Record<string, { target: string; min: string }>>({});
  const [draftActuals, setDraftActuals] = useState<Record<string, string>>({});

  // Merge quarterly-period actuals so quarterly goals stored under "Q2 2025" are found when checking "June 2025".
  // Quarterly goals' keys are dropped from the month bucket first, so a stray value saved under the
  // month can't make a quarterly goal look "set" here while the Goals table (which reads only the
  // quarter) shows it blank.
  const quarterOnlyKeys = useMemo(() => {
    const keysFor = (g: Goal) => [actualKey(g), metaKey("target", g), metaKey("min", g)];
    const monthlyKeys = new Set(allGoals.filter((g) => g.periodType !== "quarterly").flatMap(keysFor));
    return allGoals.filter((g) => g.periodType === "quarterly").flatMap(keysFor).filter((k) => !monthlyKeys.has(k));
  }, [allGoals]);
  function periodActualsFor(isoMonth: string): ActualsByKey {
    const month = { ...(allActuals[formatMonthLabel(isoMonth)] || {}) };
    for (const k of quarterOnlyKeys) delete month[k];
    return { ...month, ...(allActuals[quarterKeyForMonth(isoMonth)] || {}) };
  }

  const workMonthLabel = formatMonthLabel(workMonth);
  const workActuals = periodActualsFor(workMonth);

  const currentMonthValue = useMemo(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  }, []);
  const currentMonthLabel = useMemo(() => formatMonthLabel(currentMonthValue), [currentMonthValue]);
  const currentActuals = periodActualsFor(currentMonthValue);

  const nextMonthValue = useMemo(() => {
    const today = new Date();
    const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
  }, []);
  const nextMonthLabel = useMemo(() => formatMonthLabel(nextMonthValue), [nextMonthValue]);
  const nextActuals = periodActualsFor(nextMonthValue);

  const isAdmin = roleAtLeast(profile, "admin");
  const canSeeCompany = isAdmin || companyGoalAccess;
  const ripplingDone = hasRippling && !ripplingParsed;

  // Goals that fall within a subordinate manager's scope belong in "My Managers", not "My Tasks".
  const isSubordinateGoal = (g: Goal) =>
    subordinateProfiles.length > 0 && subordinateProfiles.some((sp) => scopedForProfile([g], sp).length > 0);

  // Base filter shared across all three sections: scope + tier + subordinate exclusion
  const baseGoalFilter = (g: Goal) =>
    !isSubordinateGoal(g) &&
    (canSeeCompany ? true : g.goalTier !== "company") &&
    (g.goalTier === "company" || g.goalTier === "department");

  const currentQuarterLabel = quarterKeyForMonth(currentMonthValue);
  const nextQuarterLabel = quarterKeyForMonth(nextMonthValue);
  const workQuarterLabel = quarterKeyForMonth(workMonth);
  // Only show quarterly goals in the "next month" section when next month opens a new quarter
  const nextIsNewQuarter = nextQuarterLabel !== currentQuarterLabel;
  // Quarterly actuals only appear after the quarter has fully ended (current month is in a later quarter)
  const workQuarterEnded = workQuarterLabel !== currentQuarterLabel;

  // Individual-goal actuals are entered live on each employee's scorecard card and are never
  // persisted until that scorecard is submitted — there's no shared "actual" value to check the
  // way there is for company/department goals. So the only signal we have pre-submission is
  // "this employee has an active individual goal and no submitted scorecard yet for this period."
  // Employees are scoped via the Rippling reporting tree (scopedEmployeesForProfile), not by
  // department/location matching, so multi-level chains (e.g. Sarah → Hannah → Maycie) resolve
  // correctly without touching the separate supervisorId hierarchy used for review routing.
  const monthEmployeesForIndividual = rippling[workMonth] || [];

  function individualGoalsFor(emp: Employee, periodType: "monthly" | "quarterly", month: string): Goal[] {
    return allGoals.filter((g) =>
      g.goalTier === "individual" &&
      g.active &&
      (periodType === "quarterly" ? g.periodType === "quarterly" : g.periodType !== "quarterly") &&
      goalActiveForMonth(g, month) &&
      (g.employeeName
        ? g.employeeName === emp.name
        : (!g.role || g.role === emp.role) && g.department === emp.department && (!g.location || g.location === emp.location))
    );
  }

  type IndividualRow = { employee: Employee; goals: Goal[]; done: boolean };
  function individualRowsFor(employees: Employee[], periodType: "monthly" | "quarterly", month: string, periodLabel: string): IndividualRow[] {
    return employees
      .map((employee) => ({ employee, goals: individualGoalsFor(employee, periodType, month) }))
      .filter((row) => row.goals.length > 0)
      .map((row) => ({ ...row, done: scorecards.some((sc) => sc.employeeName === row.employee.name && sc.scorecardMonth === periodLabel) }));
  }

  // An employee falls under "My managers" instead of "My tasks" if they're within the scope
  // of one of the current profile's direct-report managers.
  const isSubordinateEmployee = (emp: Employee) =>
    subordinateProfiles.length > 0 && subordinateProfiles.some((sp) => scopedEmployeesForProfile([emp], sp, allEmployees).length > 0);

  const ownIndividualEmployees = scopedEmployeesForProfile(monthEmployeesForIndividual, profile, allEmployees).filter((e) => !isSubordinateEmployee(e));
  const monthlyIndividualRows = individualRowsFor(ownIndividualEmployees, "monthly", workMonth, workMonthLabel);
  const quarterlyIndividualRows = workQuarterEnded ? individualRowsFor(ownIndividualEmployees, "quarterly", workMonth, workQuarterLabel) : [];
  const monthlyIndividualDone = monthlyIndividualRows.filter((r) => r.done).length;
  const quarterlyIndividualDone = quarterlyIndividualRows.filter((r) => r.done).length;

  // Scorecard readiness — a scorecard is due "ready" (goals attached, weighted to 100%) on the
  // 1st of the period it's for, independent of submission (which can only happen once the period
  // is over). Reuses computeScorecardCompletion (lib/scorecardCompletion.ts), the same engine
  // behind the Team Scorecards Progress view, so status here always matches that view.
  function readinessPeriodTypeFor(employee: Employee): "monthly" | "quarterly" {
    return employeePeriodTypes[employee.name] === "quarterly" ? "quarterly" : "monthly";
  }
  type ReadinessRow = { employee: Employee; completion: ScorecardCompletion };
  function scorecardReadinessRowsFor(employeesList: Employee[], periodType: "monthly" | "quarterly", isoMonth: string, periodLabel: string): ReadinessRow[] {
    return employeesList
      .map((employee) => {
        const submittedScorecard = scorecards.find((sc) => sc.employeeName === employee.name && sc.scorecardMonth === periodLabel);
        const completion = computeScorecardCompletion({
          employee, isoMonth, periodType, allGoals, goalAssignments, actuals: currentActuals, employeeScorecardSettings, submittedScorecard
        });
        return { employee, completion };
      })
      .filter((row) => row.completion.status !== "no_scorecard_required");
  }
  const monthlyReadinessRows = scorecardReadinessRowsFor(
    ownIndividualEmployees.filter((e) => readinessPeriodTypeFor(e) === "monthly"), "monthly", currentMonthValue, currentMonthLabel
  );
  const quarterlyReadinessRows = scorecardReadinessRowsFor(
    ownIndividualEmployees.filter((e) => readinessPeriodTypeFor(e) === "quarterly"), "quarterly", currentMonthValue, currentQuarterLabel
  );
  const readinessDone = (r: ReadinessRow) => r.completion.status !== "not_started" && r.completion.status !== "in_progress";
  const monthlyReadinessDone = monthlyReadinessRows.filter(readinessDone).length;
  const quarterlyReadinessDone = quarterlyReadinessRows.filter(readinessDone).length;

  // All company/dept goals with targets set for workMonth — split monthly vs quarterly
  const actualsGoalsBase = goals.filter((g) =>
    baseGoalFilter(g) &&
    goalActiveForMonth(g, workMonth) &&
    !workActuals["__monthly_inactive__" + actualKey(g)] &&
    workActuals[metaKey("target", g)] != null &&
    workActuals[metaKey("min", g)] != null
  );
  const monthlyActualsGoals = actualsGoalsBase.filter((g) => g.periodType !== "quarterly");
  // Only show quarterly actuals once the quarter has fully ended
  const quarterlyActualsGoals = workQuarterEnded ? actualsGoalsBase.filter((g) => g.periodType === "quarterly") : [];
  const actualsDoneCount = actualsGoalsBase.filter((g) => workActuals[actualKey(g)] != null).length;

  const adminTotal = (isAdmin ? 1 : 0) + actualsGoalsBase.length;
  const adminDoneCount = (isAdmin ? (ripplingDone ? 1 : 0) : 0) + actualsDoneCount;

  // Current month targets — split monthly vs quarterly
  const currentTargetGoalsBase = goals.filter((g) =>
    baseGoalFilter(g) &&
    goalActiveForMonth(g, currentMonthValue) &&
    !currentActuals["__monthly_inactive__" + actualKey(g)]
  );
  const currentMonthlyGoals = currentTargetGoalsBase.filter((g) => g.periodType !== "quarterly");
  const currentQuarterlyGoals = currentTargetGoalsBase.filter((g) => g.periodType === "quarterly");
  const currentTargetDoneCount = currentTargetGoalsBase.filter((g) => currentActuals[metaKey("target", g)] != null).length;
  const currentTargetTotal = currentTargetGoalsBase.length;
  const allCurrentTargetsDone = currentTargetDoneCount === currentTargetTotal && currentTargetTotal > 0;

  // Next month targets — split monthly vs quarterly (quarterly only shown if new quarter)
  const targetGoalsBase = goals.filter((g) =>
    baseGoalFilter(g) &&
    goalActiveForMonth(g, nextMonthValue) &&
    !nextActuals["__monthly_inactive__" + actualKey(g)]
  );
  const nextMonthlyGoals = targetGoalsBase.filter((g) => g.periodType !== "quarterly");
  const nextQuarterlyGoals = nextIsNewQuarter ? targetGoalsBase.filter((g) => g.periodType === "quarterly") : [];
  const targetDoneCount = [...nextMonthlyGoals, ...nextQuarterlyGoals].filter((g) => nextActuals[metaKey("target", g)] != null).length;
  const targetTotal = nextMonthlyGoals.length + nextQuarterlyGoals.length;

  function dueDate(year: number, month: number, day: number) {
    const due = new Date(year, month - 1, day);
    const now = new Date();
    const diffDays = Math.ceil((due.getTime() - now.getTime()) / 86400000);
    return { label: due.toLocaleDateString("default", { month: "short", day: "numeric" }), diffDays };
  }

  function quarterLabelToStart(quarterLabel: string): { year: number; month: number } {
    const [q, yearStr] = quarterLabel.split(" ");
    const year = Number(yearStr);
    const month = (Number(q.slice(1)) - 1) * 3 + 1; // Q1→1, Q2→4, Q3→7, Q4→10
    return { year, month };
  }

  const today = new Date();
  const adminDue = dueDate(today.getFullYear(), today.getMonth() + 1, 17);
  // Quarterly actuals are due the 17th of the first month of the NEXT quarter
  const workQStart = quarterLabelToStart(workQuarterLabel);
  const nextQMonth = workQStart.month + 3;
  const nextQYear = nextQMonth > 12 ? workQStart.year + 1 : workQStart.year;
  const quarterlyActualsDue = dueDate(nextQYear, nextQMonth > 12 ? nextQMonth - 12 : nextQMonth, 17);
  const [cYear, cMonth] = currentMonthValue.split("-").map(Number);
  const currentTargetDue = dueDate(cYear, cMonth, 1); // due on the 1st of the current month → always overdue
  const currentQStart = quarterLabelToStart(currentQuarterLabel);
  const currentQuarterTargetDue = dueDate(currentQStart.year, currentQStart.month, 1);
  const [nYear, nMonth] = nextMonthValue.split("-").map(Number);
  const targetDue = dueDate(nYear, nMonth, 1);
  const nextQStart = quarterLabelToStart(nextQuarterLabel);
  const nextQuarterTargetDue = dueDate(nextQStart.year, nextQStart.month, 1);

  function DaysBadge({ diffDays }: { diffDays: number }) {
    if (diffDays < 0) return <Badge className="border-transparent bg-[#9B2C2C]/10 font-medium text-[#9B2C2C]">{Math.abs(diffDays)}d overdue</Badge>;
    if (diffDays === 0) return <Badge variant="secondary" className="font-medium">Today</Badge>;
    return <Badge variant="outline" className="font-normal text-muted-foreground">{diffDays}d</Badge>;
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setRipplingFile(file);
    const text = await file.text();
    setRipplingParsed(parseRipplingEmployees(text));
  }

  function handleRipplingSave() {
    if (!ripplingParsed?.length) return;
    onRipplingUpload(ripplingParsed);
    setRipplingFile(null);
    setRipplingParsed(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // Build flat list of admin rows: rippling + one row per actual goal
  type AdminRow = { key: string; done: boolean; node: React.ReactNode };

  const ripplingRow: AdminRow | null = isAdmin ? {
    key: "rippling",
    done: ripplingDone,
    node: (
      <div className={`flex flex-col gap-2 border-b border-border py-2.5 last:border-b-0 ${ripplingDone ? "opacity-55" : ""}`}>
        <div className="flex items-start gap-2">
          {ripplingDone ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--sage-dark)]" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#b8860b]" />}
          <div className="flex min-w-0 flex-col">
            <span className="text-[13px] font-medium text-foreground">Upload Rippling data</span>
            <span className="text-[12px] text-muted-foreground">{ripplingDone ? `${currentMonthLabel} data loaded — provides ${workMonthLabel} earnings` : `${currentMonthLabel} not uploaded — needed for ${workMonthLabel} earnings.`}</span>
          </div>
        </div>
        {!ripplingDone && (
          <div className="pl-6">
            <input ref={fileInputRef} type="file" accept=".csv" onChange={handleFileChange} className="block text-[12px] text-muted-foreground file:mr-2 file:rounded-md file:border file:border-input file:bg-transparent file:px-2.5 file:py-1 file:text-[12px] file:font-medium file:text-foreground" />
            {ripplingParsed && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-muted-foreground">{ripplingParsed.length} employees parsed from {ripplingFile?.name}</span>
                <Button size="sm" onClick={handleRipplingSave}>Save to app</Button>
              </div>
            )}
          </div>
        )}
      </div>
    )
  } : null;

  function makeActualRows(goalList: Goal[]): AdminRow[] {
    return goalList.map((goal) => {
      const done = workActuals[actualKey(goal)] != null;
      const draft = draftActuals[goal.id] ?? String(workActuals[actualKey(goal)] ?? "");
      return {
        key: `actual-${goal.id}`,
        done,
        node: (
          <TodoRow name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={done}>
            <div className="ml-auto flex items-end gap-2">
              <TodoNumberField label="Actual" value={draft} onChange={(v) => setDraftActuals((prev) => ({ ...prev, [goal.id]: v }))} />
              <Button size="sm" className="h-8" disabled={draft === ""} onClick={() => onSaveActual(goal, draft)}>Set</Button>
            </div>
          </TodoRow>
        )
      };
    });
  }

  const monthlyActualRows = makeActualRows(monthlyActualsGoals);
  const quarterlyActualRows = makeActualRows(quarterlyActualsGoals);
  const allMonthlyAdminRows: AdminRow[] = [...(ripplingRow ? [ripplingRow] : []), ...monthlyActualRows];
  const visibleMonthlyAdminRows = showCompletedAdmin ? allMonthlyAdminRows : allMonthlyAdminRows.filter((r) => !r.done);
  const visibleQuarterlyActualRows = showCompletedAdminQ ? quarterlyActualRows : quarterlyActualRows.filter((r) => !r.done);
  const monthlyAdminDone = allMonthlyAdminRows.filter((r) => r.done).length;
  const quarterlyActualsDone = quarterlyActualRows.filter((r) => r.done).length;

  // Section-level completion flags — used to auto-hide finished cards
  const prevMonthlySectionDone = allMonthlyAdminRows.length > 0 && monthlyAdminDone === allMonthlyAdminRows.length;
  const prevQuarterlySectionDone = quarterlyActualRows.length > 0 && quarterlyActualsDone === quarterlyActualRows.length;
  const nextMonthlyTargetDone = nextMonthlyGoals.filter((g) => nextActuals[metaKey("target", g)] != null).length;
  const nextMonthlySectionDone = nextMonthlyGoals.length > 0 && nextMonthlyTargetDone === nextMonthlyGoals.length;
  const nextQTargetDone = nextQuarterlyGoals.filter((g) => nextActuals[metaKey("target", g)] != null).length;
  const nextQuarterlySectionDone = nextQuarterlyGoals.length > 0 && nextQTargetDone === nextQuarterlyGoals.length;
  const monthlyIndividualSectionDone = monthlyIndividualRows.length > 0 && monthlyIndividualDone === monthlyIndividualRows.length;
  const quarterlyIndividualSectionDone = quarterlyIndividualRows.length > 0 && quarterlyIndividualDone === quarterlyIndividualRows.length;
  const monthlyReadinessSectionDone = monthlyReadinessRows.length > 0 && monthlyReadinessDone === monthlyReadinessRows.length;
  const quarterlyReadinessSectionDone = quarterlyReadinessRows.length > 0 && quarterlyReadinessDone === quarterlyReadinessRows.length;
  const anyMineSectionComplete = prevMonthlySectionDone || prevQuarterlySectionDone || nextMonthlySectionDone || nextQuarterlySectionDone || monthlyIndividualSectionDone || quarterlyIndividualSectionDone || monthlyReadinessSectionDone || quarterlyReadinessSectionDone;

  const nothingSelected = selectedMonths.size === 0 && selectedQuarters.size === 0;
  const showPrevSection = nothingSelected || selectedMonths.has("prev");
  const showCurrentSection = nothingSelected || selectedMonths.has("current");
  const showNextSection = nothingSelected || selectedMonths.has("next");
  // Quarterly card shows when its quarter is selected, or nothing is selected at all.
  // If only months are selected, quarterly cards are suppressed; if only quarters are selected, monthly cards are suppressed.
  const showQuarterlyCard = (quarterLabel: string) => nothingSelected || selectedQuarters.has(quarterLabel);

  // Unique ordered list of quarters relevant to the to-do list
  const uniqueQuarters = Array.from(new Set([...(workQuarterEnded ? [workQuarterLabel] : []), currentQuarterLabel, ...(nextIsNewQuarter ? [nextQuarterLabel] : [])]));
  const hasQuarterlyContent =
    quarterlyActualsGoals.length > 0 || currentQuarterlyGoals.length > 0 || nextQuarterlyGoals.length > 0;
  const showQuarterPills = hasQuarterlyContent && (isAdmin || subordinateProfiles.length > 0);

  return (
    <div className="screen active">
      {/* Filters */}
      <div className="mb-4 flex flex-col gap-2">
        {/* Unified period row: months + quarters in one line, multi-select */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* All — clears all selections */}
          <button
            type="button"
            onClick={() => { setSelectedMonths(new Set()); setSelectedQuarters(new Set()); }}
            className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${nothingSelected ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground"}`}
          >
            All
          </button>

          {/* Month pills — multi-select toggle */}
          {([
            { value: "prev" as const, label: workMonthLabel },
            { value: "current" as const, label: currentMonthLabel },
            { value: "next" as const, label: nextMonthLabel },
          ] as const).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => toggleMonth(value)}
              className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${selectedMonths.has(value) ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}

          {/* Divider + quarter pills — outlined style, multi-select toggle */}
          {showQuarterPills && (
            <>
              <span className="mx-0.5 h-4 w-px shrink-0 bg-border" />
              {uniqueQuarters.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => toggleQuarter(q)}
                  className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${selectedQuarters.has(q) ? "border-foreground bg-foreground text-background" : "border-border bg-transparent text-muted-foreground hover:border-foreground/40 hover:text-foreground"}`}
                >
                  {q}
                </button>
              ))}
            </>
          )}
        </div>

        {/* Show completed sections toggle */}
        {anyMineSectionComplete && (
          <button
            type="button"
            onClick={() => setShowCompletedSections((v) => !v)}
            className="self-start text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {showCompletedSections ? "Hide completed" : "Show completed"}
          </button>
        )}

        {/* My tasks / My managers toggle */}
        {subordinateProfiles.length > 0 && (
          <div className="flex overflow-hidden rounded-md border border-input text-[12.5px]">
            <button
              type="button"
              onClick={() => setAssignFilter("mine")}
              className={`flex-1 px-3 py-1.5 text-center transition-colors ${assignFilter === "mine" ? "bg-foreground text-background font-medium" : "bg-background text-muted-foreground hover:bg-accent"}`}
            >
              My tasks
            </button>
            <button
              type="button"
              onClick={() => setAssignFilter("managers")}
              className={`flex-1 px-3 py-1.5 text-center transition-colors ${assignFilter === "managers" ? "bg-foreground text-background font-medium" : "bg-background text-muted-foreground hover:bg-accent"}`}
            >
              My managers
            </button>
          </div>
        )}
      </div>

      {assignFilter === "mine" ? (
        <>
          {showPrevSection && allMonthlyAdminRows.length > 0 && (!prevMonthlySectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`Monthly actuals · ${workMonthLabel}`}
              meta={<>{monthlyAdminDone}/{allMonthlyAdminRows.length} done · Due {adminDue.label} <DaysBadge diffDays={adminDue.diffDays} /></>}
              done={monthlyAdminDone}
              total={allMonthlyAdminRows.length}
              showCompleted={showCompletedAdmin}
              onToggleCompleted={() => setShowCompletedAdmin((v) => !v)}
            >
              {visibleMonthlyAdminRows.length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All monthly tasks complete</div>
              ) : (
                visibleMonthlyAdminRows.map((row) => <React.Fragment key={row.key}>{row.node}</React.Fragment>)
              )}
            </TodoGroupCard>
          )}
          {quarterlyActualsGoals.length > 0 && showQuarterlyCard(workQuarterLabel) && (!prevQuarterlySectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`Quarterly actuals · ${workQuarterLabel}`}
              meta={<>{quarterlyActualsDone}/{quarterlyActualRows.length} done · Due {quarterlyActualsDue.label} <DaysBadge diffDays={quarterlyActualsDue.diffDays} /></>}
              done={quarterlyActualsDone}
              total={quarterlyActualRows.length}
              showCompleted={showCompletedAdminQ}
              onToggleCompleted={() => setShowCompletedAdminQ((v) => !v)}
            >
              {visibleQuarterlyActualRows.length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All quarterly actuals complete</div>
              ) : (
                visibleQuarterlyActualRows.map((row) => <React.Fragment key={row.key}>{row.node}</React.Fragment>)
              )}
            </TodoGroupCard>
          )}
          {showPrevSection && monthlyIndividualRows.length > 0 && (!monthlyIndividualSectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`Individual actuals · ${workMonthLabel}`}
              meta={<>{monthlyIndividualDone}/{monthlyIndividualRows.length} done · Enter on each employee's scorecard · Due {adminDue.label} <DaysBadge diffDays={adminDue.diffDays} /></>}
              done={monthlyIndividualDone}
              total={monthlyIndividualRows.length}
              showCompleted={showCompletedIndividual}
              onToggleCompleted={() => setShowCompletedIndividual((v) => !v)}
            >
              {monthlyIndividualRows.filter((r) => showCompletedIndividual || !r.done).length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All individual actuals complete</div>
              ) : (
                monthlyIndividualRows
                  .filter((r) => showCompletedIndividual || !r.done)
                  .map((row) => (
                    <TodoIndividualRow key={row.employee.id || row.employee.name} employee={row.employee} goals={row.goals} done={row.done} onGoToScorecards={() => onGoToScorecards(row.employee, workMonth, "monthly")} />
                  ))
              )}
            </TodoGroupCard>
          )}
          {quarterlyIndividualRows.length > 0 && showQuarterlyCard(workQuarterLabel) && (!quarterlyIndividualSectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`Individual actuals · ${workQuarterLabel}`}
              meta={<>{quarterlyIndividualDone}/{quarterlyIndividualRows.length} done · Enter on each employee's scorecard · Due {quarterlyActualsDue.label} <DaysBadge diffDays={quarterlyActualsDue.diffDays} /></>}
              done={quarterlyIndividualDone}
              total={quarterlyIndividualRows.length}
              showCompleted={showCompletedIndividualQ}
              onToggleCompleted={() => setShowCompletedIndividualQ((v) => !v)}
            >
              {quarterlyIndividualRows.filter((r) => showCompletedIndividualQ || !r.done).length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All individual actuals complete</div>
              ) : (
                quarterlyIndividualRows
                  .filter((r) => showCompletedIndividualQ || !r.done)
                  .map((row) => (
                    <TodoIndividualRow key={row.employee.id || row.employee.name} employee={row.employee} goals={row.goals} done={row.done} onGoToScorecards={() => onGoToScorecards(row.employee, workMonth, "quarterly")} />
                  ))
              )}
            </TodoGroupCard>
          )}

          {showCurrentSection && currentMonthlyGoals.length > 0 && currentMonthlyGoals.some((g) => currentActuals[metaKey("target", g)] == null) && (
            <TodoGroupCard
              title={`${currentMonthLabel} monthly goals`}
              meta={<>{currentMonthlyGoals.filter((g) => currentActuals[metaKey("target", g)] != null).length}/{currentMonthlyGoals.length} set · Due {currentTargetDue.label} <DaysBadge diffDays={currentTargetDue.diffDays} /></>}
              done={currentMonthlyGoals.filter((g) => currentActuals[metaKey("target", g)] != null).length}
              total={currentMonthlyGoals.length}
              showCompleted={showCompletedCurrentTargets}
              onToggleCompleted={() => setShowCompletedCurrentTargets((v) => !v)}
            >
              {currentMonthlyGoals
                .filter((g) => showCompletedCurrentTargets || currentActuals[metaKey("target", g)] == null)
                .map((goal) => {
                  const saved = currentActuals[metaKey("target", goal)] != null;
                  const draft = draftCurrentTargets[goal.id] ?? { target: String(currentActuals[metaKey("target", goal)] ?? ""), min: String(currentActuals[metaKey("min", goal)] ?? "") };
                  return (
                    <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                      <div className="ml-auto flex items-end gap-2">
                        <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                        <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                        <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveCurrentTargetPair(goal, draft.target, draft.min)}>Set</Button>
                      </div>
                    </TodoRow>
                  );
                })}
            </TodoGroupCard>
          )}
          {currentQuarterlyGoals.length > 0 && currentQuarterlyGoals.some((g) => currentActuals[metaKey("target", g)] == null) && showQuarterlyCard(currentQuarterLabel) && (
            <TodoGroupCard
              title={`${currentQuarterLabel} quarterly goals`}
              meta={<>{currentQuarterlyGoals.filter((g) => currentActuals[metaKey("target", g)] != null).length}/{currentQuarterlyGoals.length} set · Due {currentQuarterTargetDue.label} <DaysBadge diffDays={currentQuarterTargetDue.diffDays} /></>}
              done={currentQuarterlyGoals.filter((g) => currentActuals[metaKey("target", g)] != null).length}
              total={currentQuarterlyGoals.length}
              showCompleted={showCompletedCurrentTargetsQ}
              onToggleCompleted={() => setShowCompletedCurrentTargetsQ((v) => !v)}
            >
              {currentQuarterlyGoals
                .filter((g) => showCompletedCurrentTargetsQ || currentActuals[metaKey("target", g)] == null)
                .map((goal) => {
                  const saved = currentActuals[metaKey("target", goal)] != null;
                  const draft = draftCurrentTargets[goal.id] ?? { target: String(currentActuals[metaKey("target", goal)] ?? ""), min: String(currentActuals[metaKey("min", goal)] ?? "") };
                  return (
                    <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                      <div className="ml-auto flex items-end gap-2">
                        <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                        <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                        <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveCurrentTargetPair(goal, draft.target, draft.min)}>Set</Button>
                      </div>
                    </TodoRow>
                  );
                })}
            </TodoGroupCard>
          )}

          {showCurrentSection && monthlyReadinessRows.length > 0 && (!monthlyReadinessSectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`Team scorecards ready · ${currentMonthLabel}`}
              meta={<>{monthlyReadinessDone}/{monthlyReadinessRows.length} ready · Goals added, weighted to 100% · Due {currentTargetDue.label} <DaysBadge diffDays={currentTargetDue.diffDays} /></>}
              done={monthlyReadinessDone}
              total={monthlyReadinessRows.length}
              showCompleted={showCompletedReadiness}
              onToggleCompleted={() => setShowCompletedReadiness((v) => !v)}
            >
              {monthlyReadinessRows.filter((r) => showCompletedReadiness || !readinessDone(r)).length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All team scorecards ready</div>
              ) : (
                monthlyReadinessRows
                  .filter((r) => showCompletedReadiness || !readinessDone(r))
                  .map((row) => (
                    <TodoScorecardReadinessRow key={row.employee.id || row.employee.name} employee={row.employee} completion={row.completion} onGoToScorecards={() => onGoToScorecards(row.employee, currentMonthValue, "monthly")} />
                  ))
              )}
            </TodoGroupCard>
          )}
          {quarterlyReadinessRows.length > 0 && showQuarterlyCard(currentQuarterLabel) && (!quarterlyReadinessSectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`Team scorecards ready · ${currentQuarterLabel}`}
              meta={<>{quarterlyReadinessDone}/{quarterlyReadinessRows.length} ready · Goals added, weighted to 100% · Due {currentQuarterTargetDue.label} <DaysBadge diffDays={currentQuarterTargetDue.diffDays} /></>}
              done={quarterlyReadinessDone}
              total={quarterlyReadinessRows.length}
              showCompleted={showCompletedReadinessQ}
              onToggleCompleted={() => setShowCompletedReadinessQ((v) => !v)}
            >
              {quarterlyReadinessRows.filter((r) => showCompletedReadinessQ || !readinessDone(r)).length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All team scorecards ready</div>
              ) : (
                quarterlyReadinessRows
                  .filter((r) => showCompletedReadinessQ || !readinessDone(r))
                  .map((row) => (
                    <TodoScorecardReadinessRow key={row.employee.id || row.employee.name} employee={row.employee} completion={row.completion} onGoToScorecards={() => onGoToScorecards(row.employee, currentMonthValue, "quarterly")} />
                  ))
              )}
            </TodoGroupCard>
          )}

          {showNextSection && nextMonthlyGoals.length > 0 && (!nextMonthlySectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`${nextMonthLabel} monthly goals`}
              meta={<>{nextMonthlyGoals.filter((g) => nextActuals[metaKey("target", g)] != null).length}/{nextMonthlyGoals.length} set · Due {targetDue.label} <DaysBadge diffDays={targetDue.diffDays} /></>}
              done={nextMonthlyGoals.filter((g) => nextActuals[metaKey("target", g)] != null).length}
              total={nextMonthlyGoals.length}
              showCompleted={showCompletedTargets}
              onToggleCompleted={() => setShowCompletedTargets((v) => !v)}
            >
              {nextMonthlyGoals
                .filter((g) => showCompletedTargets || nextActuals[metaKey("target", g)] == null)
                .map((goal) => {
                  const saved = nextActuals[metaKey("target", goal)] != null;
                  const draft = draftTargets[goal.id] ?? { target: String(nextActuals[metaKey("target", goal)] ?? ""), min: String(nextActuals[metaKey("min", goal)] ?? "") };
                  return (
                    <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                      <div className="ml-auto flex items-end gap-2">
                        <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                        <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                        <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveTargetPair(goal, draft.target, draft.min)}>Set</Button>
                      </div>
                    </TodoRow>
                  );
                })}
            </TodoGroupCard>
          )}
          {nextQuarterlyGoals.length > 0 && showQuarterlyCard(nextQuarterLabel) && (!nextQuarterlySectionDone || showCompletedSections) && (
            <TodoGroupCard
              title={`${nextQuarterLabel} quarterly goals`}
              meta={<>{nextQuarterlyGoals.filter((g) => nextActuals[metaKey("target", g)] != null).length}/{nextQuarterlyGoals.length} set · Due {nextQuarterTargetDue.label} <DaysBadge diffDays={nextQuarterTargetDue.diffDays} /></>}
              done={nextQuarterlyGoals.filter((g) => nextActuals[metaKey("target", g)] != null).length}
              total={nextQuarterlyGoals.length}
              showCompleted={showCompletedTargetsQ}
              onToggleCompleted={() => setShowCompletedTargetsQ((v) => !v)}
            >
              {nextQuarterlyGoals
                .filter((g) => showCompletedTargetsQ || nextActuals[metaKey("target", g)] == null)
                .map((goal) => {
                  const saved = nextActuals[metaKey("target", goal)] != null;
                  const draft = draftTargets[goal.id] ?? { target: String(nextActuals[metaKey("target", goal)] ?? ""), min: String(nextActuals[metaKey("min", goal)] ?? "") };
                  return (
                    <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                      <div className="ml-auto flex items-end gap-2">
                        <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                        <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                        <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveTargetPair(goal, draft.target, draft.min)}>Set</Button>
                      </div>
                    </TodoRow>
                  );
                })}
            </TodoGroupCard>
          )}
        </>
      ) : (
        /* My managers view — fully editable, grouped by manager */
        <div className="flex flex-col gap-6">
          {subordinateProfiles.map((subProfile) => {
            const displayName = subProfile.linkedEmployeeName || subProfile.email || "Manager";
            const subBaseFilter = (g: Goal) =>
              g.active && (g.goalTier === "company" || g.goalTier === "department") && (canSeeCompany || g.goalTier !== "company");
            const subScopedGoals = scopedForProfile(allGoals, subProfile).filter(subBaseFilter);

            const subActualsBase = subScopedGoals.filter(
              (g) => goalActiveForMonth(g, workMonth) && !workActuals["__monthly_inactive__" + actualKey(g)] &&
                workActuals[metaKey("target", g)] != null && workActuals[metaKey("min", g)] != null
            );
            const subMonthlyActuals = subActualsBase.filter((g) => g.periodType !== "quarterly");
            const subQuarterlyActuals = workQuarterEnded ? subActualsBase.filter((g) => g.periodType === "quarterly") : [];
            const subMonthlyActualsDone = subMonthlyActuals.filter((g) => workActuals[actualKey(g)] != null).length;
            const subQuarterlyActualsDone = subQuarterlyActuals.filter((g) => workActuals[actualKey(g)] != null).length;

            const subCurrentBase = subScopedGoals.filter(
              (g) => goalActiveForMonth(g, currentMonthValue) && !currentActuals["__monthly_inactive__" + actualKey(g)]
            );
            const subCurrentMonthly = subCurrentBase.filter((g) => g.periodType !== "quarterly");
            const subCurrentQuarterly = subCurrentBase.filter((g) => g.periodType === "quarterly");
            const subCurrentMonthlyDone = subCurrentMonthly.filter((g) => currentActuals[metaKey("target", g)] != null).length;
            const subCurrentQuarterlyDone = subCurrentQuarterly.filter((g) => currentActuals[metaKey("target", g)] != null).length;

            const subNextBase = subScopedGoals.filter(
              (g) => goalActiveForMonth(g, nextMonthValue) && !nextActuals["__monthly_inactive__" + actualKey(g)]
            );
            const subNextMonthly = subNextBase.filter((g) => g.periodType !== "quarterly");
            const subNextQuarterly = nextIsNewQuarter ? subNextBase.filter((g) => g.periodType === "quarterly") : [];
            const subNextMonthlyDone = subNextMonthly.filter((g) => nextActuals[metaKey("target", g)] != null).length;
            const subNextQuarterlyDone = subNextQuarterly.filter((g) => nextActuals[metaKey("target", g)] != null).length;

            // Individual-goal actuals for this manager's reporting tree (see note above on
            // ownIndividualEmployees for why scope is employee-based, not dept/location-based).
            const subIndividualEmployees = scopedEmployeesForProfile(monthEmployeesForIndividual, subProfile, allEmployees);
            const subMonthlyIndividualRows = individualRowsFor(subIndividualEmployees, "monthly", workMonth, workMonthLabel);
            const subQuarterlyIndividualRows = workQuarterEnded ? individualRowsFor(subIndividualEmployees, "quarterly", workMonth, workQuarterLabel) : [];
            const subMonthlyIndividualDone = subMonthlyIndividualRows.filter((r) => r.done).length;
            const subQuarterlyIndividualDone = subQuarterlyIndividualRows.filter((r) => r.done).length;

            // Scorecard readiness for this manager's reporting tree — same engine as "mine" above.
            const subMonthlyReadinessRows = scorecardReadinessRowsFor(
              subIndividualEmployees.filter((e) => readinessPeriodTypeFor(e) === "monthly"), "monthly", currentMonthValue, currentMonthLabel
            );
            const subQuarterlyReadinessRows = scorecardReadinessRowsFor(
              subIndividualEmployees.filter((e) => readinessPeriodTypeFor(e) === "quarterly"), "quarterly", currentMonthValue, currentQuarterLabel
            );
            const subMonthlyReadinessDone = subMonthlyReadinessRows.filter(readinessDone).length;
            const subQuarterlyReadinessDone = subQuarterlyReadinessRows.filter(readinessDone).length;

            const showAdminCompleted = getMgrCompleted(subProfile.id, "admin");
            const showAdminQCompleted = getMgrCompleted(subProfile.id, "adminQ");
            const showIndividualCompleted = getMgrCompleted(subProfile.id, "individual");
            const showIndividualQCompleted = getMgrCompleted(subProfile.id, "individualQ");
            const showCurrentCompleted = getMgrCompleted(subProfile.id, "current");
            const showCurrentQCompleted = getMgrCompleted(subProfile.id, "currentQ");
            const showNextCompleted = getMgrCompleted(subProfile.id, "next");
            const showNextQCompleted = getMgrCompleted(subProfile.id, "nextQ");
            const showReadinessCompleted = getMgrCompleted(subProfile.id, "scorecardReady");
            const showReadinessQCompleted = getMgrCompleted(subProfile.id, "scorecardReadyQ");

            const subPrevMonthlySectionDone = subMonthlyActuals.length > 0 && subMonthlyActualsDone === subMonthlyActuals.length;
            const subPrevQuarterlySectionDone = subQuarterlyActuals.length > 0 && subQuarterlyActualsDone === subQuarterlyActuals.length;
            const subMonthlyIndividualSectionDone = subMonthlyIndividualRows.length > 0 && subMonthlyIndividualDone === subMonthlyIndividualRows.length;
            const subQuarterlyIndividualSectionDone = subQuarterlyIndividualRows.length > 0 && subQuarterlyIndividualDone === subQuarterlyIndividualRows.length;
            const subMonthlyReadinessSectionDone = subMonthlyReadinessRows.length > 0 && subMonthlyReadinessDone === subMonthlyReadinessRows.length;
            const subQuarterlyReadinessSectionDone = subQuarterlyReadinessRows.length > 0 && subQuarterlyReadinessDone === subQuarterlyReadinessRows.length;
            const subNextMonthlySectionDone = subNextMonthly.length > 0 && subNextMonthlyDone === subNextMonthly.length;
            const subNextQuarterlySectionDone = subNextQuarterly.length > 0 && subNextQuarterlyDone === subNextQuarterly.length;

            return (
              <div key={subProfile.id} className="flex flex-col gap-3">
                <h3 className="text-[13px] font-semibold text-foreground">{displayName}</h3>

                {showPrevSection && subMonthlyActuals.length > 0 && (!subPrevMonthlySectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`Monthly actuals · ${workMonthLabel}`}
                    meta={<>{subMonthlyActualsDone}/{subMonthlyActuals.length} done · Due {adminDue.label} <DaysBadge diffDays={adminDue.diffDays} /></>}
                    done={subMonthlyActualsDone}
                    total={subMonthlyActuals.length}
                    showCompleted={showAdminCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "admin")}
                  >
                    {subMonthlyActuals.filter((g) => showAdminCompleted || workActuals[actualKey(g)] == null).length === 0 ? (
                      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All monthly tasks complete</div>
                    ) : (
                      subMonthlyActuals
                        .filter((g) => showAdminCompleted || workActuals[actualKey(g)] == null)
                        .map((goal) => {
                          const done = workActuals[actualKey(goal)] != null;
                          const draft = draftActuals[goal.id] ?? String(workActuals[actualKey(goal)] ?? "");
                          return (
                            <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={done}>
                              <div className="ml-auto flex items-end gap-2">
                                <TodoNumberField label="Actual" value={draft} onChange={(v) => setDraftActuals((prev) => ({ ...prev, [goal.id]: v }))} />
                                <Button size="sm" className="h-8" disabled={draft === ""} onClick={() => onSaveActual(goal, draft)}>Set</Button>
                              </div>
                            </TodoRow>
                          );
                        })
                    )}
                  </TodoGroupCard>
                )}
                {subQuarterlyActuals.length > 0 && showQuarterlyCard(workQuarterLabel) && (!subPrevQuarterlySectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`Quarterly actuals · ${workQuarterLabel}`}
                    meta={<>{subQuarterlyActualsDone}/{subQuarterlyActuals.length} done · Due {quarterlyActualsDue.label} <DaysBadge diffDays={quarterlyActualsDue.diffDays} /></>}
                    done={subQuarterlyActualsDone}
                    total={subQuarterlyActuals.length}
                    showCompleted={showAdminQCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "adminQ")}
                  >
                    {subQuarterlyActuals.filter((g) => showAdminQCompleted || workActuals[actualKey(g)] == null).length === 0 ? (
                      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All quarterly actuals complete</div>
                    ) : (
                      subQuarterlyActuals
                        .filter((g) => showAdminQCompleted || workActuals[actualKey(g)] == null)
                        .map((goal) => {
                          const done = workActuals[actualKey(goal)] != null;
                          const draft = draftActuals[goal.id] ?? String(workActuals[actualKey(goal)] ?? "");
                          return (
                            <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={done}>
                              <div className="ml-auto flex items-end gap-2">
                                <TodoNumberField label="Actual" value={draft} onChange={(v) => setDraftActuals((prev) => ({ ...prev, [goal.id]: v }))} />
                                <Button size="sm" className="h-8" disabled={draft === ""} onClick={() => onSaveActual(goal, draft)}>Set</Button>
                              </div>
                            </TodoRow>
                          );
                        })
                    )}
                  </TodoGroupCard>
                )}
                {showPrevSection && subMonthlyIndividualRows.length > 0 && (!subMonthlyIndividualSectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`Individual actuals · ${workMonthLabel}`}
                    meta={<>{subMonthlyIndividualDone}/{subMonthlyIndividualRows.length} done · Enter on each employee's scorecard · Due {adminDue.label} <DaysBadge diffDays={adminDue.diffDays} /></>}
                    done={subMonthlyIndividualDone}
                    total={subMonthlyIndividualRows.length}
                    showCompleted={showIndividualCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "individual")}
                  >
                    {subMonthlyIndividualRows.filter((r) => showIndividualCompleted || !r.done).length === 0 ? (
                      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All individual actuals complete</div>
                    ) : (
                      subMonthlyIndividualRows
                        .filter((r) => showIndividualCompleted || !r.done)
                        .map((row) => (
                          <TodoIndividualRow key={row.employee.id || row.employee.name} employee={row.employee} goals={row.goals} done={row.done} onGoToScorecards={() => onGoToScorecards(row.employee, workMonth, "monthly")} />
                        ))
                    )}
                  </TodoGroupCard>
                )}
                {subQuarterlyIndividualRows.length > 0 && showQuarterlyCard(workQuarterLabel) && (!subQuarterlyIndividualSectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`Individual actuals · ${workQuarterLabel}`}
                    meta={<>{subQuarterlyIndividualDone}/{subQuarterlyIndividualRows.length} done · Enter on each employee's scorecard · Due {quarterlyActualsDue.label} <DaysBadge diffDays={quarterlyActualsDue.diffDays} /></>}
                    done={subQuarterlyIndividualDone}
                    total={subQuarterlyIndividualRows.length}
                    showCompleted={showIndividualQCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "individualQ")}
                  >
                    {subQuarterlyIndividualRows.filter((r) => showIndividualQCompleted || !r.done).length === 0 ? (
                      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All individual actuals complete</div>
                    ) : (
                      subQuarterlyIndividualRows
                        .filter((r) => showIndividualQCompleted || !r.done)
                        .map((row) => (
                          <TodoIndividualRow key={row.employee.id || row.employee.name} employee={row.employee} goals={row.goals} done={row.done} onGoToScorecards={() => onGoToScorecards(row.employee, workMonth, "quarterly")} />
                        ))
                    )}
                  </TodoGroupCard>
                )}

                {showCurrentSection && subCurrentMonthly.length > 0 && subCurrentMonthlyDone < subCurrentMonthly.length && (
                  <TodoGroupCard
                    title={`${currentMonthLabel} monthly goals`}
                    meta={<>{subCurrentMonthlyDone}/{subCurrentMonthly.length} set · Due {currentTargetDue.label} <DaysBadge diffDays={currentTargetDue.diffDays} /></>}
                    done={subCurrentMonthlyDone}
                    total={subCurrentMonthly.length}
                    showCompleted={showCurrentCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "current")}
                  >
                    {subCurrentMonthly
                      .filter((g) => showCurrentCompleted || currentActuals[metaKey("target", g)] == null)
                      .map((goal) => {
                        const saved = currentActuals[metaKey("target", goal)] != null;
                        const draft = draftCurrentTargets[goal.id] ?? { target: String(currentActuals[metaKey("target", goal)] ?? ""), min: String(currentActuals[metaKey("min", goal)] ?? "") };
                        return (
                          <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                            <div className="ml-auto flex items-end gap-2">
                              <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                              <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                              <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveCurrentTargetPair(goal, draft.target, draft.min)}>Set</Button>
                            </div>
                          </TodoRow>
                        );
                      })}
                  </TodoGroupCard>
                )}
                {subCurrentQuarterly.length > 0 && subCurrentQuarterlyDone < subCurrentQuarterly.length && showQuarterlyCard(currentQuarterLabel) && (
                  <TodoGroupCard
                    title={`${currentQuarterLabel} quarterly goals`}
                    meta={<>{subCurrentQuarterlyDone}/{subCurrentQuarterly.length} set · Due {currentQuarterTargetDue.label} <DaysBadge diffDays={currentQuarterTargetDue.diffDays} /></>}
                    done={subCurrentQuarterlyDone}
                    total={subCurrentQuarterly.length}
                    showCompleted={showCurrentQCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "currentQ")}
                  >
                    {subCurrentQuarterly
                      .filter((g) => showCurrentQCompleted || currentActuals[metaKey("target", g)] == null)
                      .map((goal) => {
                        const saved = currentActuals[metaKey("target", goal)] != null;
                        const draft = draftCurrentTargets[goal.id] ?? { target: String(currentActuals[metaKey("target", goal)] ?? ""), min: String(currentActuals[metaKey("min", goal)] ?? "") };
                        return (
                          <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                            <div className="ml-auto flex items-end gap-2">
                              <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                              <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftCurrentTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                              <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveCurrentTargetPair(goal, draft.target, draft.min)}>Set</Button>
                            </div>
                          </TodoRow>
                        );
                      })}
                  </TodoGroupCard>
                )}

                {showCurrentSection && subMonthlyReadinessRows.length > 0 && (!subMonthlyReadinessSectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`Team scorecards ready · ${currentMonthLabel}`}
                    meta={<>{subMonthlyReadinessDone}/{subMonthlyReadinessRows.length} ready · Goals added, weighted to 100% · Due {currentTargetDue.label} <DaysBadge diffDays={currentTargetDue.diffDays} /></>}
                    done={subMonthlyReadinessDone}
                    total={subMonthlyReadinessRows.length}
                    showCompleted={showReadinessCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "scorecardReady")}
                  >
                    {subMonthlyReadinessRows.filter((r) => showReadinessCompleted || !readinessDone(r)).length === 0 ? (
                      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All team scorecards ready</div>
                    ) : (
                      subMonthlyReadinessRows
                        .filter((r) => showReadinessCompleted || !readinessDone(r))
                        .map((row) => (
                          <TodoScorecardReadinessRow key={row.employee.id || row.employee.name} employee={row.employee} completion={row.completion} onGoToScorecards={() => onGoToScorecards(row.employee, currentMonthValue, "monthly")} />
                        ))
                    )}
                  </TodoGroupCard>
                )}
                {subQuarterlyReadinessRows.length > 0 && showQuarterlyCard(currentQuarterLabel) && (!subQuarterlyReadinessSectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`Team scorecards ready · ${currentQuarterLabel}`}
                    meta={<>{subQuarterlyReadinessDone}/{subQuarterlyReadinessRows.length} ready · Goals added, weighted to 100% · Due {currentQuarterTargetDue.label} <DaysBadge diffDays={currentQuarterTargetDue.diffDays} /></>}
                    done={subQuarterlyReadinessDone}
                    total={subQuarterlyReadinessRows.length}
                    showCompleted={showReadinessQCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "scorecardReadyQ")}
                  >
                    {subQuarterlyReadinessRows.filter((r) => showReadinessQCompleted || !readinessDone(r)).length === 0 ? (
                      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><CheckCircle2 className="size-4 text-[var(--sage-dark)]" /> All team scorecards ready</div>
                    ) : (
                      subQuarterlyReadinessRows
                        .filter((r) => showReadinessQCompleted || !readinessDone(r))
                        .map((row) => (
                          <TodoScorecardReadinessRow key={row.employee.id || row.employee.name} employee={row.employee} completion={row.completion} onGoToScorecards={() => onGoToScorecards(row.employee, currentMonthValue, "quarterly")} />
                        ))
                    )}
                  </TodoGroupCard>
                )}

                {showNextSection && subNextMonthly.length > 0 && (!subNextMonthlySectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`${nextMonthLabel} monthly goals`}
                    meta={<>{subNextMonthlyDone}/{subNextMonthly.length} set · Due {targetDue.label} <DaysBadge diffDays={targetDue.diffDays} /></>}
                    done={subNextMonthlyDone}
                    total={subNextMonthly.length}
                    showCompleted={showNextCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "next")}
                  >
                    {subNextMonthly
                      .filter((g) => showNextCompleted || nextActuals[metaKey("target", g)] == null)
                      .map((goal) => {
                        const saved = nextActuals[metaKey("target", goal)] != null;
                        const draft = draftTargets[goal.id] ?? { target: String(nextActuals[metaKey("target", goal)] ?? ""), min: String(nextActuals[metaKey("min", goal)] ?? "") };
                        return (
                          <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                            <div className="ml-auto flex items-end gap-2">
                              <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                              <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                              <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveTargetPair(goal, draft.target, draft.min)}>Set</Button>
                            </div>
                          </TodoRow>
                        );
                      })}
                  </TodoGroupCard>
                )}
                {subNextQuarterly.length > 0 && showQuarterlyCard(nextQuarterLabel) && (!subNextQuarterlySectionDone || showCompletedSections) && (
                  <TodoGroupCard
                    title={`${nextQuarterLabel} quarterly goals`}
                    meta={<>{subNextQuarterlyDone}/{subNextQuarterly.length} set · Due {nextQuarterTargetDue.label} <DaysBadge diffDays={nextQuarterTargetDue.diffDays} /></>}
                    done={subNextQuarterlyDone}
                    total={subNextQuarterly.length}
                    showCompleted={showNextQCompleted}
                    onToggleCompleted={() => toggleMgrCompleted(subProfile.id, "nextQ")}
                  >
                    {subNextQuarterly
                      .filter((g) => showNextQCompleted || nextActuals[metaKey("target", g)] == null)
                      .map((goal) => {
                        const saved = nextActuals[metaKey("target", goal)] != null;
                        const draft = draftTargets[goal.id] ?? { target: String(nextActuals[metaKey("target", goal)] ?? ""), min: String(nextActuals[metaKey("min", goal)] ?? "") };
                        return (
                          <TodoRow key={goal.id} name={goal.name} goalTier={goal.goalTier} location={goal.location} department={goal.department} saved={saved}>
                            <div className="ml-auto flex items-end gap-2">
                              <TodoNumberField label="Goal" value={draft.target} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, target: v } }))} />
                              <TodoNumberField label="Min" value={draft.min} onChange={(v) => setDraftTargets((prev) => ({ ...prev, [goal.id]: { ...draft, min: v } }))} />
                              <Button size="sm" className="h-8" disabled={draft.target === ""} onClick={() => onSaveTargetPair(goal, draft.target, draft.min)}>Set</Button>
                            </div>
                          </TodoRow>
                        );
                      })}
                  </TodoGroupCard>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

type GuideStep = { title: string; bg: string; border: string; numBg: string; body: string; bullets: string[] };

const guideStepsByRole: Record<"user" | "manager" | "admin", GuideStep[]> = {
  user: [
    {
      title: "My Scorecard",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "View all scorecards that have been submitted for you. Each card shows your goals, actuals, achievement percentages, and final bonus amount for that month.",
      bullets: [
        "Click My Scorecard in the sidebar",
        "Expand any card to see goal-by-goal detail — achievement %, actual vs. goal, and bonus contribution",
        "Scorecards are submitted by your manager — reach out to them if a month is missing",
        "A goal that doesn't meet its minimum threshold contributes $0 to your bonus for that month — its achievement % still shows and counts toward your overall achievement"
      ]
    },
    {
      title: "What If Scorecard",
      bg: "#f0f7fa", border: "#b8d4e0", numBg: "#185FA5",
      body: "Model how different actuals would change your bonus — without saving anything. Use this to understand how close you are to a target payout or what it would take to hit a goal.",
      bullets: [
        "Click What If Scorecard in the sidebar",
        "Your name and goals are pre-loaded from the current month",
        "Enter your base earnings and adjust any actuals to see live bonus estimates",
        "Nothing you enter here is saved — experiment freely"
      ]
    }
  ],
  manager: [
    {
      title: "To-do List",
      bg: "var(--brick-light)", border: "var(--taupe)", numBg: "var(--brick)",
      body: "Your prioritized task list for the month. Shows everything that still needs to be completed — entering actuals, setting goal values for upcoming months, and uploading payroll data. Tasks are grouped by due date.",
      bullets: [
        "Click To-do List in the sidebar",
        "Monthly tasks (last month's actuals) are due by the 17th of each month",
        "Current and next month goal values appear here as soon as they need to be set",
        "Use the month filter pills to focus on a specific period",
        "If you supervise other managers, switch to My managers to see and complete their pending tasks"
      ]
    },
    {
      title: "Goals & Actuals",
      bg: "#f0f7fa", border: "#b8d4e0", numBg: "#185FA5",
      body: "View the goal bank for your department and enter monthly actuals. Department actuals are shared — enter them once and they pre-fill on every scorecard for that department and month.",
      bullets: [
        "Click Goals & Actuals in the sidebar",
        "Use the month selector at the top to navigate between months",
        "Click the ⋮ menu on any goal row to enter the actual for that month",
        "Individual goal actuals are entered directly on each employee's scorecard card, not here",
        "Goals showing a — have no goal value set yet for that month — set them from the To-do List"
      ]
    },
    {
      title: "Team Scorecards",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "Build and submit scorecards for every employee on your team. Department actuals you've already entered pre-fill automatically — you just need to add individual goal actuals and confirm weights.",
      bullets: [
        "Click Team Scorecards in the sidebar",
        "Select the scorecard month at the top — you can view current and up to 3 months ahead, but can only submit for past months",
        "Expand an employee card to see their goals and current actuals",
        "Enter actuals for individual goals directly on the card",
        "Use the ⋮ menu on any goal row to adjust its weight for that scorecard",
        "All weights must total exactly 100% before you can submit",
        "Click Submit Scorecard — submitted scorecards go to a supervisor for review if one is configured",
        "Use + Add goal from an employee's card to pull in an existing goal or create a new one for that month"
      ]
    },
    {
      title: "Historical Data",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "Search and review all submitted scorecards for your team. Filter by period, employee name, department, or location. Useful for auditing past bonuses or looking up a specific employee's history.",
      bullets: [
        "Click Historical Data in the sidebar",
        "Select a period and optionally filter by name, department, or location",
        "Expand any card to see goal-level detail — achievement %, actuals, and bonus contribution",
        "Click ↓ Export filtered results CSV to download the current view as a spreadsheet"
      ]
    },
    {
      title: "What If Scorecard",
      bg: "#f0f7fa", border: "#b8d4e0", numBg: "#185FA5",
      body: "Model how different actuals, goal values, or weights affect the bonus for any employee on your team — without changing any real data. Helpful for planning conversations or explaining bonus calculations.",
      bullets: [
        "Click What If Scorecard in the sidebar",
        "Select any employee from your team",
        "Adjust actuals, weights, and earnings to explore different scenarios",
        "Nothing here is saved — all changes are for modeling only"
      ]
    },
    {
      title: "My Scorecard",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "If your account is linked to an employee record, you can view your own submitted scorecards here — the same view your employees see for themselves.",
      bullets: [
        "Click My Scorecard in the sidebar",
        "Only visible if your profile is linked to an employee name — ask an admin to set this up if it's missing",
        "Expand any card to see your goal-by-goal breakdown and bonus amount"
      ]
    }
  ],
  admin: [
    {
      title: "To-do List",
      bg: "var(--brick-light)", border: "var(--taupe)", numBg: "var(--brick)",
      body: "Your central task checklist for each month. Shows every pending item across the full workflow — Rippling upload, entering actuals, setting goal values, and more — with due dates and completion tracking.",
      bullets: [
        "Click To-do List in the sidebar",
        "Monthly tasks (Rippling upload + last month's actuals) are due by the 17th",
        "Current and next month goal values appear here as soon as they're due to be set",
        "Use the month filter pills at the top to focus on a specific period",
        "Switch to My managers to see and complete pending tasks on behalf of managers you supervise"
      ]
    },
    {
      title: "Goals & Actuals",
      bg: "#f0f7fa", border: "#b8d4e0", numBg: "#185FA5",
      body: "The goal bank is your permanent library of company, department, and individual goals. Goals are reused month to month and automatically applied to scorecards. Enter company and department actuals here once — they pre-fill everywhere.",
      bullets: [
        "Click Goals & Actuals in the sidebar",
        "Click + Add Goal to Bank to create a new goal — set its tier (Company, Department, or Individual), weight, and thresholds",
        "Individual goals can be assigned to a position (all employees with that title) or a specific named employee",
        "Use the month selector to navigate — click ⋮ on any goal row to enter or edit the actual for that month",
        "Goals can be deactivated without being deleted — all historical actuals and scorecard data remain intact",
        "Goals showing a — have no goal value set for that month — set them from the To-do List or directly from a scorecard card"
      ]
    },
    {
      title: "Team Scorecards",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "Build and submit scorecards for every employee across all departments. Company and department actuals you've entered pre-fill automatically. You can view current and future months for planning, but submissions are limited to past months.",
      bullets: [
        "Click Team Scorecards in the sidebar",
        "Select the scorecard month at the top — view up to 3 months ahead, submit only past months",
        "Expand any employee card to see their goals, weights, and actuals",
        "Enter actuals for individual goals directly on the card — company and dept actuals are pre-filled",
        "Use the ⋮ menu on any goal row to adjust its weight for that scorecard",
        "All weights must total exactly 100% before submitting",
        "Click Submit Scorecard — routes to the employee's supervisor for review if one is configured",
        "Use + Add goal to pull in an existing goal from the bank or create a brand-new one for that month"
      ]
    },
    {
      title: "Historical Data",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "Search, review, and export all submitted scorecards across the entire organization. Use this for auditing, payroll verification, or reviewing an employee's full bonus history.",
      bullets: [
        "Click Historical Data in the sidebar",
        "Filter by period, employee name, department, or location",
        "Expand any card to see goal-level detail — achievement %, actuals vs. goals, and bonus contribution",
        "Use Approve / Return buttons on submitted scorecards to complete the review workflow",
        "Click ↓ Export filtered results CSV to download the current view as a spreadsheet for payroll"
      ]
    },
    {
      title: "Reports",
      bg: "#f0f7fa", border: "#b8d4e0", numBg: "#185FA5",
      body: "View aggregated analytics across all scorecards and employees. See bonus totals by department, period, or goal — useful for budget planning and identifying trends.",
      bullets: [
        "Click Reports in the sidebar",
        "Filter by period, department, or location to narrow the data",
        "View total bonus payouts, average achievement, and goal-level breakdowns",
        "Export report data to CSV for further analysis"
      ]
    },
    {
      title: "Users",
      bg: "var(--brick-light)", border: "var(--taupe)", numBg: "var(--brick)",
      body: "Manage all user accounts — invite new managers and employees, set their role and department scope, link them to employee records, and configure supervisor relationships.",
      bullets: [
        "Click Users in the sidebar",
        "Click Invite User — enter their email, set their role (Admin / Manager / Employee), and choose their department and location scope",
        "Link a user to an employee record so they can see their own scorecard under My Scorecard",
        "Set a Supervisor for each manager to enable scorecard review routing and the My managers To-do filter",
        "Use 👁 View as to see exactly what any user sees — useful for troubleshooting and training",
        "Enable Maintenance Mode to lock out non-admin users while making bulk changes"
      ]
    },
    {
      title: "What If Scorecard",
      bg: "#f0f7fa", border: "#b8d4e0", numBg: "#185FA5",
      body: "Model bonus scenarios for any employee without changing any real data. Useful for planning, explaining how the bonus formula works, or previewing the effect of a goal change.",
      bullets: [
        "Click What If Scorecard in the sidebar",
        "Select any employee in the system",
        "Adjust actuals, goal values, weights, and earnings to see live bonus estimates",
        "Nothing here is saved — all inputs are for modeling only"
      ]
    },
    {
      title: "My Scorecard",
      bg: "#eef5ec", border: "#aacfa5", numBg: "#1a5c1a",
      body: "If your account is linked to an employee record, you can view your own submitted scorecards here — the same view your employees see.",
      bullets: [
        "Click My Scorecard in the sidebar",
        "Only visible if your profile is linked to an employee name — set this under Users by editing your own account",
        "Expand any card to see your goal-by-goal breakdown and final bonus amount"
      ]
    }
  ]
};

const guideTipsByRole: Record<"user" | "manager" | "admin", string[]> = {
  user: [
    "Your scorecard is submitted by your manager — you can't edit it directly. Contact them if a month is missing.",
    "Scorecards are capped at <strong>200%</strong> total weighted achievement",
    "If a goal's actual doesn't meet its minimum threshold, that goal contributes <strong>$0</strong> to your bonus — even if you were close. Its achievement % still shows on the scorecard",
    "Use <strong>What If Scorecard</strong> to see exactly what actuals you'd need to reach a target bonus"
  ],
  manager: [
    "All goal weights on a scorecard must total exactly <strong>100%</strong> — you'll see a warning if they don't and won't be able to submit",
    "Scorecards are <strong>capped at 200%</strong> total weighted achievement",
    "Achievements of <strong>120%+</strong> on a single goal are flagged for review but not automatically capped",
    "If a goal's actual doesn't meet its minimum threshold, that goal contributes <strong>$0</strong> to the bonus (its achievement % still shows)",
    "Department actuals only need to be entered once — they automatically apply to every employee in that department for the same month",
    "You can view future months in Team Scorecards for planning, but scorecards can only be submitted for past months",
    "If a supervisor is set for your account, submitted scorecards will route to them for approval before they're finalized"
  ],
  admin: [
    "Upload Rippling data for the <strong>previous completed month</strong> — e.g. upload May's data in early June once payroll is finalized",
    "All goal weights on a scorecard must total exactly <strong>100%</strong> — the builder warns you before you can submit",
    "Scorecards are <strong>capped at 200%</strong> total weighted achievement",
    "Achievements of <strong>120%+</strong> on a single goal are flagged for review but not automatically capped",
    "If a goal's actual doesn't meet its minimum threshold, that goal contributes <strong>$0</strong> to the bonus (its achievement % still shows)",
    "Goals can be <strong>deactivated</strong> without being deleted — history and past actuals stay intact",
    "Set a <strong>Supervisor</strong> for each manager under Users to enable scorecard review routing and the My managers To-do filter",
    "Use <strong>Maintenance Mode</strong> (under Users) to lock out non-admin users while making bulk changes to goals or data"
  ]
};

function GuideScreen({ profile }: { profile: ManagerProfile | null }) {
  const userRole = profile?.role ?? "user";
  const canSwitchView = userRole === "admin" || userRole === "manager";
  const availableTabs: Array<"user" | "manager" | "admin"> =
    userRole === "admin" ? ["admin", "manager", "user"] :
    userRole === "manager" ? ["manager", "user"] : ["user"];
  const [viewAs, setViewAs] = useState<"user" | "manager" | "admin">(
    userRole === "admin" ? "admin" : userRole === "manager" ? "manager" : "user"
  );

  const steps = guideStepsByRole[viewAs];
  const tips = guideTipsByRole[viewAs];
  const tabLabel: Record<string, string> = { admin: "Admin", manager: "Manager", user: "Employee" };

  return (
    <div className="screen active">
      <section>
        <div className="section-title">How to use this app</div>
        <p style={{ fontSize: "13px", color: "var(--text-muted)", lineHeight: 1.7, marginTop: "4px" }}>
          {viewAs === "user" && "As an employee, you can view your submitted scorecards and use the What If tool to model bonus scenarios. Each section below explains what it does and how to use it."}
          {viewAs === "manager" && "As a manager, you have access to the To-do List, Goals & Actuals, Team Scorecards, Historical Data, What If Scorecard, and My Scorecard. Each section below covers one tab in the sidebar."}
          {viewAs === "admin" && "As an admin, you have access to every section of the app. Each section below covers one tab in the sidebar — read through to understand the full monthly workflow."}
        </p>
        {canSwitchView && (
          <div style={{ display: "flex", gap: "6px", marginTop: "14px" }}>
            {availableTabs.map((tab) => (
              <button
                key={tab}
                onClick={() => setViewAs(tab)}
                style={{
                  padding: "5px 14px", fontSize: "12px", fontFamily: "var(--sans)", fontWeight: 600,
                  border: "1.5px solid var(--border)", borderRadius: "99px", cursor: "pointer",
                  background: viewAs === tab ? "var(--brick)" : "var(--surface2)",
                  color: viewAs === tab ? "#fff" : "var(--text-muted)",
                  transition: "background 0.15s, color 0.15s"
                }}
              >
                {tabLabel[tab]}
              </button>
            ))}
          </div>
        )}
      </section>
      {steps.map((step, index) => (
        <section key={step.title} style={{ background: step.bg, borderColor: step.border }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <div style={{ width: "28px", height: "28px", borderRadius: "50%", background: step.numBg, color: "#fff", fontSize: "13px", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{index + 1}</div>
            <div className="section-title" style={{ margin: 0 }}>{step.title}</div>
          </div>
          <p style={{ fontSize: "13px", color: "var(--text)", lineHeight: 1.7, marginBottom: "8px" }}>{step.body}</p>
          <ul style={{ fontSize: "13px", color: "var(--text-muted)", lineHeight: 1.9, paddingLeft: "18px" }}>
            {step.bullets.map((b) => <li key={b}>{b}</li>)}
          </ul>
        </section>
      ))}
      <section style={{ background: "var(--surface2)", borderStyle: "dashed" }}>
        <div className="section-title">Tips</div>
        <ul style={{ fontSize: "13px", color: "var(--text-muted)", lineHeight: 1.9, paddingLeft: "18px" }}>
          {tips.map((t) => <li key={t} dangerouslySetInnerHTML={{ __html: t }} />)}
        </ul>
      </section>
    </div>
  );
}

type PlayGoal = {
  id: string;
  name: string;
  goalTier: GoalTier;
  location?: string;
  department?: string;
  role?: string;
  lowerBetter: boolean;
  capped: "yes" | "no";
  capPct: number;
  target: string;
  min: string;
  actual: string;
  weight: string;
};

// The goals on someone's Team Scorecards card for a period, built the same way the card builds
// them: their role/department goals plus assigned company goals for the period type, the
// manager's per-employee settings (removed/added goals, weight overrides), de-duplicated, with
// Goals & Actuals targets/mins (Goals Bank defaults when unset) and, for monthly cards, the
// cross-department ratio split.
function scorecardGoalsForEmployee(input: {
  employee: Employee;
  periodType: "monthly" | "quarterly";
  isoMonth: string;
  allGoals: Goal[];
  goalAssignments: GoalAssignment[];
  actuals: ActualsByKey;
  settings?: EmployeeScorecardSettings;
  ratioTierTargets: RatioTierTargets;
}): EditableGoal[] {
  const { employee, periodType, isoMonth, allGoals, actuals, settings } = input;
  const baseGoals = employeeGoalsForPeriod(employee, allGoals, input.goalAssignments, actuals, isoMonth);
  const base = baseGoals
    .filter((g) => (periodType === "quarterly" ? g.periodType === "quarterly" : g.periodType !== "quarterly"))
    .map((g) => g.id);
  let ids = base;
  if (settings) {
    const excluded = new Set(settings.excludedGoalIds);
    const extras = settings.addedGoalIds.filter((id) => !base.includes(id) && allGoals.some((g) => g.id === id));
    ids = [...base.filter((id) => !excluded.has(id)), ...extras];
  }
  ids = dedupeGoalIds(ids, [...baseGoals, ...allGoals]);
  const weightOverrides = settings?.weightOverrides ?? {};
  const editable: EditableGoal[] = ids
    .map((id) => allGoals.find((g) => g.id === id))
    .filter((g): g is Goal => !!g && goalActiveForMonth(g, isoMonth))
    .map((g) => {
      const actual = actuals[personalActualKey(g, employee.name)];
      return {
        ...g,
        scTarget: actuals[metaKey("target", g)] != null ? Number(actuals[metaKey("target", g)]) : g.goalValue,
        scMin: actuals[metaKey("min", g)] != null ? Number(actuals[metaKey("min", g)]) : g.minValue,
        scActual: actual != null ? Number(actual) : null,
        scWeight: weightOverrides[g.name] != null ? weightOverrides[g.name] : (g.weight ?? 0)
      };
    });
  // Per-department hours are stored per month, so the cross-department split is monthly-only.
  if (periodType !== "monthly") return editable;
  return applyCrossDeptSplit({ goals: editable, isoMonth, role: employee.role, deptHours: readDeptHours(actuals, employee.name), tierTargets: input.ratioTierTargets });
}

function WhatIfScreen(props: {
  allGoals: Goal[];
  profile: ManagerProfile | null;
  latestEmployees: Employee[];
  allEmployees: Employee[];
  allActuals: Record<string, ActualsByKey>;
  goalAssignments: GoalAssignment[];
  employeeScorecardSettings: EmployeeScorecardSettings[];
  employeePeriodTypes: Record<string, "monthly" | "quarterly">;
  scorecards: Scorecard[];
  // The calendar month What If opens on (this month, as Team Scorecards does).
  month: string;
  // Rippling uploads by month ("YYYY-MM"), for quarterly earnings.
  rippling: Record<string, Employee[]>;
}) {
  const ratioTierTargets = React.useContext(RatioTierTargetsContext);
  const isUser = props.profile?.role === "user";
  const defaultEmpName = isUser ? (props.profile?.linkedEmployeeName || "") : "";
  const [selectedEmpName, setSelectedEmpName] = useState(defaultEmpName);
  const [earningsInput, setEarningsInput] = useState("");
  // Pay from the latest earlier Rippling upload, offered (never filled in automatically) when the
  // period's own payroll isn't uploaded yet.
  // For a quarterly card it is already tripled, so a quarter is never priced at one month's pay.
  const [earlierPay, setEarlierPay] = useState<{ label: string; amount: number; months: number } | null>(null);
  // Quarter months estimated at another month's pay, and the amount they went into, so the note
  // shows only while the field still holds that amount.
  const [payGaps, setPayGaps] = useState<{ amount: string; basis: string; notInUpload: string[]; notUploaded: string[] } | null>(null);
  const [hourlyRateInput, setHourlyRateInput] = useState("");
  const [bonusPctInput, setBonusPctInput] = useState("10");
  const [playGoals, setPlayGoals] = useState<PlayGoal[]>([]);
  const monthLabel = formatMonthLabel(props.month);
  const quarterLabel = quarterKeyForMonth(props.month);
  // The employee's saved scorecards, newest first.
  const empScorecards = useMemo(
    () => props.scorecards
      .filter((sc) => sc.employeeName === selectedEmpName)
      .sort((a, b) => historyPeriodKey(b.scorecardMonth).localeCompare(historyPeriodKey(a.scorecardMonth))),
    [props.scorecards, selectedEmpName]
  );
  // Same period Team Scorecards puts them on: quarterly only when set for them, else monthly.
  const periodType: "monthly" | "quarterly" = props.employeePeriodTypes[selectedEmpName] === "quarterly" ? "quarterly" : "monthly";
  const periodLabel = periodType === "quarterly" ? quarterLabel : monthLabel;
  // Team Scorecards' period: a quarter is keyed by its first month.
  const periodIso = periodType === "quarterly" ? quarterToIsoMonth(quarterLabel) : props.month;
  // Goals & Actuals as Team Scorecards reads it: the month's entries plus the quarter's.
  const periodActuals: ActualsByKey = {
    ...(props.allActuals[formatMonthLabel(periodIso)] || {}),
    ...(props.allActuals[quarterKeyForMonth(periodIso)] || {})
  };
  // The saved scorecard for that period, if one exists.
  const currentScorecard = empScorecards.find((sc) => sc.scorecardMonth === periodLabel);
  const teamEmployees = useMemo(
    () => scopedEmployeesForProfile(props.latestEmployees, props.profile, props.allEmployees),
    [props.latestEmployees, props.profile, props.allEmployees]
  );
  const employeeOptions = useMemo(() => {
    if (isUser) return props.latestEmployees.filter((e) => e.name === props.profile?.linkedEmployeeName);
    const opts = [...teamEmployees];
    if (props.profile?.linkedEmployeeName) {
      const self = props.latestEmployees.find((e) => e.name === props.profile!.linkedEmployeeName);
      if (self && !opts.some((e) => e.name === self.name)) opts.unshift(self);
    }
    return opts;
  }, [isUser, teamEmployees, props.latestEmployees, props.profile]);
  const selectedEmp = props.latestEmployees.find((e) => e.name === selectedEmpName);

  // The Goals Bank goal a saved scorecard goal came from, so its Goals & Actuals keys can be
  // read. Same tier/name/location/department; an employee-assigned goal beats a role match.
  function bankGoalFor(sg: ScorecardGoal, employeeName: string): Goal | undefined {
    const candidates = props.allGoals.filter((g) =>
      g.goalTier === sg.goalTier && g.name === sg.name &&
      (g.location || "") === (sg.location || "") && (g.department || "") === (sg.department || "")
    );
    return candidates.find((g) => g.employeeName === employeeName)
      ?? candidates.find((g) => !g.employeeName && (g.role || "") === (sg.role || ""))
      ?? candidates.find((g) => !g.employeeName);
  }

  // The goals on the employee's Team Scorecards card for the period, with its targets, mins and
  // weights. Actuals are filled only when asked (the "Use current scorecard" fallback).
  function scorecardPlayGoals(emp: Employee | undefined, withActuals: boolean): PlayGoal[] {
    if (!emp) return [];
    const goals = scorecardGoalsForEmployee({
      employee: emp,
      periodType,
      isoMonth: periodIso,
      allGoals: props.allGoals,
      goalAssignments: props.goalAssignments,
      actuals: periodActuals,
      settings: props.employeeScorecardSettings.find((st) => st.employeeName === emp.name && st.periodType === periodType),
      ratioTierTargets
    });
    return goals.map((g, i) => ({
      id: `${g.id}-${i}`, name: g.name, goalTier: g.goalTier, location: g.location, department: g.department,
      role: g.role, lowerBetter: g.lowerBetter, capped: g.capped, capPct: g.capPct,
      target: g.scTarget != null ? String(g.scTarget) : "",
      min: g.scMin != null ? String(g.scMin) : "",
      actual: withActuals && g.scActual != null ? String(g.scActual) : "",
      weight: String(g.scWeight ?? 0)
    }));
  }

  useEffect(() => {
    if (!selectedEmpName) {
      setPlayGoals([]);
      setEarningsInput("");
      setBonusPctInput("10");
      return;
    }
    const emp = props.latestEmployees.find((e) => e.name === selectedEmpName);
    setEarningsInput("");
    setEarlierPay(null);
    setPayGaps(null);
    setHourlyRateInput(emp?.hourlyRate ? String(emp.hourlyRate) : "");
    // Bonus rate: this period's saved scorecard, else their most recent one, else the 10% default.
    setBonusPctInput(String((currentScorecard ?? empScorecards[0])?.bonusPotentialPct || 10));
    setPlayGoals(scorecardPlayGoals(emp, false));
  }, [selectedEmpName]); // eslint-disable-line react-hooks/exhaustive-deps

  const earnings = Number(earningsInput) || 0;
  const hourlyRate = Number(hourlyRateInput) || 0;
  const bonusPct = bonusPctInput === "" ? 0 : Number(bonusPctInput) || 0;
  const impliedHours = hourlyRate > 0 && earnings > 0 ? earnings / hourlyRate : 0;
  const liveGoals = playGoals.map((pg) =>
    calculateGoal({
      goal: { name: pg.name, goalTier: pg.goalTier, location: pg.location, department: pg.department, role: pg.role, lowerBetter: pg.lowerBetter, capped: pg.capped, capPct: pg.capPct },
      target: Number(pg.target) || 0, min: Number(pg.min) || 0,
      actual: pg.actual === "" ? null : Number(pg.actual),
      weight: Number(pg.weight) || 0, baseEarnings: earnings, bonusPotentialPct: bonusPct
    })
  );
  const totalWeight = playGoals.reduce((sum, pg) => sum + (Number(pg.weight) || 0), 0);
  const weightedAchievement = liveGoals.reduce((sum, g) => sum + g.weighted, 0);
  const cappedAch = bonusAchievement(liveGoals);
  const belowMinCount = liveGoals.filter((g) => g.actual != null && !g.metMin && g.weight > 0).length;
  const bonusAmount = earnings * (cappedAch / 100) * (bonusPct / 100);
  const effectiveHourly = impliedHours > 0 ? (earnings + bonusAmount) / impliedHours : null;

  function updateGoal(id: string, field: keyof PlayGoal, value: string) {
    setPlayGoals((prev) => prev.map((pg) => pg.id === id ? { ...pg, [field]: value } : pg));
  }

  function loadCurrentScorecard() {
    const sc = currentScorecard;
    if (sc) {
      // Load the saved scorecard's goals (company ones and any the manager added or re-weighted),
      // actuals, weights, earnings and bonus rate. Targets and mins come from Goals & Actuals so
      // later target changes show; the saved values stand in only where Goals & Actuals has none.
      setEarlierPay(null);
      setPayGaps(null);
      setEarningsInput(sc.baseEarnings > 0 ? sc.baseEarnings.toFixed(2) : "");
      if (sc.hourlyRate) setHourlyRateInput(String(sc.hourlyRate));
      setBonusPctInput(String(sc.bonusPotentialPct || 10));
      setPlayGoals(sc.goals.map((g, i) => {
        // Cross-department split goals carry their own split targets; keep those as saved.
        const bankGoal = g.split ? undefined : bankGoalFor(g, sc.employeeName);
        const tVal = bankGoal ? periodActuals[metaKey("target", bankGoal)] : null;
        const mVal = bankGoal ? periodActuals[metaKey("min", bankGoal)] : null;
        return {
          id: `saved-${i}-${g.name}`, name: g.name, goalTier: g.goalTier, location: g.location, department: g.department,
          role: g.role, lowerBetter: g.lowerBetter, capped: g.capped, capPct: g.capPct,
          target: tVal != null ? String(tVal) : String(g.target ?? ""),
          min: mVal != null ? String(mVal) : String(g.min ?? ""),
          actual: g.actual != null ? String(g.actual) : "",
          weight: String(g.weight ?? 0)
        };
      }));
      return;
    }
    // No saved scorecard yet for this period: build it as Team Scorecards does, with Rippling pay.
    const emp = props.latestEmployees.find((e) => e.name === selectedEmpName);
    if (!emp) return;
    // Monthly cards use that month's upload. Quarterly cards add up the quarter's uploaded months
    // (each priced by its own pay basis) and estimate any month without one at the latest month's
    // pay, so a quarter always counts three months. With no payroll in the period at all, the
    // latest earlier upload is offered as a choice (tripled for a quarter).
    const payOf = (row: Employee) => baseEarnings({ payType: row.payType, hourlyRate: row.hourlyRate, hours: row.hoursWorked, annualPay: row.annualPay, grossEarnings: row.grossEarnings, periodType: "monthly" });
    let earnings = 0;
    let gaps: { basis: string; notInUpload: string[]; notUploaded: string[] } | null = null;
    if (emp.manual) {
      earnings = baseEarnings({ payType: emp.payType, hourlyRate: emp.hourlyRate, hours: emp.hoursWorked, annualPay: emp.annualPay, grossEarnings: emp.grossEarnings, periodType });
    } else if (periodType === "quarterly") {
      const q = estimateQuarterlyEmployee({ employeeName: emp.name, qMonths: scorecardPayrollMonths(quarterLabel), ripplingByMonth: props.rippling });
      earnings = q.quarterlyEarnings ?? 0;
      if (q.estimatedFrom) gaps = { basis: q.estimatedFrom, notInUpload: q.notInUpload, notUploaded: q.notUploaded };
    } else {
      const own = (props.rippling[periodIso] || []).find((e) => e.name === emp.name);
      if (own) earnings = payOf(own);
    }
    setEarningsInput(earnings > 0 ? earnings.toFixed(2) : "");
    setEarlierPay(null);
    setPayGaps(earnings > 0 && gaps ? { amount: earnings.toFixed(2), ...gaps } : null);
    if (earnings <= 0 && !emp.manual) {
      const periodStart = periodType === "quarterly" ? quarterToIsoMonth(quarterLabel) : periodIso;
      const earlierMonth = Object.keys(props.rippling).sort().reverse()
        .find((m) => m < periodStart && (props.rippling[m] || []).some((e) => e.name === emp.name));
      const row = earlierMonth ? props.rippling[earlierMonth].find((e) => e.name === emp.name) : undefined;
      const amount = row ? payOf(row) : 0;
      const months = periodType === "quarterly" ? 3 : 1;
      if (earlierMonth && amount > 0) setEarlierPay({ label: formatMonthLabel(earlierMonth), amount: amount * months, months });
    }
    if (emp.hourlyRate) setHourlyRateInput(String(emp.hourlyRate));
    setPlayGoals(scorecardPlayGoals(emp, true));
  }

  return (
    <div className="screen active">
      <p className="mb-1 text-[13px] text-muted-foreground">
        Explore how changes to goals, actuals, and weights affect bonus calculations. Nothing here is saved.
      </p>

      <section>
        <div className="flex flex-wrap items-end gap-3">
          {!isUser && (
            <DrawerField label="Employee" className="min-w-[12rem] flex-1">
              <Select value={selectedEmpName || undefined} onValueChange={(v) => setSelectedEmpName(v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select employee…" /></SelectTrigger>
                <SelectContent>
                  {employeeOptions.map((emp) => <SelectItem key={emp.id} value={emp.name}>{emp.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </DrawerField>
          )}
          {isUser && props.profile?.linkedEmployeeName && (
            <DrawerField label="Employee" className="min-w-[12rem] flex-1">
              <div className="flex h-9 items-center rounded-md border border-input bg-muted/50 px-3 text-[13px] text-foreground">{props.profile.linkedEmployeeName}</div>
            </DrawerField>
          )}
          <DrawerField label="Base earnings" htmlFor="wi-earnings" className="relative w-[140px]">
            <Input id="wi-earnings" type="number" value={earningsInput} onChange={(e) => setEarningsInput(e.target.value)} placeholder="0.00" className="tabular-nums" />
            {earlierPay && earningsInput === "" && (
              <button
                type="button"
                onClick={() => setEarningsInput(earlierPay.amount.toFixed(2))}
                className="absolute left-0 top-full mt-1 whitespace-nowrap text-left text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                title={`No ${periodLabel} payroll uploaded yet. Use ${earlierPay.label}'s Rippling pay${earlierPay.months > 1 ? ` for each of the quarter's ${earlierPay.months} months` : ""} instead.`}
              >
                Use {earlierPay.label} pay{earlierPay.months > 1 ? ` × ${earlierPay.months}` : ""} ({formatCurrency(earlierPay.amount)})
              </button>
            )}
            {payGaps && earningsInput === payGaps.amount && (() => {
              const names = (ms: string[]) => ms.map((m) => formatMonthLabel(m).split(" ")[0]).join(" and ");
              const parts = [
                payGaps.notInUpload.length > 0 && `not in ${names(payGaps.notInUpload)} payroll`,
                payGaps.notUploaded.length > 0 && `${names(payGaps.notUploaded)} not uploaded yet`
              ].filter(Boolean).join("; ");
              return (
                <p
                  className="absolute left-0 top-full mt-1 whitespace-nowrap text-[11px] text-amber-600 dark:text-amber-400"
                  title={`${periodLabel} earnings add up the months with a Rippling upload that includes this person, and count each other month at ${formatMonthLabel(payGaps.basis)} pay.`}
                >
                  {names([...payGaps.notInUpload, ...payGaps.notUploaded].sort())} estimated at {names([payGaps.basis])} pay: {parts}
                </p>
              );
            })()}
          </DrawerField>
          <DrawerField label="Hourly rate" htmlFor="wi-hourly" className="w-[130px]">
            <Input id="wi-hourly" type="number" value={hourlyRateInput} onChange={(e) => setHourlyRateInput(e.target.value)} placeholder="0.00" className="tabular-nums" />
          </DrawerField>
          <DrawerField label="Bonus potential %" htmlFor="wi-bonus-pct" className="w-[130px]">
            <Input id="wi-bonus-pct" type="number" value={bonusPctInput} onChange={(e) => setBonusPctInput(e.target.value)} placeholder="10" className="tabular-nums" />
          </DrawerField>
          {selectedEmpName && (
            <div className="flex flex-col gap-1 pb-1">
              <button
                onClick={loadCurrentScorecard}
                style={{ padding: "6px 14px", fontSize: "12px", fontFamily: "var(--sans)", fontWeight: 600, border: "1.5px solid var(--brick)", borderRadius: "var(--radius-sm)", background: "var(--brick-light)", color: "var(--brick)", cursor: "pointer", whiteSpace: "nowrap" }}
                title={currentScorecard
                  ? `Load ${selectedEmpName}'s saved ${currentScorecard.scorecardMonth} scorecard (goals, weights, actuals, earnings and bonus rate) with targets and minimums from Goals & Actuals`
                  : `No saved ${periodLabel} scorecard yet: load the goals, targets and actuals from Team Scorecards and Rippling earnings`}
              >
                ↓ Use current scorecard
              </button>
              {selectedEmp && (
                <div className="text-[11px] text-muted-foreground">
                  {selectedEmp.role}{selectedEmp.department ? ` · ${selectedEmp.department}` : ""}{selectedEmp.location ? ` · ${selectedEmp.location}` : ""}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {selectedEmpName && (
        <section style={{ padding: 0 }} className="overflow-hidden">
          {playGoals.length > 0 ? (
            <Table className="text-[12px]">
              <TableHeader className="bg-muted/40 [&_th]:h-8 [&_th]:px-2 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
                <TableRow className="hover:bg-transparent">
                  <TableHead>Type</TableHead>
                  <TableHead>Goal Name</TableHead>
                  <TableHead className="text-center">Goal</TableHead>
                  <TableHead className="text-center">Min</TableHead>
                  <TableHead className="text-center">Actual</TableHead>
                  <TableHead className="text-center">Lower</TableHead>
                  <TableHead className="text-center">Weight</TableHead>
                  <TableHead className="text-center">Achieve</TableHead>
                  <TableHead className="text-right">Bonus</TableHead>
                  <TableHead className="w-8" />
                </TableRow>
              </TableHeader>
              <TableBody className="[&_td]:px-2 [&_td]:py-1.5">
                {playGoals.map((pg, i) => {
                  const sc = liveGoals[i];
                  const isCustom = pg.id.startsWith("custom-");
                  return (
                    <TableRow key={pg.id} className="group hover:bg-transparent">
                      <TableCell>
                        {isCustom ? (
                          <Select value={pg.goalTier} onValueChange={(v) => updateGoal(pg.id, "goalTier", v)}>
                            <SelectTrigger size="sm" className="h-7 w-[112px] text-[11px]"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="company">Company</SelectItem>
                              <SelectItem value="department">Department</SelectItem>
                              <SelectItem value="individual">Individual</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : <TierBadge tier={pg.goalTier} />}
                      </TableCell>
                      <TableCell className="font-medium text-foreground">
                        {isCustom ? (
                          <Input type="text" value={pg.name} onChange={(e) => updateGoal(pg.id, "name", e.target.value)} placeholder="Goal name" className="h-7 w-[150px] text-[12px]" />
                        ) : <span className="flex items-center gap-1.5">{pg.name}<GoalScopeTags location={pg.location} department={pg.department} /></span>}
                      </TableCell>
                      <TableCell className="text-center"><Input type="number" value={pg.target} onChange={(e) => updateGoal(pg.id, "target", e.target.value)} className="h-7 w-[72px] text-center text-[12px] tabular-nums" /></TableCell>
                      <TableCell className="text-center"><Input type="number" value={pg.min} onChange={(e) => updateGoal(pg.id, "min", e.target.value)} className="h-7 w-[72px] text-center text-[12px] tabular-nums" /></TableCell>
                      <TableCell className="text-center"><Input type="number" value={pg.actual} onChange={(e) => updateGoal(pg.id, "actual", e.target.value)} placeholder="—" className="h-7 w-[72px] text-center text-[12px] tabular-nums" /></TableCell>
                      <TableCell className="text-center">
                        <Button type="button" variant={pg.lowerBetter ? "default" : "outline"} size="sm" className="h-7 px-2.5 text-[11px]" title={pg.lowerBetter ? "Lower is better (click to toggle)" : "Higher is better (click to toggle)"} onClick={() => setPlayGoals((prev) => prev.map((g) => g.id === pg.id ? { ...g, lowerBetter: !g.lowerBetter } : g))}>
                          {pg.lowerBetter ? "Yes" : "No"}
                        </Button>
                      </TableCell>
                      <TableCell className="text-center"><Input type="number" value={pg.weight} onChange={(e) => updateGoal(pg.id, "weight", e.target.value)} className="h-7 w-[64px] text-center text-[12px] tabular-nums" /></TableCell>
                      <TableCell className="text-center font-semibold tabular-nums">
                        {sc.actual != null
                          ? (sc.metMin
                            ? <span style={{ color: sc.achievement >= 100 ? "#2D6B1A" : "var(--brick)" }}>{sc.achievement.toFixed(1)}%</span>
                            : <span className="text-[#9B2C2C]" title="Below the minimum — this goal pays $0">{sc.achievement.toFixed(1)}%<span className="block text-[10.5px] font-normal">Below min</span></span>)
                          : <span className="text-[var(--text-faint)]">—</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(sc.bonusContribution)}</TableCell>
                      <TableCell className="text-right">
                        <button type="button" title="Remove goal" onClick={() => setPlayGoals((prev) => prev.filter((g) => g.id !== pg.id))} className="inline-flex size-6 items-center justify-center rounded-md text-[#9B2C2C] opacity-0 transition-opacity hover:bg-[#9B2C2C]/10 focus-visible:opacity-100 group-hover:opacity-100">
                          <X className="size-3.5" />
                        </button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No goals found for this employee. Add one below.</div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-border px-3 py-3">
            <Button variant="outline" size="sm" className="text-[12px]" onClick={() => {
              setPlayGoals((prev) => [
                ...prev,
                { id: `custom-${Date.now()}`, name: "", goalTier: "individual" as const, lowerBetter: false, capped: "no" as const, capPct: 100, target: "", min: "", actual: "", weight: "0" }
              ]);
            }}>+ Add goal</Button>
            <span className={`ml-auto text-[11.5px] tabular-nums ${totalWeight !== 100 ? "font-semibold text-primary" : "text-muted-foreground"}`}>
              Total weight: {totalWeight.toFixed(1)}%{totalWeight !== 100 ? " — must equal 100" : ""}
            </span>
          </div>
        </section>
      )}

      {selectedEmpName && playGoals.length > 0 && (
        <div>
          <h2 className="mb-3 text-[13px] font-semibold text-foreground">Live results</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <KpiTile label="Base earnings" value={formatCurrency(earnings)} />
            <KpiTile
              label="Bonus achievement"
              value={`${cappedAch.toFixed(1)}%`}
              sub={belowMinCount > 0
                ? `Overall ${weightedAchievement.toFixed(1)}% — ${belowMinCount === 1 ? "1 goal below min doesn't" : `${belowMinCount} goals below min don't`} pay`
                : weightedAchievement > 200 ? `Overall ${weightedAchievement.toFixed(1)}% — bonus capped at 200%` : undefined}
              accent
            />
            <KpiTile label="Estimated bonus" value={formatCurrency(bonusAmount)} accent />
            <KpiTile label="Total pay" value={formatCurrency(earnings + bonusAmount)} />
            {effectiveHourly !== null && <KpiTile label="Effective hourly" value={`$${effectiveHourly.toFixed(2)}/hr`} />}
          </div>
        </div>
      )}
    </div>
  );
}

function MigrateScreen() {
  return (
    <div className="screen active"><section><div className="section-title">Migrate Local Data to Supabase</div><p>This React version preserves the same legacy localStorage keys. Use this only from a browser that contains the original local data.</p><button className="submit-btn" onClick={() => alert("Migration uses the preserved Supabase table contracts and should be run only after a real Supabase smoke test.")}>Start Migration</button></section></div>
  );
}

// Pop-up shown before a Rippling upload is saved when salaried employees from the previous
// month are missing from it. Each must be answered: keep (carried forward unchanged), deactivate
// their scorecard for just this month, or for this month and every month after.
function MissingSalariedModal(props: {
  month: string;
  missing: MissingSalaried[];
  onSave: (decisions: Record<string, MissingSalariedDecision>) => Promise<void> | void;
  onCancel: () => void;
}) {
  const [decisions, setDecisions] = useState<Record<string, MissingSalariedDecision>>({});
  const [saving, setSaving] = useState(false);
  const monthLabel = formatMonthLabel(props.month);
  const answered = props.missing.filter((m) => decisions[m.employee.name]).length;
  const options: { value: MissingSalariedDecision; label: string }[] = [
    { value: "keep", label: "No, keep their scorecard" },
    { value: "month", label: `Deactivate for ${monthLabel} only` },
    { value: "from", label: `Deactivate for ${monthLabel} and all future months` }
  ];

  async function save() {
    setSaving(true);
    try { await props.onSave(decisions); } finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="missing-salaried-title">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="border-b border-border px-5 py-4">
          <div id="missing-salaried-title" className="text-[15px] font-semibold text-foreground">Salaried employees missing from the {monthLabel} upload</div>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            Anyone you keep is carried forward with the same title, department, location, manager and salary as their last upload.
          </p>
        </div>
        <div className="flex-1 divide-y divide-border overflow-y-auto">
          {props.missing.map(({ employee, fromMonth }) => {
            const choice = decisions[employee.name];
            return (
              <div key={employee.name} className={cn("px-5 py-3.5", !choice && "bg-destructive/5")}>
                <p className="text-[13px] text-foreground">
                  <span className="font-semibold">{employee.name}</span> was not found in the rippling data upload for {monthLabel}. Do you want to deactivate their scorecard?
                </p>
                <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {[employee.role, employee.department, employee.location, employee.annualPay ? `${formatCurrency(employee.annualPay)}/yr` : ""].filter(Boolean).join(" · ")} — last in {formatMonthLabel(fromMonth)}
                </div>
                <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={`${employee.name} scorecard`}>
                  {options.map((o) => (
                    <Button
                      key={o.value}
                      type="button"
                      size="sm"
                      role="radio"
                      aria-checked={choice === o.value}
                      variant={choice === o.value ? "default" : "outline"}
                      className="h-8 text-[12px]"
                      onClick={() => setDecisions((d) => ({ ...d, [employee.name]: o.value }))}
                    >
                      {o.label}
                    </Button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
          <span className="text-[12.5px] text-muted-foreground">{answered} of {props.missing.length} answered</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="text-[12px]" disabled={saving} onClick={props.onCancel}>Cancel upload</Button>
            <Button size="sm" disabled={saving || answered < props.missing.length} onClick={save}>{saving ? "Saving…" : "Save upload"}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Pop-up on the Rippling Data page: every row whose CSV Manager doesn't line up with the app
// (unknown name, ambiguous name, or a different supervisor on the Users page) must have its
// manager picked by the uploader before the upload can be saved.
function ManagerIssuesModal(props: {
  issues: ManagerIssue[];
  users: AssignableUser[];
  choices: Record<string, string>;
  onChoose: (employeeName: string, userId: string) => void;
  onAcceptSuggestions: () => void;
  onClose: () => void;
}) {
  const userById = new Map(props.users.map((u) => [u.id, u]));
  const userLabel = (u: AssignableUser) => u.linkedEmployeeName || u.email;
  const managers = props.users
    .filter((u) => u.role === "manager" || u.role === "admin")
    .sort((a, b) => userLabel(a).localeCompare(userLabel(b)));
  const resolved = props.issues.filter((i) => props.choices[i.employeeName]).length;
  const anySuggestionsLeft = props.issues.some((i) => !props.choices[i.employeeName] && i.suggestedIds.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="manager-issues-title">
      <div className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="border-b border-border px-5 py-4">
          <div id="manager-issues-title" className="text-[15px] font-semibold text-foreground">Resolve manager mismatches</div>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            These team members&apos; Manager in the CSV doesn&apos;t line up with the app. Pick who should own each scorecard. That manager (and anyone above them) can then see and edit it.
          </p>
        </div>
        <div className="flex-1 overflow-y-auto">
          <Table className="text-[12.5px]">
            <TableHeader className="sticky top-0 bg-muted/60 [&_th]:h-9 [&_th]:px-4 [&_th]:text-[10px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground">
              <TableRow className="hover:bg-transparent">
                <TableHead>Team member</TableHead>
                <TableHead className="hidden sm:table-cell">CSV manager</TableHead>
                <TableHead className="hidden sm:table-cell">App supervisor</TableHead>
                <TableHead className="hidden lg:table-cell">Issue</TableHead>
                <TableHead className="w-[45%] sm:w-[15rem]">Assign to</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:px-4 [&_td]:py-2.5">
              {props.issues.map((issue) => {
                const sup = issue.appSupervisorId ? userById.get(issue.appSupervisorId) : undefined;
                const suggested = issue.suggestedIds.map((id) => userById.get(id)).filter((u): u is AssignableUser => !!u);
                const others = managers.filter((u) => !issue.suggestedIds.includes(u.id));
                const choice = props.choices[issue.employeeName];
                return (
                  <TableRow key={issue.employeeName} className={choice ? "" : "bg-destructive/5"}>
                    <TableCell className="whitespace-normal">
                      <div className="font-medium text-foreground">{issue.employeeName}</div>
                      <div className="text-[11.5px] text-muted-foreground">{[issue.department, issue.location].filter(Boolean).join(" · ")}</div>
                      {/* Narrow screens: the hidden columns' details fold in under the name. */}
                      <div className="mt-1 text-[11.5px] text-muted-foreground sm:hidden">
                        CSV: {issue.csvManager || "—"}{sup ? ` · App: ${userLabel(sup)}` : ""}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-destructive lg:hidden">{describeIssue(issue)}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{issue.csvManager || <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="hidden sm:table-cell">{sup ? userLabel(sup) : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="hidden whitespace-normal text-[11.5px] text-muted-foreground lg:table-cell">{describeIssue(issue)}</TableCell>
                    <TableCell>
                      <Select value={choice || ""} onValueChange={(v) => props.onChoose(issue.employeeName, v)}>
                        <SelectTrigger className="h-8 w-full min-w-0 text-[12px] [&>span]:truncate" aria-label={`Manager for ${issue.employeeName}`}>
                          <SelectValue placeholder="Choose manager…" />
                        </SelectTrigger>
                        <SelectContent>
                          {suggested.map((u, idx) => (
                            <SelectItem key={u.id} value={u.id} className="text-[12.5px]">
                              {userLabel(u)}
                              <span className="ml-1.5 text-[11px] text-muted-foreground">
                                {u.id === issue.appSupervisorId ? "app supervisor" : issue.csvMatchIds.includes(u.id) ? "CSV manager" : idx === 0 ? "suggested · dept/location" : "dept/location"}
                              </span>
                            </SelectItem>
                          ))}
                          {suggested.length > 0 && others.length > 0 && <SelectSeparator />}
                          {others.map((u) => (
                            <SelectItem key={u.id} value={u.id} className="text-[12.5px]">{userLabel(u)}</SelectItem>
                          ))}
                          <SelectSeparator />
                          <SelectItem value={LEAVE_UNASSIGNED} className="text-[12.5px] text-muted-foreground">Leave as in CSV (no app manager)</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
          <span className="text-[12.5px] text-muted-foreground">{resolved} of {props.issues.length} resolved</span>
          <div className="flex gap-2">
            {anySuggestionsLeft && (
              <Button variant="outline" size="sm" className="text-[12px]" onClick={props.onAcceptSuggestions}>Use first suggestion for the rest</Button>
            )}
            <Button size="sm" onClick={props.onClose}>{resolved === props.issues.length ? "Done" : "Finish later"}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DeleteScorecardGoalModal(props: { goalName: string; onSingle: () => void; onAll: () => void; onCancel: () => void }) {
  return (
    <div id="sc-delete-modal">
      <div>
        <div className="modal-title">Remove goal from scorecard</div>
        <div id="sc-delete-msg">Remove {props.goalName} from this scorecard or all team scorecards this month?</div>
        <div className="modal-actions">
          <button onClick={props.onSingle}>Remove from this employee only</button>
          <button onClick={props.onAll}>Remove from all team scorecards this month</button>
          <button onClick={props.onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
