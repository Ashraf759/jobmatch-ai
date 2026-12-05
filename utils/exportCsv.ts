// Export applications as a spreadsheet (SCRUM Sprint 5).
// CSV with a UTF-8 BOM opens cleanly in Excel, Numbers and Google Sheets.
import { downloadBlob } from "@/utils/autoCopy";

export type ExportRow = {
  company: string;
  role: string;
  status: string;
  date_applied: string | null;
  follow_up_date: string | null;
  match_score: number | null;
  resume: string | null;
  notes: string | null;
  job_link: string | null;
};

const HEADERS = ["Company", "Role", "Status", "Date added", "Follow-up date", "Match score", "Resume used", "Notes", "Job link"];

function cell(value: string | number | null | undefined) {
  if (value === null || value === undefined) return "";
  let text = String(value).replace(/\r?\n/g, " ").trim();
  // Stop spreadsheet apps from running a cell as a formula
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: ExportRow[]) {
  const lines = rows.map((r) =>
    [
      r.company,
      r.role,
      r.status.charAt(0).toUpperCase() + r.status.slice(1),
      r.date_applied ? r.date_applied.slice(0, 10) : "",
      r.follow_up_date ?? "",
      r.match_score ?? "",
      r.resume,
      r.notes,
      r.job_link,
    ]
      .map(cell)
      .join(",")
  );
  return [HEADERS.join(","), ...lines].join("\r\n");
}

export function downloadCsv(rows: ExportRow[]) {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const blob = new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" });
  downloadBlob(blob, `JobMatch_Applications_${stamp}.csv`);
}
