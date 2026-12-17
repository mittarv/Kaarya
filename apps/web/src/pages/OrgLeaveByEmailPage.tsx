import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, Info, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import Button from "../ui/Button";
import GuideModal from "../ui/GuideModal";
import { leaveEmailCheckLabel } from "../ui/LeaveEmailScheduleCard";

type ActivityItem = {
  id: string;
  senderEmail: string;
  startDate: string;
  endDate: string;
  result: "processing" | "processed" | "skipped" | "failed";
  detail: string | null;
  createdAt: string;
};

type SettingsResponse = {
  configured: boolean;
  aliasAddress?: string;
  lastSyncAt?: string | null;
  lastSyncStatus?: "never" | "success" | "error";
  lastSyncError?: string | null;
  activity: ActivityItem[];
  pollTimes?: string[];
};

const LEAVE_EMAIL_FORMATS = [
  {
    id: "one-day",
    label: "One day",
    text: "Date: 17 Dec\nLeave type: Sick Leave",
  },
  {
    id: "several-days",
    label: "More than one day",
    text: "From: 17 Dec\nTo: 21 Dec\nLeave type: Sick Leave",
  },
] as const;

function LeaveEmailFormats() {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(id);
    window.setTimeout(() => {
      setCopied((current) => (current === id ? null : current));
    }, 2000);
  };

  return (
    <div className="leave-email-formats">
      {LEAVE_EMAIL_FORMATS.map((format) => (
        <div key={format.id} className="leave-email-format">
          <div className="leave-email-format-head">
            <span>{format.label}</span>
            <button
              type="button"
              className="leave-email-copy-btn"
              aria-label={`Copy the ${format.label.toLowerCase()} format`}
              onClick={() => void copy(format.id, format.text)}
            >
              {copied === format.id ? "Copied" : "Copy"}
            </button>
          </div>
          <pre>{format.text}</pre>
        </div>
      ))}
    </div>
  );
}

const activityResult = (result: ActivityItem["result"]) => {
  if (result === "processed") return "Leave request created";
  if (result === "processing") return "Processing";
  if (result === "failed") return "Could not process";
  return "Skipped";
};

export default function OrgLeaveByEmailPage() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);

  const loadActivity = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await api<{ success: true; data: SettingsResponse }>(
        "/api/org/leave-by-email/settings",
      );
      setData(response.data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load email activity.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  if (loading) return <div className="leave-email-page-state">Loading email activity…</div>;
  if (loadError) {
    return (
      <div className="leave-email-page-state is-error" role="alert">
        <p>{loadError}</p>
        <Button type="button" variant="ghost" onClick={() => void loadActivity()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="leave-email-page">
      <section className="leave-email-card">
        <div className="leave-email-card-heading">
          <div>
            <h2 className="att-info-title">
              Leave by email
              <button
                type="button"
                className="att-info-btn"
                aria-label="How leave by email works"
                onClick={() => setGuideOpen(true)}
              >
                <Info size={15} aria-hidden />
              </button>
            </h2>
            <p>
              Only mail sent to the leave address is read. Checked at{" "}
              {leaveEmailCheckLabel(data?.pollTimes?.length ? data.pollTimes : ["11:00", "23:00"])}.
            </p>
          </div>
        </div>
        {data?.configured ? (
          <div className="leave-email-actions">
            <strong>{data.aliasAddress}</strong>
            <span className={`leave-email-sync-status is-${data.lastSyncStatus ?? "never"}`}>
              {data.lastSyncStatus === "error" ? (
                <CircleAlert size={15} />
              ) : (
                <CheckCircle2 size={15} />
              )}
              {data.lastSyncStatus === "error"
                ? `Last sync failed · ${data.lastSyncAt ? formatDmy(data.lastSyncAt) : ""}`
                : data.lastSyncAt
                  ? `Last checked · ${formatDmy(data.lastSyncAt)}`
                  : "Waiting for first mailbox check"}
            </span>
          </div>
        ) : (
          <p className="leave-email-notice" role="status">
            Leave by email is not configured yet. Ask a Kaarya Superadmin to connect the address
            under Entities → Edit → Configure Leave by email.
          </p>
        )}
        {data?.lastSyncError ? (
          <p className="leave-email-error-note">{data.lastSyncError}</p>
        ) : null}
      </section>
      {guideOpen ? (
        <GuideModal title="How leave by email works" onClose={() => setGuideOpen(false)}>
          <ol className="guide-steps">
            <li>
              <h3>Mail the leave address</h3>
              <p>
                Send it from the work email on the Kaarya profile to{" "}
                {data?.aliasAddress ? <code>{data.aliasAddress}</code> : "the leave address"}. Mail
                that was not sent to that address is not read.
              </p>
            </li>
            <li>
              <h3>Include the month and the leave type</h3>
              <p>Copy one of these. One day uses Date. More than one day uses From and To.</p>
              <LeaveEmailFormats />
            </li>
            <li>
              <h3>What happens if something is missing</h3>
              <p>
                If the month or the leave type is missing, nothing is added and the employee gets an
                email. Weekly offs and holidays are not counted. If that leave type runs out, the
                remaining working days become unpaid and the employee is told.
              </p>
            </li>
          </ol>
        </GuideModal>
      ) : null}

      <section className="leave-email-card leave-email-activity">
        <div className="leave-email-activity-heading">
          <div>
            <h2>Recent email activity</h2>
            <p>See which messages created a leave request and why others were skipped.</p>
          </div>
          <Button type="button" variant="ghost" onClick={() => void loadActivity()}>
            <RefreshCw size={15} aria-hidden /> Refresh
          </Button>
        </div>
        {data?.activity.length ? (
          <div className="leave-email-activity-list">
            {data.activity.map((item) => (
              <article key={item.id} className="leave-email-activity-row">
                <div>
                  <strong>{item.senderEmail}</strong>
                  <span>
                    {formatDmy(item.startDate)}
                    {item.startDate !== item.endDate ? ` – ${formatDmy(item.endDate)}` : ""}
                  </span>
                  {item.detail ? <p>{item.detail}</p> : null}
                </div>
                <span className={`leave-email-result is-${item.result}`}>
                  {activityResult(item.result)}
                </span>
              </article>
            ))}
          </div>
        ) : (
          <p className="leave-email-empty">No messages have been processed yet.</p>
        )}
      </section>
    </div>
  );
}
