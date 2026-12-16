import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, Mail, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import Button from "../ui/Button";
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
          <div className="leave-email-icon" aria-hidden="true">
            <Mail size={19} />
          </div>
          <div>
            <h2>Leave by email</h2>
            <p>
              Employees email your group or mailbox; Kaarya turns matching messages into leave
              requests. The mailbox is checked at{" "}
              {leaveEmailCheckLabel(data?.pollTimes?.length ? data.pollTimes : ["11:00", "23:00"])}.
              Change the times under Configuration.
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
        <div className="leave-email-guide" aria-labelledby="leave-email-org-guide-title">
          <h3 id="leave-email-org-guide-title">How employees use Leave by email</h3>
          <ol className="leave-email-guide-steps">
            <li>
              <strong>Write to the leave address</strong>
              <span>
                Send or CC mail to{" "}
                {data?.aliasAddress ? <code>{data.aliasAddress}</code> : "the configured address"}{" "}
                from the work email on your Kaarya profile.
              </span>
            </li>
            <li>
              <strong>Mention the month and the dates</strong>
              <span>
                Put the leave dates in the subject or body. Today and tomorrow are enough. A range
                needs a month, such as “17 Dec to 21 Dec” or “17th to 21st December”. A later span
                can use a month named earlier in the same email. If the month is missing, nothing is
                added and Kaarya emails you to resend it.
              </span>
            </li>
            <li>
              <strong>Name the leave type</strong>
              <span>
                Write the type in the same email, for example “Leave type: Casual Leave”. One type
                covers every date until you name another. If the type is missing, nothing is added
                and Kaarya emails you to resend it. Weekly offs and entity holidays are never
                deducted. If the named balance runs out, the remaining working days become unpaid
                leave, and you and the people with leave or attendance access are emailed.
              </span>
            </li>
            <li>
              <strong>Approvals follow Leave settings</strong>
              <span>
                When auto-approval is on, email leave is approved and days show as on leave. When
                off, requests wait for the normal approver.
              </span>
            </li>
          </ol>
          <p className="leave-email-notice">Only a Superadmin can change the email connection.</p>
        </div>
      </section>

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
