import { useEffect, useState } from "react";
import { useAppSnackbar } from "@hrms/snackbar";
import { api } from "../../lib/api";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type SetupResponse = {
  configured: boolean;
  aliasAddress?: string;
  imapHost?: string;
  imapPort?: number;
  imapUsername?: string;
  imapFolder?: string;
  isPasswordConfigured?: boolean;
  lastSyncAt?: string | null;
  lastSyncStatus?: string;
  lastSyncError?: string | null;
  pollTimes?: string[];
};

type Props = {
  organizationId: string;
  organizationName: string;
  onClose: () => void;
  onSaved: () => void;
};

export default function LeaveByEmailSetupModal({
  organizationId,
  organizationName,
  onClose,
  onSaved,
}: Props) {
  const { showError } = useAppSnackbar();
  const [setup, setSetup] = useState<SetupResponse | null>(null);
  const [address, setAddress] = useState("");
  const [host, setHost] = useState("");
  const [username, setUsername] = useState("");
  const [folder, setFolder] = useState("INBOX");
  const [password, setPassword] = useState("");
  const [checkTimes, setCheckTimes] = useState<string[]>(["11:00", "23:00"]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<{ success: true; data: SetupResponse }>(
      `/api/platform/organizations/${organizationId}/leave-by-email/setup`,
    )
      .then(({ data }) => {
        if (!active) return;
        setSetup(data);
        setAddress(data.aliasAddress ?? "");
        setHost(data.imapHost ?? "");
        setUsername(data.imapUsername ?? "");
        setFolder(data.imapFolder || "INBOX");
        const savedTimes = (data.pollTimes ?? []).filter(Boolean).slice(0, 2);
        setCheckTimes(savedTimes.length ? savedTimes : ["11:00", "23:00"]);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load setup.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  const submit = async () => {
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim())) {
      setError("Enter the leave email or group address employees write to.");
      return;
    }
    if (!host.trim() || !username.trim()) {
      setError("Enter the IMAP server and mailbox login email.");
      return;
    }
    if (!password && !setup?.isPasswordConfigured) {
      setError("Enter the mailbox app password.");
      return;
    }
    const times = checkTimes.filter(Boolean);
    if (!times.length || times.length > 2) {
      setError("Choose one or two check times.");
      return;
    }
    if (times.length === 2 && times[0] === times[1]) {
      setError("Choose two different check times.");
      return;
    }
    setSaving(true);
    try {
      await api<{ success: true; data: SetupResponse }>(
        `/api/platform/organizations/${organizationId}/leave-by-email/setup`,
        {
          method: "PUT",
          body: JSON.stringify({
            aliasAddress: address.trim(),
            host: host.trim(),
            port: 993,
            username: username.trim(),
            folder: folder.trim() || "INBOX",
            password,
            pollTimes: times,
          }),
        },
      );
      onSaved();
    } catch (cause) {
      showError(
        "Could not save leave email setup",
        cause instanceof Error ? cause.message : undefined,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      title="Set up Leave by email"
      subtitle={`Connect the inbox where ${organizationName} receives employee leave emails.`}
      onClose={() => !saving && onClose()}
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="button"
            className="admin-btn-primary"
            onClick={() => void submit()}
            disabled={loading || saving}
          >
            {saving ? "Checking connection…" : "Check mailbox and save"}
          </Button>
        </>
      }
    >
      {loading ? <p>Loading leave email setup…</p> : null}
      {!loading ? (
        <div className="reimbursement-setup-fields leave-email-setup">
          <section className="leave-email-guide" aria-label="Step-by-step setup guide">
            <h3>How to connect (works for Google Groups, aliases, or a shared inbox)</h3>
            <ol className="leave-email-guide-steps">
              <li>
                <strong>1. Pick the mailbox Kaarya will read</strong>
                <span>
                  Use an existing HR/ops mailbox, or a team member’s Gmail/Workspace inbox that
                  receives leave mail. Turn on <strong>2-Step Verification</strong> on that account
                  and create an <strong>App Password</strong> (for Gmail/Google Workspace, IMAP
                  server is <code>imap.gmail.com</code>).
                </span>
              </li>
              <li>
                <strong>2. If employees email a Google Group (e.g. leaves@company.com)</strong>
                <span>
                  Add that mailbox — or a group it belongs to, such as <code>hr@company.com</code> —
                  as a member of <code>leaves@company.com</code>. Set delivery to{" "}
                  <strong>Each email</strong>, default sender to <strong>Author’s address</strong>,
                  and turn <strong>Subject prefix</strong> and <strong>Email footer</strong> off so
                  DKIM passes. If using a nested group (HR inside Leaves), allow the leave group to
                  post to the HR group.
                </span>
              </li>
              <li>
                <strong>3. Optional: keep your inbox clean with a label/folder</strong>
                <span>
                  In Gmail or Outlook, create a filter rule (for example{" "}
                  <code>To: leaves@company.com</code> → Apply label <code>Leave</code>) and type{" "}
                  <code>Leave</code> in <strong>Folder or label</strong> below. Otherwise keep{" "}
                  <code>INBOX</code> — Kaarya skips unrelated emails automatically.
                </span>
              </li>
              <li>
                <strong>4. Save and test from a different employee email</strong>
                <span>
                  Click <strong>Check mailbox and save</strong>, then ask a{" "}
                  <strong>different</strong> active employee to send a test email (Google Groups
                  does not deliver your own sent email back to your inbox). Kaarya reads the mailbox
                  when you save, then at the check times below. Check{" "}
                  <strong>Leave &amp; Attendance → Leave by email</strong> after that.
                </span>
              </li>
            </ol>
          </section>

          <label className="admin-field is-required">
            <span>Address employees send leave emails to</span>
            <input
              type="email"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="leaves@company.com"
              autoComplete="off"
            />
            <small>
              The address employees write to. For one mailbox this is the same as the login email
              below. For a group, this is the group address.
            </small>
          </label>
          <label className="admin-field is-required">
            <span>IMAP server</span>
            <input
              value={host}
              onChange={(event) => setHost(event.target.value)}
              placeholder="imap.gmail.com"
              autoComplete="off"
            />
          </label>
          <label className="admin-field is-required">
            <span>Mailbox login email</span>
            <input
              type="email"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="hr-inbox@company.com"
              autoComplete="username"
            />
            <small>
              Same as the address above when employees email that mailbox directly. For a group, use
              one member who receives the group mail, and that member&apos;s app password.
            </small>
          </label>
          <label className="admin-field">
            <span>Folder or label (optional)</span>
            <input
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
              placeholder="INBOX"
              autoComplete="off"
            />
            <small>
              Leave as <code>INBOX</code>, or enter a dedicated folder/Gmail label (for example{" "}
              <code>Leave</code>) when sharing an existing inbox.
            </small>
          </label>
          <div className="admin-field is-required">
            <span>When to check the mailbox</span>
            <div className="leave-email-time-row">
              <label>
                <span>First check</span>
                <input
                  type="time"
                  value={checkTimes[0] ?? "11:00"}
                  onChange={(event) =>
                    setCheckTimes((current) =>
                      [event.target.value, ...current.slice(1)].slice(0, 2),
                    )
                  }
                />
              </label>
              {checkTimes.length > 1 ? (
                <label>
                  <span>Second check</span>
                  <input
                    type="time"
                    value={checkTimes[1] ?? "23:00"}
                    onChange={(event) =>
                      setCheckTimes((current) => [current[0] || "11:00", event.target.value])
                    }
                  />
                </label>
              ) : null}
            </div>
            <div className="leave-email-time-actions">
              {checkTimes.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setCheckTimes((current) => [current[0] || "11:00"])}
                >
                  Use one time
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setCheckTimes((current) => [current[0] || "11:00", "23:00"])}
                >
                  Add a second time
                </Button>
              )}
            </div>
            <small>
              Up to two times, in the entity timezone. Leave both as they are for 11:00 AM and 11:00
              PM. The same times can be changed later under Leave &amp; Attendance → Configuration.
            </small>
          </div>
          <label className={`admin-field${setup?.isPasswordConfigured ? "" : " is-required"}`}>
            <span>
              Mailbox app password{" "}
              {setup?.isPasswordConfigured ? "(leave blank to keep saved password)" : ""}
            </span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
            />
            <small>
              Kaarya encrypts this password, connects over TLS port 993, and verifies DKIM/DMARC
              before creating leave.
            </small>
          </label>

          <section className="leave-email-guide" aria-label="Example leave email">
            <h3>Example email for employees</h3>
            <p>
              Subject: <code>Leave request</code>
              <br />
              Body: <code>Leave type: Casual Leave</code>
              <br />
              <code>Dates: tomorrow</code>
            </p>
            <p>
              Weekly offs and holidays are never deducted. The month and the leave type are both
              required. If either is missing, nothing is added and Kaarya emails the employee to
              resend it. When a named balance runs out, the remaining working days become unpaid
              leave, and the employee and people with leave or attendance access are emailed.
            </p>
          </section>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </AdminModal>
  );
}
