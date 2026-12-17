import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

import {
  monthsInRange,
  nameAliasesFromProfiles,
  reviewScorecardFromRow,
  scorecardLabelsForMonths,
  type ReviewScorecard,
} from "@/lib/reviewScorecards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/review-scorecards?from=2026-06&to=2026-11
 *
 * Read-only feed for Manager Tools' Bi-annual Performance Reviews: every
 * scorecard covering those months, with only name, period, department,
 * achievement % and review status (see lib/reviewScorecards.ts). Manager Tools decides who may
 * see whose; this app only answers its server.
 *
 * Auth: `Authorization: Bearer $MANAGER_TOOLS_REVIEW_SECRET`, a shared secret
 * set to the same value in both Vercel projects. Unset ⇒ the feed is off.
 */
function authorized(request: NextRequest): boolean {
  const secret = process.env.MANAGER_TOOLS_REVIEW_SECRET ?? "";
  const [scheme, token] = (request.headers.get("authorization") ?? "").split(" ");
  if (!secret || scheme?.toLowerCase() !== "bearer" || !token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const months = monthsInRange(
    request.nextUrl.searchParams.get("from") ?? "",
    request.nextUrl.searchParams.get("to") ?? "",
  );
  if (months.length === 0) {
    return NextResponse.json({ error: "Pass from and to as yyyy-mm, from ≤ to, at most 24 months." }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Server not configured." }, { status: 500 });
  const sb = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const scorecards: ReviewScorecard[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await sb
      .from("scorecards")
      .select("id,employee_name,scorecard_month,period_type,department,weighted_achievement,review_status")
      .in("scorecard_month", scorecardLabelsForMonths(months))
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const row of data ?? []) {
      const scorecard = reviewScorecardFromRow(row);
      // Keep only scorecards that actually cover a requested month.
      if (scorecard && scorecard.months.some((m) => months.includes(m))) scorecards.push(scorecard);
    }
    if (!data || data.length < pageSize) break;
  }

  // "*" so this keeps working before linked_name_aliases exists (as elsewhere).
  const profiles = await sb.from("manager_profiles").select("*");
  const aliases = profiles.error ? {} : nameAliasesFromProfiles(profiles.data ?? []);

  return NextResponse.json({ months, scorecards, aliases });
}
