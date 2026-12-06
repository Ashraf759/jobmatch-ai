// Follow-up reminders outside the app (Sprint 5).
// A follow-up becomes a 15-minute calendar event at 9:00 AM on its date, with an alert.
// Google Calendar gets a pre-filled link; Outlook and Apple Calendar get a standard .ics file.
import { downloadBlob } from "@/utils/autoCopy";

export type FollowUp = {
  id: string;
  company: string;
  role: string;
  follow_up_date: string; // YYYY-MM-DD
  notes?: string | null;
};

function stamp(date: string, hh: number, mm: number) {
  return `${date.replace(/-/g, "")}T${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`;
}

function title(f: FollowUp) {
  return `Follow up: ${f.role} at ${f.company}`;
}

function details(f: FollowUp, appUrl: string) {
  const lines = [`Check in on your ${f.role} application at ${f.company}.`];
  if (f.notes?.trim()) lines.push("", `Notes: ${f.notes.trim()}`);
  lines.push("", `Open in JobMatch: ${appUrl}/tracker?app=${f.id}`);
  return lines.join("\n");
}

export function googleCalendarUrl(f: FollowUp, appUrl: string) {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title(f),
    dates: `${stamp(f.follow_up_date, 9, 0)}/${stamp(f.follow_up_date, 9, 15)}`,
    details: details(f, appUrl),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function esc(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

export function toIcs(items: FollowUp[], appUrl: string) {
  const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const events = items.map((f) =>
    [
      "BEGIN:VEVENT",
      `UID:followup-${f.id}@jobmatch`,
      `DTSTAMP:${now}`,
      `DTSTART:${stamp(f.follow_up_date, 9, 0)}`,
      `DTEND:${stamp(f.follow_up_date, 9, 15)}`,
      `SUMMARY:${esc(title(f))}`,
      `DESCRIPTION:${esc(details(f, appUrl))}`,
      `URL:${appUrl}/tracker?app=${f.id}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${esc(title(f))}`,
      "TRIGGER:-PT0M",
      "END:VALARM",
      "END:VEVENT",
    ].join("\r\n")
  );
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//JobMatch AI//Follow-ups//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"].join("\r\n");
}

export function downloadIcs(items: FollowUp[], appUrl: string, fileName = "JobMatch_Follow-ups.ics") {
  const blob = new Blob([toIcs(items, appUrl)], { type: "text/calendar;charset=utf-8" });
  downloadBlob(blob, fileName);
}
