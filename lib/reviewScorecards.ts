import { scorecardPayrollMonths } from "./score";

/**
 * The read-only scorecard feed for Manager Tools' Bi-annual Performance Reviews
 * (app/api/review-scorecards). A review's goal score is based on the employee's
 * scorecard achievement across the review period, so Manager Tools asks for
 * every scorecard covering a month range and averages them itself.
 *
 * Only what that needs leaves this app: name, period, department, achievement %
 * and review status. Never pay, hours, earnings, bonus or goal detail.
 */

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTH_VALUE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Every month from `from` to `to` inclusive, as yyyy-mm. Empty if either is malformed or reversed. */
export function monthsInRange(from: string, to: string, max = 24): string[] {
  const a = MONTH_VALUE.exec(from);
  const b = MONTH_VALUE.exec(to);
  if (!a || !b) return [];
  let year = Number(a[1]);
  let month = Number(a[2]);
  const endKey = Number(b[1]) * 12 + Number(b[2]);
  const months: string[] = [];
  while (year * 12 + month <= endKey && months.length < max) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * The `scorecard_month` values that can cover those months: "June 2026" for a
 * monthly scorecard, "Q2 2026" for a quarterly one overlapping the range.
 */
export function scorecardLabelsForMonths(months: string[]): string[] {
  const labels = new Set<string>();
  for (const value of months) {
    const [year, month] = value.split("-").map(Number);
    labels.add(`${MONTH_NAMES[month - 1]} ${year}`);
    labels.add(`Q${Math.ceil(month / 3)} ${year}`);
  }
  return [...labels];
}

export type ReviewScorecardStatus = "approved" | "submitted" | "pending_review" | "returned";

export interface ReviewScorecard {
  employeeName: string;
  /** As stored: "June 2026" or "Q2 2026". */
  scorecardMonth: string;
  /** The yyyy-mm months it covers (one, or three for a quarter). */
  months: string[];
  periodType: "monthly" | "quarterly";
  /** The department the scorecard was filed under, as saved with it. Null if blank. */
  department: string | null;
  /** Weighted achievement %, e.g. 104.5. Null when it couldn't be read. */
  weightedAchievement: number | null;
  /**
   * approved — signed off by the reviewer. submitted — final with no reviewer
   * (older scorecards). pending_review / returned — not final yet.
   */
  status: ReviewScorecardStatus;
}

export function reviewScorecardFromRow(row: Record<string, unknown>): ReviewScorecard | null {
  const employeeName = String(row.employee_name ?? "").trim();
  const scorecardMonth = String(row.scorecard_month ?? "").trim();
  if (!employeeName || !scorecardMonth) return null;
  const achievement = Number(row.weighted_achievement);
  const department = String(row.department ?? "").trim();
  const reviewStatus = String(row.review_status ?? "");
  const status: ReviewScorecardStatus =
    reviewStatus === "approved" || reviewStatus === "pending_review" || reviewStatus === "returned"
      ? reviewStatus
      : "submitted";
  return {
    employeeName,
    scorecardMonth,
    months: scorecardPayrollMonths(scorecardMonth),
    periodType: row.period_type === "quarterly" ? "quarterly" : "monthly",
    department: department || null,
    weightedAchievement: row.weighted_achievement == null || !Number.isFinite(achievement) ? null : achievement,
    status,
  };
}

/**
 * Former name → current name, from app users' linked employee names and their
 * alternate names (the same explicit aliases Historical Data uses).
 */
export function nameAliasesFromProfiles(rows: Record<string, unknown>[]): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const row of rows) {
    const current = String(row.linked_employee_name ?? "").trim();
    if (!current) continue;
    const list = Array.isArray(row.linked_name_aliases) ? row.linked_name_aliases : [];
    for (const alias of list) {
      const name = String(alias ?? "").trim();
      if (name && name !== current) aliases[name] = current;
    }
  }
  return aliases;
}
