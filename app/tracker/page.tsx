"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import Nav from "@/components/Nav";
import { runPipeline, STEP_LABEL, type Step } from "@/utils/pipeline";
import { refreshNotices, toast } from "@/utils/notifications";
import { downloadCsv } from "@/utils/exportCsv";
import { downloadIcs, googleCalendarUrl } from "@/utils/calendar";

type Application = {
  id: string;
  company: string;
  role: string;
  status: string;
  date_applied: string;
  match_id: string | null;
  follow_up_date: string | null;
  notes: string | null;
  job_posting_id: string | null;
};

const inputClass =
  "h-[46px] rounded-xl border-[1.5px] border-line bg-white px-3.5 text-[15px] transition placeholder:text-faint focus:border-signal focus:shadow-[0_0_0_4px_rgba(42,69,214,0.15)] focus:outline-none";

// Follow-up reminders (SCRUM-36)
function isoDay(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Colored left edge for rows that need action today or are overdue
function urgency(app: { follow_up_date: string | null; status: string }) {
  if (!app.follow_up_date || app.status === "offer" || app.status === "rejected") return "";
  const today = isoDay();
  if (app.follow_up_date < today) return "border-l-[6px] border-l-rust";
  if (app.follow_up_date === today) return "border-l-[6px] border-l-amber";
  return "";
}

function followUpChip(date: string | null, status: string) {
  if (!date || status === "offer" || status === "rejected") return null;
  const today = isoDay();
  if (date < today) {
    const days = Math.round((new Date(`${today}T00:00:00`).getTime() - new Date(`${date}T00:00:00`).getTime()) / 864e5);
    return { text: `Overdue ${days} day${days === 1 ? "" : "s"}`, cls: "bg-rust-soft text-rust-ink" };
  }
  if (date === today) return { text: "Follow up today", cls: "bg-amber-soft text-amber-ink" };
  const label = new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return { text: `Follow up ${label}`, cls: "bg-signal-soft text-signal-deep" };
}

// An AI Match result that an application can be linked to
type MatchLite = {
  id: string;
  job_title: string;
  company: string | null;
  score: number;
  resume_name: string;
  created_at: string;
};

const RING = 326.7;

function scoreStyle(score: number) {
  if (score >= 85) return { label: "Strong match", bar: "bg-green", text: "text-green-ink", ring: "#7FD1B0" };
  if (score >= 70) return { label: "Good match", bar: "bg-signal", text: "text-signal-deep", ring: "#7C93FF" };
  if (score >= 50) return { label: "Partial match", bar: "bg-amber", text: "text-amber-ink", ring: "#F0A93B" };
  return { label: "Weak match", bar: "bg-rust", text: "text-rust-ink", ring: "#E07A66" };
}

// "Northwind Labs, Inc." -> "northwindlabsinc"
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);

// Find the AI Match result that looks like the same company + role
function suggestMatch(app: Application, matches: MatchLite[]) {
  const company = norm(app.company);
  if (!company) return null;
  const roleWords = new Set(words(app.role));
  const candidates = matches.filter((m) => {
    const mc = norm(m.company);
    if (!mc || !(mc.includes(company) || company.includes(mc))) return false;
    return words(m.job_title).some((w) => roleWords.has(w)) || norm(m.job_title) === norm(app.role);
  });
  return candidates.sort((a, b) => b.score - a.score)[0] ?? null;
}

type StatusInfo = { value: string; label: string; dot: string; chip: string; hex: string };

const STATUSES: StatusInfo[] = [
  {
    value: "saved",
    label: "Saved",
    dot: "bg-slate",
    chip: "bg-slate-soft text-slate-ink",
    hex: "#6B6F7A",
  },
  {
    value: "applied",
    label: "Applied",
    dot: "bg-signal",
    chip: "bg-signal-soft text-signal-deep",
    hex: "#2A45D6",
  },
  {
    value: "interview",
    label: "Interview",
    dot: "bg-amber",
    chip: "bg-amber-soft text-amber-ink",
    hex: "#F0A93B",
  },
  {
    value: "offer",
    label: "Offer",
    dot: "bg-green",
    chip: "bg-green-soft text-green-ink",
    hex: "#1E7A5C",
  },
  {
    value: "rejected",
    label: "Rejected",
    dot: "bg-rust",
    chip: "bg-rust-soft text-rust-ink",
    hex: "#A8412F",
  },
];

function statusInfo(value: string): StatusInfo {
  return (
    STATUSES.find((s) => s.value === value) ?? {
      value,
      label: value,
      dot: "bg-slate",
      chip: "bg-slate-soft text-slate-ink",
      hex: "#6B6F7A",
    }
  );
}

function nextStatus(value: string) {
  const i = STATUSES.findIndex((s) => s.value === value);
  return STATUSES[(i + 1) % STATUSES.length].value;
}

