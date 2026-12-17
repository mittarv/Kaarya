import { useEffect, useState } from "react";
import { useAppSnackbar } from "@hrms/snackbar";
import { api } from "../../lib/api";
import { IconInfo } from "../admin/icons";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";
import GuideModal from "../../ui/GuideModal";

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
  const [helpOpen, setHelpOpen] = useState(false);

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
      subtitle={`${organizationName} reads only mail sent to the leave address.`}
      onClose={() => !saving && !helpOpen && onClose()}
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
          <div className="leave-email-setup-help">
            <p>Personal mail in the connected inbox is not read.</p>
            <button
              type="button"
              className="leave-email-info-btn"
              aria-label="How to connect leave by email"
              onClick={() => setHelpOpen(true)}
            >
              <IconInfo width={16} height={16} />
            </button>
          </div>

          <label className="admin-field is-required">
            <span>Address employees send leave emails to</span>
            <input
              type="email"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="leaves@company.com"
              autoComplete="off"
            />
            <small>The group or mailbox employees write to, such as leaves@company.com.</small>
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
              For a group, use one member who receives that group&apos;s mail, and that
              member&apos;s app password.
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
            <small>Leave this as INBOX unless leave mail is filed into a label.</small>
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
              One or two times in the entity timezone. 11:00 and 23:00 are the usual pair.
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
            <small>An app password for the mailbox login. It is stored encrypted.</small>
          </label>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      {helpOpen ? (
        <GuideModal title="How to connect leave by email" onClose={() => setHelpOpen(false)}>
          <ol className="guide-steps">
            <li>
              <h3>Leave address</h3>
              <p>
                This is the address employees write to, usually a Google Group such as
                leaves@company.com. Kaarya reads only mail sent to that address. Other mail in the
                inbox stays unread.
              </p>
            </li>
            <li>
              <h3>Mailbox login</h3>
              <p>
                A group has no password of its own. Use one member who receives the group mail, and
                that member&apos;s app password. For Gmail the server is imap.gmail.com. If
                employees write straight to one mailbox, the leave address and the login are the
                same email.
              </p>
            </li>
            <li>
              <h3>What employees send</h3>
              <p>Copy one of these. Keep the month in the date, and name the leave type.</p>
              <LeaveEmailFormats />
              <p>
                Ask a different employee to send the test. A group does not deliver your own mail
                back to you.
              </p>
            </li>
          </ol>
        </GuideModal>
      ) : null}
    </AdminModal>
  );
}
