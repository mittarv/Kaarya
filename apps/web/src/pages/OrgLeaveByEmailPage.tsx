import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, CircleAlert, Mail, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { LeaveType } from "../lib/types";
import Button from "../ui/Button";
import Select from "../ui/Select";

type FormState = {
  aliasAddress: string;
  host: string;
  port: number;
  username: string;
  password: string;
  defaultLeaveTypeId: string;
};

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
  imapHost?: string;
  imapPort?: number;
  imapUsername?: string;
  defaultLeaveTypeId?: string;
  isPasswordConfigured?: boolean;
  lastSyncAt?: string | null;
  lastSyncStatus?: "never" | "success" | "error";
  lastSyncError?: string | null;
  activity: ActivityItem[];
  leaveTypes: Array<Pick<LeaveType, "id" | "name">>;
};

const initialForm: FormState = {
  aliasAddress: "",
  host: "",
  port: 993,
  username: "",
  password: "",
  defaultLeaveTypeId: "",
};

const activityResult = (result: ActivityItem["result"]) => {
  if (result === "processed") return "Leave request created";
  if (result === "processing") return "Processing";
  if (result === "failed") return "Could not process";
  return "Skipped";
};

export default function OrgLeaveByEmailPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<FormState>(initialForm);
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionOkay, setConnectionOkay] = useState(false);
  const [loadError, setLoadError] = useState("");

  const leaveTypeOptions = useMemo(
    () =>
      (data?.leaveTypes ?? []).map((leaveType) => ({ value: leaveType.id, label: leaveType.name })),
    [data?.leaveTypes],
  );

  const loadSettings = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await api<{ success: true; data: SettingsResponse }>(
        "/api/org/leave-by-email/settings",
      );
      setData(response.data);
      setForm({
        aliasAddress: response.data.aliasAddress ?? "",
        host: response.data.imapHost ?? "",
        port: response.data.imapPort ?? 993,
        username: response.data.imapUsername ?? "",
        password: "",
        defaultLeaveTypeId:
          response.data.defaultLeaveTypeId ?? response.data.leaveTypes[0]?.id ?? "",
      });
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Could not load Leave by email settings.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const update = (patch: Partial<FormState>) => {
    setConnectionOkay(false);
    setForm((current) => ({ ...current, ...patch }));
  };

  const credentialsReady = Boolean(
    form.aliasAddress.trim() &&
    form.host.trim() &&
    form.port === 993 &&
    form.username.trim() &&
    (form.password || data?.isPasswordConfigured) &&
    form.defaultLeaveTypeId,
  );

  const testConnection = async () => {
    setTesting(true);
    setConnectionOkay(false);
    try {
      await api("/api/org/leave-by-email/test-connection", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setConnectionOkay(true);
      showSuccess("Mailbox connection works.");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not connect to the mailbox.");
    } finally {
      setTesting(false);
    }
  };

  const saveSettings = async () => {
    if (!credentialsReady) {
      showError("Fill in the alias, mailbox details, password and leave type first.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/org/leave-by-email/settings", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      showSuccess("Leave by email settings saved.");
      setConnectionOkay(false);
      await loadSettings();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not save Leave by email settings.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="leave-email-page-state">Loading email settings…</div>;
  if (loadError) {
    return (
      <div className="leave-email-page-state is-error" role="alert">
        <p>{loadError}</p>
        <Button type="button" variant="ghost" onClick={() => void loadSettings()}>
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
            <p>Turn messages sent to your leave alias into employee leave requests.</p>
          </div>
        </div>

        <div className="leave-email-how-it-works">
          <h3>How it works</h3>
          <ol>
            <li>Employees email the alias and include the dates in the subject or message.</li>
            <li>The sender must match an active employee&apos;s email address.</li>
            <li>
              Kaaraya creates a request using the leave type below. Existing leave dates are
              skipped.
            </li>
            <li>Leave auto-approval decides whether the request is approved or sent for review.</li>
          </ol>
          <p>
            If no date is included, the email date is used. Kaaraya reads new messages after you
            save these settings; older inbox messages are not imported.
          </p>
        </div>

        <div className="leave-email-fields">
          <label className="leave-email-field">
            <span>Leave alias address</span>
            <input
              type="email"
              value={form.aliasAddress}
              onChange={(event) => update({ aliasAddress: event.target.value })}
              placeholder="leave@company.com"
              autoComplete="email"
            />
            <small>The address employees should email or CC.</small>
          </label>
          <label className="leave-email-field">
            <span>IMAP server</span>
            <input
              value={form.host}
              onChange={(event) => update({ host: event.target.value })}
              placeholder="imap.company.com"
              autoComplete="url"
            />
            <small>Secure IMAP is required. Port 993 is used.</small>
          </label>
          <label className="leave-email-field">
            <span>Mailbox username</span>
            <input
              value={form.username}
              onChange={(event) => update({ username: event.target.value })}
              placeholder="mailbox username"
              autoComplete="username"
            />
          </label>
          <label className="leave-email-field">
            <span>Mailbox password or app password</span>
            <input
              type="password"
              value={form.password}
              onChange={(event) => update({ password: event.target.value })}
              placeholder={
                data?.isPasswordConfigured
                  ? "Saved; leave blank to keep it"
                  : "Enter mailbox password"
              }
              autoComplete="new-password"
            />
            <small>
              Stored encrypted. Use a mailbox app password when your provider requires one.
            </small>
          </label>
          <label className="leave-email-field">
            <span>Leave type for email requests</span>
            <Select
              value={form.defaultLeaveTypeId}
              onChange={(defaultLeaveTypeId) => update({ defaultLeaveTypeId })}
              options={leaveTypeOptions}
              placeholder="Choose a leave type"
              searchable
              matchTrigger
              aria-label="Leave type for email requests"
              disabled={!leaveTypeOptions.length}
            />
          </label>
        </div>

        {!leaveTypeOptions.length ? (
          <p className="leave-email-notice" role="status">
            Create an active leave type under Leave &amp; Attendance → Configuration before saving.
          </p>
        ) : null}

        <div className="leave-email-actions">
          {data?.lastSyncAt ? (
            <span className={`leave-email-sync-status is-${data.lastSyncStatus ?? "never"}`}>
              {data.lastSyncStatus === "error" ? (
                <CircleAlert size={15} />
              ) : (
                <CheckCircle2 size={15} />
              )}
              {data.lastSyncStatus === "error"
                ? `Last sync failed · ${formatDmy(data.lastSyncAt)}`
                : `Last checked · ${formatDmy(data.lastSyncAt)}`}
            </span>
          ) : (
            <span />
          )}
          <div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => void testConnection()}
              disabled={!credentialsReady || testing || saving}
            >
              {testing ? <RefreshCw size={15} className="is-spinning" aria-hidden /> : null}
              Test connection
            </Button>
            <Button
              type="button"
              onClick={() => void saveSettings()}
              disabled={!credentialsReady || saving || testing}
            >
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>
        </div>
        {data?.lastSyncError ? (
          <p className="leave-email-error-note">{data.lastSyncError}</p>
        ) : null}
        {connectionOkay ? (
          <p className="leave-email-success-note" role="status">
            Mailbox connection verified. Save settings to start reading new messages.
          </p>
        ) : null}
      </section>

      <section className="leave-email-card leave-email-activity">
        <div className="leave-email-activity-heading">
          <div>
            <h2>Recent email activity</h2>
            <p>See which messages created a leave request and why others were skipped.</p>
          </div>
          <Button type="button" variant="ghost" onClick={() => void loadSettings()}>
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
