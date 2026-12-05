// Email follow-up reminders (Sprint 5).
// Builds the reminder email and sends it through Resend's REST API (no extra package needed).
// Needs RESEND_API_KEY. REMINDER_FROM is optional; Resend's test sender works without a domain.

export type ReminderApp = {
  id: string;
  company: string;
  role: string;
  follow_up_date: string; // YYYY-MM-DD
};

export const APP_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://jobmatch-ai-project.vercel.app").replace(/\/$/, "");

// Today's date for our users (US Eastern time)
export function todayIso(timeZone = process.env.REMINDER_TIMEZONE || "America/New_York") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

function esc(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function when(date: string, today: string) {
  const d = daysBetween(today, date);
  if (d < 0) return `Overdue by ${-d} day${d === -1 ? "" : "s"}`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due in ${d} days`;
}

export function buildReminderEmail(apps: ReminderApp[], today: string) {
  const sorted = [...apps].sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date));
  const overdue = sorted.filter((a) => a.follow_up_date < today).length;
  const subject =
    overdue > 0
      ? `JobMatch: ${overdue} follow-up${overdue === 1 ? " is" : "s are"} overdue`
      : `JobMatch: ${sorted.length} follow-up${sorted.length === 1 ? "" : "s"} coming up`;

  const rows = sorted
    .map((a) => {
      const late = a.follow_up_date < today;
      return `<tr><td style="padding:14px 16px;border-bottom:1px solid #ECE7DC">
<div style="font:600 15px Arial,sans-serif;color:#14161B">${esc(a.role)} at ${esc(a.company)}</div>
<div style="font:13px Arial,sans-serif;color:${late ? "#B4472E" : "#5A5E69"};margin-top:4px">${when(a.follow_up_date, today)}</div>
<a href="${APP_URL}/tracker?app=${encodeURIComponent(a.id)}" style="display:inline-block;margin-top:8px;font:600 13px Arial,sans-serif;color:#2A45D6;text-decoration:none">Open application &rarr;</a>
</td></tr>`;
    })
    .join("");

  const html = `<div style="background:#F5F2EB;padding:28px 12px"><table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#FFFDF8;border-radius:14px;border:1px solid #ECE7DC;border-collapse:separate">
<tr><td style="padding:22px 16px 8px"><div style="font:700 20px Arial,sans-serif;color:#14161B">Time to follow up</div>
<div style="font:14px Arial,sans-serif;color:#5A5E69;margin-top:6px">A short, friendly check-in with the recruiter can move your application forward.</div></td></tr>
${rows}
<tr><td style="padding:16px;font:12px Arial,sans-serif;color:#8A86A8">Sent by JobMatch AI because you set follow-up dates on these applications. Mark them done in the app to stop the reminders.</td></tr>
</table></div>`;

  const text = [
    "Time to follow up",
    "",
    ...sorted.map((a) => `- ${a.role} at ${a.company}: ${when(a.follow_up_date, today)}\n  ${APP_URL}/tracker?app=${a.id}`),
    "",
    "Mark them done in JobMatch to stop the reminders.",
  ].join("\n");

  return { subject, html, text };
}

export async function sendEmail(to: string, email: { subject: string; html: string; text: string }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false as const, error: "Email is not set up yet (RESEND_API_KEY is missing)." };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.REMINDER_FROM || "JobMatch AI <onboarding@resend.dev>",
      to: [to],
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
  });
  if (res.ok) return { ok: true as const };
  let message = `Email service answered ${res.status}`;
  try {
    const body = await res.json();
    if (body?.message) message = String(body.message);
  } catch {}
  return { ok: false as const, error: message };
}
