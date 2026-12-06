import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildReminderEmail, sendEmail, todayIso, type ReminderApp } from "@/utils/reminderEmail";

export const runtime = "nodejs";
export const maxDuration = 60;

// Daily reminder emails. Vercel runs this once a day at 8 AM Eastern (see vercel.json).
// If CRON_SECRET is set, Vercel sends it and we require it. Without it, only Vercel's scheduler may call this.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const allowed = secret
    ? request.headers.get("authorization") === `Bearer ${secret}`
    : (request.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  if (!allowed) return NextResponse.json({ error: "Not allowed" }, { status: 401 });

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is missing" }, { status: 500 });

  // Server-only admin client: it can read every user's follow-ups, so it is never sent to the browser
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const today = todayIso();
  const { data, error } = await admin
    .from("applications")
    .select("id, user_id, company, role, follow_up_date, status")
    .not("follow_up_date", "is", null)
    .lte("follow_up_date", today) // overdue or due today
    .not("status", "in", "(offer,rejected)");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const byUser = new Map<string, ReminderApp[]>();
  for (const row of data ?? []) {
    const list = byUser.get(row.user_id) ?? [];
    list.push(row as ReminderApp);
    byUser.set(row.user_id, list);
  }

  let sent = 0;
  const failed: string[] = [];
  for (const [userId, apps] of byUser) {
    const { data: u } = await admin.auth.admin.getUserById(userId);
    const email = u?.user?.email;
    if (!email) continue;
    const result = await sendEmail(email, buildReminderEmail(apps, today));
    if (result.ok) sent++;
    else failed.push(result.error);
    await new Promise((r) => setTimeout(r, 600)); // stay under the email service's rate limit
  }

  return NextResponse.json({ date: today, users: byUser.size, sent, failed: failed.length, errors: failed.slice(0, 3) });
}