const LOGOS = [
  "bg-signal-soft text-signal-deep",
  "bg-amber-soft text-amber-ink",
  "bg-green-soft text-green-ink",
  "bg-ink text-paper",
  "bg-rust-soft text-rust-ink",
  "bg-paper-2 text-ink",
];

function logoClass(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return LOGOS[h % LOGOS.length];
}

function initials(company: string) {
  return (
    company
      .split(/\s|&/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?"
  );
}

function formatDate(d: string) {
  if (!d) return "—";
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  if (!y || !m || !day) return d;
  return new Date(y, m - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  );
}

const ROW_GRID = "md:grid-cols-[2.2fr_1.3fr_1.1fr_1.2fr_44px]";

export default function TrackerPage() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("saved");
  const [jobUrl, setJobUrl] = useState("");
  const [jobText, setJobText] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchNote, setFetchNote] = useState<string | null>(null);
  const [fetchOk, setFetchOk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [analyzeStep, setAnalyzeStep] = useState<Step | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [detailsText, setDetailsText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [email, setEmail] = useState<string | undefined>();
  // Display-only state for the new design
  const [filter, setFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [matches, setMatches] = useState<MatchLite[]>([]);
  const [linkChoice, setLinkChoice] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [exporting, setExporting] = useState(false);
  const router = useRouter();
  const supabase = createClient();

  async function loadApplications() {
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .order("date_applied", { ascending: false });

    if (!error && data) setApplications(data);
    setLoading(false);
  }

  async function loadMatches() {
    const { data } = await supabase
      .from("match_results")
      .select("id, job_title, company, score, resume_name, created_at")
      .order("created_at", { ascending: false });
    setMatches((data ?? []) as MatchLite[]);
  }

  // Link (or unlink, with null) an application to an AI Match result
  async function handleLink(id: string, matchId: string | null) {
    setLinkError(null);
    const { error } = await supabase.from("applications").update({ match_id: matchId }).eq("id", id);
    if (error) {
      setLinkError(error.message);
      return;
    }
    setLinkChoice("");
    loadApplications();
  }

  useEffect(() => {
    async function checkUserAndLoad() {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        router.push("/login");
        return;
      }
      setEmail(data.user.email);
      loadApplications();
      loadMatches();
      // Opened from a reminder link: select that application
      const fromLink = new URLSearchParams(window.location.search).get("app");
      if (fromLink) setSelectedId(fromLink);
    }
    checkUserAndLoad();
    // Reload when a notification is marked Done or snoozed
    const onRefresh = () => loadApplications();
    window.addEventListener("jm:refresh", onRefresh);
    return () => window.removeEventListener("jm:refresh", onRefresh);
  }, []);

  // Keep the notes box in sync with the selected application
  useEffect(() => {
    const app = applications.find((a) => a.id === selectedId) ?? applications[0];
    setNotesDraft(app?.notes ?? "");
  }, [selectedId, applications]);

  async function setFollowUp(id: string, date: string | null) {
    await supabase.from("applications").update({ follow_up_date: date }).eq("id", id);
    await loadApplications();
    refreshNotices();
    if (date) toast(`Reminder set for ${new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`);
  }

  // Read the job from a link with our existing job reader
  async function fetchJob() {
    if (!jobUrl.trim()) return;
    setFetching(true);
    setFetchNote(null);
    try {
      const res = await fetch("/api/parse-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: jobUrl.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "We couldn't read that link. Paste the job description instead.");
      if (json.title) setRole(String(json.title).slice(0, 200));
      if (json.company) setCompany(String(json.company).slice(0, 200));
      if (json.description) setJobText(String(json.description));
      if (json.source_url) setJobUrl(String(json.source_url));
      setFetchOk(!json.warning);
      setFetchNote(
        json.warning ??
          `Filled in: ${json.title || "role"}${json.company ? ` at ${json.company}` : ""} (${String(json.description ?? "").split(/\s+/).length} words). Check it, then save.`,
      );
    } catch (e) {
      setFetchOk(false);
      setFetchNote(e instanceof Error ? e.message : "We couldn't read that link.");
    }
    setFetching(false);
  }

  // Save a job posting and return its id (or null if there is nothing to save)
  async function saveJobPosting(userId: string, title: string, comp: string, description: string, url: string) {
    if (!description.trim() && !url.trim()) return { id: null as string | null, error: null as string | null };
    const { data, error } = await supabase
      .from("job_postings")
      .insert({
        user_id: userId,
        title: title || "Untitled role",
        company: comp || null,
        description: (description || `Job posting: ${url}`).slice(0, 50_000),
        source_url: url || null,
      })
      .select("id")
      .single();
    return { id: (data?.id as string) ?? null, error: error?.message ?? null };
  }

  async function saveNotes(id: string) {
    await supabase.from("applications").update({ notes: notesDraft.slice(0, 2000) }).eq("id", id);
    loadApplications();
  }

  // Clear the link picker when you select a different application
  useEffect(() => {
    setLinkChoice("");
    setLinkError(null);
  }, [selectedId]);

  // Open the same form, filled in with this application's details
  async function startEdit(app: Application) {
    setEditingId(app.id);
    setCompany(app.company);
    setRole(app.role);
    setStatus(app.status);
    setJobUrl("");
    setJobText("");
    setFetchNote(null);
    setAddError(null);
    if (app.job_posting_id) {
      const { data } = await supabase.from("job_postings").select("description, source_url").eq("id", app.job_posting_id).maybeSingle();
      setJobUrl(data?.source_url ?? "");
      setJobText(data?.description ?? "");
    }
    setShowAdd(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    setEditingId(null);
    setCompany("");
    setRole("");
    setStatus("saved");
    setJobUrl("");
    setJobText("");
    setFetchNote(null);
    setAddError(null);
    setShowAdd(false);
  }

  // Save changes to an existing application (and its job details)
  async function saveEdit() {
    const app = applications.find((a) => a.id === editingId);
    if (!app) return;
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    let jobId = app.job_posting_id;
    if (jobId) {
      if (jobText.trim() || jobUrl.trim()) {
        await supabase
          .from("job_postings")
          .update({
            title: role || "Untitled role",
            company: company || null,
            description: (jobText || `Job posting: ${jobUrl}`).slice(0, 50_000),
            source_url: jobUrl.trim() || null,
          })
          .eq("id", jobId);
      }
    } else {
      const job = await saveJobPosting(data.user.id, role, company, jobText, jobUrl.trim());
      jobId = job.id;
    }
    const { error } = await supabase
      .from("applications")
      .update({ company, role, status, job_posting_id: jobId })
      .eq("id", app.id);
    setSaving(false);
    if (error) {
      setAddError(error.message);
      return;
    }
    closeForm();
    await loadApplications();
    refreshNotices();
    toast("Changes saved");
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (editingId) {
      setAddError(null);
      setSaving(true);
      await saveEdit();
      return;
    }
    setAddError(null);
    setSaving(true);
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;

    // 1. Save the job posting (if a link or description was given)
    const job = await saveJobPosting(data.user.id, role, company, jobText, jobUrl.trim());

    // 2. Save the application, linked to that job
    const { data: inserted, error } = await supabase
      .from("applications")
      .insert({
        company,
        role,
        status,
        user_id: data.user.id,
        job_posting_id: job.id,
        follow_up_date: status === "applied" ? isoDay(7) : null,
      })
      .select("id")
      .single();

    setSaving(false);
    if (error) {
      setAddError(error.message);
      return;
    }

    setCompany("");
    setRole("");
    setStatus("saved");
    setJobUrl("");
    setJobText("");
    setFetchNote(null);
    setShowAdd(false);
    if (inserted?.id) setSelectedId(inserted.id);
    await loadApplications();
    refreshNotices();
    toast(job.error ? `Application saved. Job details weren't saved: ${job.error}` : `Saved ${role} at ${company}`);
  }

  // Add a link or description to an application that doesn't have one yet
  async function addJobDetails(app: Application) {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    const text = detailsText.trim();
    const isUrl = /^https?:\/\//i.test(text);
    const job = await saveJobPosting(data.user.id, app.role, app.company, isUrl ? "" : text, isUrl ? text : "");
    if (job.error || !job.id) {
      setAnalyzeError(job.error ?? "Add a job description or link first.");
      return;
    }
    await supabase.from("applications").update({ job_posting_id: job.id }).eq("id", app.id);
    setDetailsText("");
    loadApplications();
    toast("Job details saved");
  }

  // One click: analyze this job with the default résumé, then link the result
  async function analyzeApp(app: Application) {
    if (!app.job_posting_id) return;
    setAnalyzeError(null);
    const { data: r } = await supabase
      .from("resumes")
      .select("id")
      .order("is_default", { ascending: false })
      .order("uploaded_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!r) {
      setAnalyzeError("Upload a résumé first, on the Résumés page.");
      return;
    }
    try {
      const { matchId } = await runPipeline(r.id, app.job_posting_id, setAnalyzeStep);
      await supabase.from("applications").update({ match_id: matchId }).eq("id", app.id);
      const { data: m } = await supabase.from("match_results").select("score").eq("id", matchId).maybeSingle();
      await Promise.all([loadApplications(), loadMatches()]);
      toast(`Analysis ready: ${m?.score ?? "?"}% match for ${app.role}`, `/match/${matchId}`);
    } catch (e) {
      setAnalyzeError(e instanceof Error ? e.message : "The analysis failed. Please try again.");
    }
    setAnalyzeStep(null);
  }

  async function handleStatusChange(id: string, status: string) {
    const app = applications.find((a) => a.id === id);
    // Moving to Applied with no reminder set: remind to follow up in a week
    const extra = status === "applied" && app && !app.follow_up_date ? { follow_up_date: isoDay(7) } : {};
    await supabase.from("applications").update({ status, ...extra }).eq("id", id);
    await loadApplications();
    refreshNotices();
  }

  // Export every application as a spreadsheet (Sprint 5)
  async function exportApplications() {
    if (applications.length === 0) return;
    setExporting(true);
    const postingIds = applications.map((a) => a.job_posting_id).filter((id): id is string => !!id);
    const links = new Map<string, string>();
    if (postingIds.length > 0) {
      const { data } = await supabase.from("job_postings").select("id, source_url").in("id", postingIds);
      for (const p of data ?? []) if (p.source_url) links.set(p.id, p.source_url);
    }
    const byId = new Map(matches.map((m) => [m.id, m]));
    downloadCsv(
      applications.map((a) => {
        const m = a.match_id ? byId.get(a.match_id) : undefined;
        return {
          company: a.company,
          role: a.role,
          status: a.status,
          date_applied: a.date_applied,
          follow_up_date: a.follow_up_date,
          match_score: m ? m.score : null,
          resume: m?.resume_name ?? null,
          notes: a.notes,
          job_link: a.job_posting_id ? links.get(a.job_posting_id) ?? null : null,
        };
      })
    );
    setExporting(false);
    toast(`Exported ${applications.length} application${applications.length === 1 ? "" : "s"}`);
  }

  async function handleDelete(id: string) {
    await supabase.from("applications").delete().eq("id", id);
    await loadApplications();
    refreshNotices();
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper">
        <div className="flex items-center gap-3 font-mono text-sm tracking-[0.08em] text-muted">
          <span className="h-2 w-2 animate-pulse-ring rounded-full bg-signal" />
          LOADING YOUR PIPELINE
        </div>
      </div>
    );
  }

  const counts = {
    total: applications.length,
    applied: applications.filter((a) => a.status === "applied").length,
    interview: applications.filter((a) => a.status === "interview").length,
    offer: applications.filter((a) => a.status === "offer").length,
    rejected: applications.filter((a) => a.status === "rejected").length,
  };

  const countFor = (value: string) =>
    value === "all" ? counts.total : applications.filter((a) => a.status === value).length;

  const visible = applications.filter((a) => filter === "all" || a.status === filter);
  const selected = applications.find((a) => a.id === selectedId) ?? applications[0];
  const matchById = new Map(matches.map((m) => [m.id, m]));
  const linkedMatch = (app: Application) => (app.match_id ? matchById.get(app.match_id) ?? null : null);
  const selMatch = selected ? linkedMatch(selected) : null;
  const selSuggestion = selected && !selMatch ? suggestMatch(selected, matches) : null;
  const selStyle = selMatch ? scoreStyle(selMatch.score) : null;
  const today = new Date()
    .toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })
    .toUpperCase()
    .replace(",", " ·");

  const filters = [{ value: "all", label: "All", dot: "bg-ink" }, ...STATUSES];

  return (
    <div className="flex min-h-screen flex-col bg-paper font-body text-ink lg:flex-row">
      <Nav email={email} active="tracker" />

      <main className="flex min-w-0 flex-1 flex-col gap-7 px-6 py-9 lg:px-10">
        {/* ---------- Header ---------- */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <div className="font-mono text-xs tracking-[0.1em] text-muted">{today}</div>
            <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.04em]">Applications</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={exportApplications}
            disabled={applications.length === 0 || exporting}
            title="Download all applications as a spreadsheet (opens in Excel or Google Sheets)"
            className="inline-flex cursor-pointer items-center gap-2 rounded-full border-[1.5px] border-ink px-[22px] py-3 text-[15px] font-semibold transition hover:bg-ink hover:text-paper disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            </svg>
            {exporting ? "Exporting…" : "Export"}
          </button>
          <button
            type="button"
            onClick={() => (showAdd ? closeForm() : setShowAdd(true))}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-signal px-[22px] py-3.5 text-[15px] font-semibold text-white transition hover:-translate-y-px hover:shadow-[0_10px_24px_-12px_rgba(42,69,214,0.8)]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              {showAdd ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M12 5v14M5 12h14" />}
            </svg>
            {showAdd ? "Close" : "Add application"}
          </button>
          </div>
        </div>

        {/* ---------- Add form: job link or description + application ---------- */}
        {showAdd && (
          <form onSubmit={handleAdd} className="flex animate-fade-in flex-col gap-4 rounded-[18px] border-[1.5px] border-signal bg-card p-5">
            {editingId && (
              <div className="font-mono text-[11px] tracking-[0.1em] text-signal">EDITING APPLICATION</div>
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="job-url" className="text-[13px] font-semibold">
                Job link <span className="font-normal text-muted">(optional, fills in the details for you)</span>
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="job-url"
                  type="url"
                  placeholder="https://careers.company.com/jobs/123"
                  value={jobUrl}
                  onChange={(e) => setJobUrl(e.target.value)}
                  autoFocus
                  className={`${inputClass} flex-1`}
                />
                <button
                  type="button"
                  onClick={fetchJob}
                  disabled={!jobUrl.trim() || fetching}
                  className="h-[46px] cursor-pointer rounded-xl border-[1.5px] border-ink px-5 text-[14px] font-semibold transition hover:bg-ink hover:text-paper disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {fetching ? "Reading…" : "Fetch details"}
                </button>
              </div>
              {fetchNote && (
                <p className={`rounded-lg px-3 py-2 text-[13px] ${fetchOk ? "bg-green-soft text-green-ink" : "bg-amber-soft text-amber-ink"}`}>
                  {fetchOk ? "✓ " : ""}
                  {fetchNote}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-[1fr_1fr_180px]">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="company" className="text-[13px] font-semibold">Company</label>
                <input id="company" placeholder="e.g. Northwind Labs" value={company} onChange={(e) => setCompany(e.target.value)} required className={inputClass} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="role" className="text-[13px] font-semibold">Role</label>
                <input id="role" placeholder="e.g. Frontend Engineer" value={role} onChange={(e) => setRole(e.target.value)} required className={inputClass} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="application-status" className="text-[13px] font-semibold">Status</label>
                <select id="application-status" value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}>
                  {STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="job-text" className="text-[13px] font-semibold">
                Job description <span className="font-normal text-muted">(needed to analyze it; filled in by Fetch, or paste it)</span>
              </label>
              <textarea
                id="job-text"
                value={jobText}
                onChange={(e) => setJobText(e.target.value)}
                rows={5}
                placeholder="Paste the job description here"
                className="resize-y rounded-xl border-[1.5px] border-line bg-white px-3.5 py-3 text-[14px] leading-[1.55] placeholder:text-faint focus:border-signal focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[12px] text-muted">Saving as Applied sets a follow-up reminder for one week from today.</span>
              <button
                type="submit"
                disabled={saving}
                className="h-[46px] cursor-pointer rounded-xl bg-ink px-[22px] text-[15px] font-semibold text-paper transition hover:-translate-y-px disabled:opacity-60"
              >
                {saving ? "Saving…" : editingId ? "Save changes" : "Save application"}
              </button>
            </div>
          </form>
        )}
        {showAdd && addError && (
          <p role="alert" className="text-sm text-rust-ink">{addError}</p>
        )}

        {/* ---------- Stat tiles ---------- */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="flex flex-col gap-2.5 rounded-[18px] border border-line bg-card p-5">
            <div className="text-[13px] text-muted">Total tracked</div>
            <div className="font-display text-[40px] font-bold leading-none tracking-[-0.04em]">{counts.total}</div>
          </div>
          <div className="flex flex-col gap-2.5 rounded-[18px] border border-line bg-card p-5">
            <div className="text-[13px] text-muted">Awaiting reply</div>
            <div className="font-display text-[40px] font-bold leading-none tracking-[-0.04em] text-signal">{counts.applied}</div>
          </div>
          <div className="flex flex-col gap-2.5 rounded-[18px] border border-line bg-card p-5">
            <div className="text-[13px] text-muted">Interviews</div>
            <div className="font-display text-[40px] font-bold leading-none tracking-[-0.04em] text-amber-deep">{counts.interview}</div>
          </div>
          <div className="flex flex-col gap-2.5 rounded-[18px] bg-ink p-5 text-paper">
            <div className="text-[13px] text-fog">Offers</div>
            <div className="font-display text-[40px] font-bold leading-none tracking-[-0.04em] text-mint">{counts.offer}</div>
          </div>
        </div>

        {/* ---------- Pipeline bar + filters ---------- */}
        <div className="flex flex-col gap-2.5">
          {counts.total > 0 && (
            <div className="flex h-2.5 gap-[3px] overflow-hidden rounded-full">
              {STATUSES.map((s) => (
                <div
                  key={s.value}
                  className="h-2.5 transition-[width] duration-700"
                  style={{ width: `${(countFor(s.value) / counts.total) * 100}%`, background: s.hex }}
                />
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {filters.map((f) => {
              const on = filter === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setFilter(f.value)}
                  aria-pressed={on}
                  className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border-[1.5px] px-4 text-sm font-medium transition ${
                    on ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink hover:border-ink"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${on && f.value === "all" ? "bg-paper" : f.dot}`} />
                  {f.label}
                  <span className="font-mono text-xs opacity-75">{countFor(f.value)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ---------- List + detail panel ---------- */}
        <div className="flex flex-col gap-5 xl:flex-row">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {visible.length > 0 && (
              <div className={`hidden gap-4 px-[18px] font-mono text-[11px] tracking-[0.08em] text-muted md:grid ${ROW_GRID}`}>
                <span>ROLE</span>
                <span>STATUS</span>
                <span>APPLIED</span>
                <span>MATCH</span>
                <span />
              </div>
            )}

            {visible.map((app, i) => {
              const s = statusInfo(app.status);
              const isSel = selected?.id === app.id;
              return (
                <div
                  key={app.id}
                  className={`grid animate-fade-in grid-cols-1 items-center gap-4 rounded-2xl border-[1.5px] px-[18px] py-3.5 transition hover:shadow-[0_10px_24px_-18px_rgba(20,22,27,0.45)] ${ROW_GRID} ${
                    isSel ? "border-signal bg-white" : "border-paper-2 bg-card"
                  } ${urgency(app)}`}
                  style={{ animationDelay: `${i * 0.04}s` }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(app.id)}
                    className="flex min-w-0 cursor-pointer items-center gap-3.5 text-left"
                  >
                    <span className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl font-display text-[15px] font-bold ${logoClass(app.id)}`}>
                      {initials(app.company)}
                    </span>
                    <span className="flex min-w-0 flex-col gap-[3px]">
                      <span className="truncate text-[15px] font-semibold">{app.role}</span>
                      <span className="truncate text-[13px] text-muted">{app.company}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleStatusChange(app.id, nextStatus(app.status))}
                    title="Click to advance status"
                    aria-label={`Status: ${s.label}. Click to move to ${statusInfo(nextStatus(app.status)).label}`}
                    className={`inline-flex min-h-8 cursor-pointer items-center gap-[7px] justify-self-start rounded-full px-3 text-[13px] font-semibold transition hover:brightness-95 ${s.chip}`}
                  >
                    <span className={`h-[7px] w-[7px] rounded-full ${s.dot}`} />
                    {s.label}
                  </button>

                  <span className="flex flex-col items-start gap-1 text-sm text-ink-2">
                    {formatDate(app.date_applied)}
                    {(() => {
                      const chip = followUpChip(app.follow_up_date, app.status);
                      return chip ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${chip.cls}`}>{chip.text}</span> : null;
                    })()}
                  </span>

                  {(() => {
                    const m = linkedMatch(app);
                    if (!m) {
                      return (
                        <button
                          type="button"
                          onClick={() => setSelectedId(app.id)}
                          title="Not linked to an AI Match result yet"
                          className="flex cursor-pointer items-center gap-2.5"
                        >
                          <span className="h-1.5 flex-1 rounded-full border border-dashed border-line" />
                          <span className="w-[34px] font-mono text-xs text-faint">—</span>
                        </button>
                      );
                    }
                    const ms = scoreStyle(m.score);
                    return (
                      <Link href={`/match/${m.id}`} title={`${ms.label} · open results`} className="flex items-center gap-2.5">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper-2">
                          <span className={`block h-1.5 rounded-full ${ms.bar}`} style={{ width: `${m.score}%` }} />
                        </span>
                        <span className={`w-[34px] font-mono text-xs font-semibold ${ms.text}`}>{m.score}%</span>
                      </Link>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => handleDelete(app.id)}
                    aria-label={`Delete ${app.role} at ${app.company}`}
                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-[10px] text-faint transition hover:bg-rust-soft hover:text-rust-ink"
                  >
                    <TrashIcon />
                  </button>
                </div>
              );
            })}

            {applications.length === 0 && (
              <div className="flex flex-col items-center gap-4 rounded-[18px] border-[1.5px] border-dashed border-line p-12 text-center">
                <p className="text-[15px] text-muted">Nothing tracked yet. Add your first application.</p>
                <button
                  type="button"
                  onClick={() => setShowAdd(true)}
                  className="cursor-pointer rounded-full bg-ink px-5 py-3 text-sm font-semibold text-paper"
                >
                  Add application
                </button>
              </div>
            )}

            {applications.length > 0 && visible.length === 0 && (
              <div className="rounded-[18px] border-[1.5px] border-dashed border-line p-12 text-center text-[15px] text-muted">
                Nothing here yet. Try another filter or add a role.
              </div>
            )}
          </div>

          {/* ---------- Detail panel ---------- */}
          {selected && (
            <aside
              key={selected.id}
              aria-label="Application details"
              className="flex animate-slide-in flex-col gap-5 self-start rounded-3xl bg-ink bg-dots p-7 text-paper xl:sticky xl:top-9 xl:w-[340px] xl:shrink-0"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-mono text-[11px] tracking-[0.1em] text-mist">{selected.company.toUpperCase()}</div>
                  <button
                    type="button"
                    onClick={() => startEdit(selected)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-ink-border px-3 py-1 text-[12px] font-semibold text-paper transition hover:bg-ink-raised"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />
                    </svg>
                    Edit
                  </button>
                </div>
                <div className="font-display text-[28px] font-bold leading-[1.1] tracking-[-0.03em]">{selected.role}</div>
                <div className="text-[13px] text-fog">Applied {formatDate(selected.date_applied)}</div>
              </div>

              <div className="flex flex-col gap-4 rounded-[18px] bg-ink-soft p-[18px]">
                <div className="flex items-center gap-5">
                  <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
                    <svg width="96" height="96" viewBox="0 0 120 120" aria-hidden="true" className="absolute -rotate-90">
                      <circle cx="60" cy="60" r="52" fill="none" stroke="#2E323C" strokeWidth="10" />
                      {selMatch && selStyle ? (
                        <circle
                          cx="60"
                          cy="60"
                          r="52"
                          fill="none"
                          stroke={selStyle.ring}
                          strokeWidth="10"
                          strokeLinecap="round"
                          strokeDasharray={RING}
                          strokeDashoffset={RING * (1 - selMatch.score / 100)}
                        />
                      ) : (
                        <circle cx="60" cy="60" r="52" fill="none" stroke="#7C93FF" strokeWidth="2" strokeDasharray="4 8" opacity="0.6" />
                      )}
                    </svg>
                    <span className={`font-display font-bold ${selMatch ? "text-[26px] text-paper" : "text-[26px] text-mist"}`}>
                      {selMatch ? `${selMatch.score}%` : "—"}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="font-semibold">{selStyle ? selStyle.label : "Résumé match"}</div>
                    <div className="text-[13px] leading-[1.45] text-fog">
                      {selMatch
                        ? `Using ${selMatch.resume_name}`
                        : selSuggestion
                          ? "We found an AI Match result that looks like this job."
                          : "Not matched yet. Link a result or run AI Match."}
                    </div>
                  </div>
                </div>

                {/* Linked: open results or unlink */}
                {selMatch && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/match/${selMatch.id}`} className="text-[13px] font-semibold text-signal-glow hover:underline">
                      View full results →
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleLink(selected.id, null)}
                      className="cursor-pointer text-[12px] text-mist hover:text-paper"
                    >
                      Unlink
                    </button>
                  </div>
                )}

                {/* Not linked: suggestion, picker, or run a new match */}
                {!selMatch && (
                  <div className="flex flex-col gap-2.5">
                    {selSuggestion && (
                      <button
                        type="button"
                        onClick={() => handleLink(selected.id, selSuggestion.id)}
                        className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl bg-paper px-3.5 text-left text-[13px] font-semibold text-ink transition hover:-translate-y-px"
                      >
                        <span className="truncate">
                          Link “{selSuggestion.job_title}” · {selSuggestion.score}%
                        </span>
                        <span aria-hidden="true">+</span>
                      </button>
                    )}
                    {matches.length > 0 && (
                      <div className="flex gap-2">
                        <label htmlFor="link-match" className="sr-only">Choose an AI Match result</label>
                        <select
                          id="link-match"
                          value={linkChoice}
                          onChange={(e) => setLinkChoice(e.target.value)}
                          className="h-10 min-w-0 flex-1 cursor-pointer rounded-xl border border-ink-border bg-ink px-2.5 text-[13px] text-paper focus:border-signal-glow focus:outline-none"
                        >
                          <option value="">{selSuggestion ? "Or pick another result…" : "Pick an AI Match result…"}</option>
                          {matches.map((m) => (
                            <option key={m.id} value={m.id}>
                              {`${m.score}% · ${m.job_title}${m.company ? ` · ${m.company}` : ""}`}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!linkChoice}
                          onClick={() => handleLink(selected.id, linkChoice)}
                          className="h-10 cursor-pointer rounded-xl border border-ink-border px-3 text-[13px] font-semibold text-paper transition hover:bg-ink-raised disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Link
                        </button>
                      </div>
                    )}
                    {selected.job_posting_id ? (
                      <button
                        type="button"
                        onClick={() => analyzeApp(selected)}
                        disabled={!!analyzeStep}
                        className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-signal px-4 text-[14px] font-semibold text-white transition hover:-translate-y-px disabled:cursor-wait disabled:opacity-80"
                      >
                        {analyzeStep && <span className="h-2 w-2 animate-pulse-ring rounded-full bg-white" />}
                        {analyzeStep ? STEP_LABEL[analyzeStep] : "Analyze this job"}
                      </button>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <label htmlFor="job-details" className="text-[12px] text-fog">
                          Add the job link or description to analyze it
                        </label>
                        <textarea
                          id="job-details"
                          value={detailsText}
                          onChange={(e) => setDetailsText(e.target.value)}
                          rows={3}
                          placeholder="Paste a link or the job description"
                          className="resize-y rounded-xl border border-ink-border bg-ink px-3 py-2 text-[13px] text-paper placeholder:text-mist focus:border-signal-glow focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => addJobDetails(selected)}
                          disabled={!detailsText.trim()}
                          className="h-10 cursor-pointer rounded-xl border border-ink-border text-[13px] font-semibold text-paper hover:bg-ink-raised disabled:opacity-50"
                        >
                          Save job details
                        </button>
                      </div>
                    )}
                    {analyzeError && <p role="alert" className="text-[12px] text-rust-soft">{analyzeError}</p>}
                  </div>
                )}
                {linkError && <p role="alert" className="text-[12px] text-rust-soft">{linkError}</p>}
              </div>

              <div className="flex flex-col gap-2.5">
                <div className="text-[13px] font-semibold">Status</div>
                <div className="grid grid-cols-2 gap-2">
                  {STATUSES.map((s) => {
                    const on = selected.status === s.value;
                    return (
                      <button
                        key={s.value}
                        type="button"
                        onClick={() => handleStatusChange(selected.id, s.value)}
                        aria-pressed={on}
                        className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] font-semibold transition ${
                          on ? "bg-paper text-ink" : "border border-ink-border text-fog hover:bg-ink-raised"
                        }`}
                      >
                        <span className={`h-2 w-2 rounded-full ${s.dot}`} />
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ---------- Follow-up reminder + notes (SCRUM-36) ---------- */}
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="follow-up" className="text-[13px] font-semibold">Follow-up reminder</label>
                  {selected.follow_up_date && (
                    <button type="button" onClick={() => setFollowUp(selected.id, null)} className="cursor-pointer text-[12px] text-mist hover:text-paper">
                      Clear
                    </button>
                  )}
                </div>
                <input
                  id="follow-up"
                  type="date"
                  value={selected.follow_up_date ?? ""}
                  onChange={(e) => setFollowUp(selected.id, e.target.value || null)}
                  className="h-10 rounded-xl border border-ink-border bg-ink px-3 text-[14px] text-paper [color-scheme:dark] focus:border-signal-glow focus:outline-none"
                />
                <div className="flex gap-2">
                  {[
                    { label: "Tomorrow", days: 1 },
                    { label: "In 3 days", days: 3 },
                    { label: "In a week", days: 7 },
                  ].map((q) => (
                    <button
                      key={q.days}
                      type="button"
                      onClick={() => setFollowUp(selected.id, isoDay(q.days))}
                      className="min-h-8 flex-1 cursor-pointer rounded-lg border border-ink-border text-[12px] text-fog transition hover:bg-ink-raised hover:text-white"
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
                {selected.follow_up_date && selected.status !== "offer" && selected.status !== "rejected" && (
                  <div className="flex gap-2">
                    <a
                      href={googleCalendarUrl(
                        { id: selected.id, company: selected.company, role: selected.role, follow_up_date: selected.follow_up_date, notes: selected.notes },
                        typeof window !== "undefined" ? window.location.origin : ""
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-8 flex-1 items-center justify-center rounded-lg border border-ink-border text-[12px] text-fog transition hover:bg-ink-raised hover:text-white"
                    >
                      Add to Google Calendar
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        downloadIcs(
                          [{ id: selected.id, company: selected.company, role: selected.role, follow_up_date: selected.follow_up_date as string, notes: selected.notes }],
                          window.location.origin,
                          `Follow-up_${selected.company.replace(/[^a-z0-9]+/gi, "_")}.ics`
                        )
                      }
                      className="min-h-8 flex-1 cursor-pointer rounded-lg border border-ink-border text-[12px] text-fog transition hover:bg-ink-raised hover:text-white"
                    >
                      Outlook / Apple (.ics)
                    </button>
                  </div>
                )}
                <label htmlFor="app-notes" className="pt-1 text-[13px] font-semibold">Notes</label>
                <textarea
                  id="app-notes"
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  onBlur={() => saveNotes(selected.id)}
                  rows={3}
                  placeholder="Recruiter name, interview date, what to prepare…"
                  className="resize-y rounded-xl border border-ink-border bg-ink px-3 py-2 text-[13px] text-paper placeholder:text-mist focus:border-signal-glow focus:outline-none"
                />
              </div>

              <div className="mt-2 flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={() => handleStatusChange(selected.id, nextStatus(selected.status))}
                  className="min-h-12 cursor-pointer rounded-[14px] bg-paper text-[15px] font-semibold text-ink transition hover:-translate-y-px"
                >
                  Advance to {statusInfo(nextStatus(selected.status)).label}
                </button>
                {selMatch ? (
                  <Link
                    href={`/match/${selMatch.id}#tailor`}
                    className="flex min-h-12 items-center justify-center rounded-[14px] border border-ink-border text-[15px] font-medium text-paper transition hover:bg-ink-raised"
                  >
                    Tailor résumé for this job →
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Link an AI Match result first"
                    className="min-h-12 rounded-[14px] border border-ink-border text-[15px] font-medium text-mist"
                  >
                    Tailor résumé · link a match first
                  </button>
                )}
              </div>
            </aside>
          )}
        </div>
      </main>
    </div>
  );
}
