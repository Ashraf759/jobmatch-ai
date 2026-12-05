import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { buildReminderEmail, sendEmail, todayIso, type ReminderApp } from "@/utils/reminderEmail";

export const runtime = "nodejs";

// "Email me my follow-ups": sends the logged-in user their overdue and next-7-day follow-ups now.
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  const today = todayIso();
  const week = new Date(Date.parse(today + "T00:00:00Z") + 7 * 86_400_000).toISOString().slice(0, 10);

  // Row Level Security makes sure this only returns the user's own applications
  const { data, error } = await supabase
    .from("applications")
    .select("id, company, role, follow_up_date, status")
    .not("follow_up_date", "is", null)
    .lte("follow_up_date", week)
    .not("status", "in", "(offer,rejected)");
  if (error) return NextResponse.json({ error: "Could not load your applications." }, { status: 500 });

  const apps = (data ?? []) as (ReminderApp & { status: string })[];
  if (apps.length === 0) return NextResponse.json({ sent: 0, message: "No follow-ups due in the next 7 days." });

  const result = await sendEmail(user.email, buildReminderEmail(apps, today));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 502 });
  return NextResponse.json({ sent: apps.length, to: user.email });
}
