import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { renameSummaryFromResult, validateRenameNames } from "../../../../lib/employeeRename";

export const runtime = "nodejs";

// POST /api/admin/rename-employee { oldName, newName, dryRun }
// Renames a team member everywhere their name is stored (scorecards, Rippling rows, goals,
// settings, overrides, actuals, linked app users) in one database transaction — see
// supabase/migrations/20261207120000_rename_employee.sql. dryRun (the default) only reports
// what would change. Admins only.
export async function POST(request: NextRequest) {
  let client: SupabaseClient;
  try {
    client = serviceClient();
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Server not configured.", 500);
  }

  const token = bearerToken(request);
  if (!token) return jsonError("Sign in to rename team members.", 401);
  const userResult = await client.auth.getUser(token);
  const user = userResult.data.user;
  if (userResult.error || !user) return jsonError("Invalid session.", 401);
  const profileResult = await client.from("manager_profiles").select("role").eq("id", user.id).maybeSingle();
  if (profileResult.error) return jsonError(profileResult.error.message, 500);
  if (profileResult.data?.role !== "admin") return jsonError("Admin access required.", 403);

  let body: Record<string, unknown> | null = null;
  try { body = await request.json(); } catch { body = null; }
  const names = validateRenameNames(body?.oldName, body?.newName);
  if (!names.ok) return jsonError(names.error, 400);
  const dryRun = body?.dryRun !== false;

  const { data, error } = await client.rpc("scorecards_rename_employee", {
    old_name: names.oldName,
    new_name: names.newName,
    dry_run: dryRun
  });
  if (error) return jsonError(error.message, 500);

  const summary = renameSummaryFromResult(data);
  const applied = !!(data && typeof data === "object" && (data as Record<string, unknown>).applied);
  return NextResponse.json({ oldName: names.oldName, newName: names.newName, applied, summary }, { status: summary.blocking.length > 0 && !dryRun ? 409 : 200 });
}

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

function bearerToken(request: NextRequest) {
  const authorization = request.headers.get("authorization") || "";
  const [scheme, token] = authorization.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : "";
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}
