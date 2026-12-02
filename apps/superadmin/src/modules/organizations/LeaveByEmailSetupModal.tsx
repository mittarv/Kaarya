import { useEffect, useState } from "react";
import { useAppSnackbar } from "@hrms/snackbar";
import { api } from "../../lib/api";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type Mode = "group" | "mailbox";
type Receiver = {
  enabled: boolean;
  ready: boolean;
  hostname: string;
  port: number | null;
  inboundDomain: string;
};
type SetupResponse = {
  configured: boolean;
  sourceMode?: string;
  aliasAddress?: string;
  inboundAddress?: string | null;
  imapHost?: string;
  imapPort?: number;
  imapUsername?: string;
  imapFolder?: string;
  isPasswordConfigured?: boolean;
  lastSyncAt?: string | null;
  lastSyncStatus?: string;
  lastSyncError?: string | null;
  receiver: Receiver;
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
  const [mode, setMode] = useState<Mode>("mailbox");
  const [address, setAddress] = useState("");
  const [host, setHost] = useState("");
  const [username, setUsername] = useState("");
  const [folder, setFolder] = useState("INBOX");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<{ success: true; data: SetupResponse }>(
      `/api/platform/organizations/${organizationId}/leave-by-email/setup`,
    )
      .then(({ data }) => {
        if (!active) return;
        setSetup(data);
        setMode(data.sourceMode === "group" && data.configured ? "group" : "mailbox");
        setAddress(data.aliasAddress ?? "");
        setHost(data.imapHost ?? "");
        setUsername(data.imapUsername ?? "");
        setFolder(data.imapFolder || "INBOX");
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
    if (mode === "group" && setup && !setup.receiver.inboundDomain) {
      setError(
        "The Kaarya mail receiver domain is not configured yet. Ask the instance operator to set LEAVE_EMAIL_INBOUND_DOMAIN, or use Mailbox or alias.",
      );
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim())) {
      setError("Enter the address employees will email.");
      return;
    }
    if (mode === "mailbox" && (!host.trim() || !username.trim())) {
      setError("Enter the IMAP server and mailbox login email.");
      return;
    }
    if (mode === "mailbox" && !password && !setup?.isPasswordConfigured) {
      setError("Enter the mailbox app password.");
      return;
    }
    setSaving(true);
    try {
      const { data } = await api<{ success: true; data: SetupResponse }>(
        `/api/platform/organizations/${organizationId}/leave-by-email/setup`,
        {
          method: "PUT",
          body: JSON.stringify(
            mode === "group"
              ? { sourceMode: "group", aliasAddress: address.trim() }
              : {
                  sourceMode: "mailbox",
                  aliasAddress: address.trim(),
                  host: host.trim(),
                  port: 993,
                  username: username.trim(),
                  folder: folder.trim() || "INBOX",
                  password,
                },
          ),
        },
      );
      if (mode === "group") {
        setSetup((current) => ({ ...data, receiver: current?.receiver ?? data.receiver }));
        setSaved(true);
      } else {
        onSaved();
      }
    } catch (cause) {
      showError(
        "Could not save leave email setup",
        cause instanceof Error ? cause.message : undefined,
      );
    } finally {
      setSaving(false);
    }
  };

  const inboundAddress = mode === "group" ? setup?.inboundAddress : null;
  const receiverReady = Boolean(setup?.receiver.ready && setup.receiver.inboundDomain);
  const publicReceiver = receiverReady && setup?.receiver.hostname !== "localhost";
  const groupDomainMissing = mode === "group" && Boolean(setup && !setup.receiver.inboundDomain);

  return (
    <AdminModal
      title="Set up Leave by email"
      subtitle={`Choose how ${organizationName} sends leave emails to Kaarya.`}
      onClose={() => !saving && (saved ? onSaved() : onClose())}
      size="md"
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={saved ? onSaved : onClose}
            disabled={saving}
          >
            {saved ? "Done" : "Cancel"}
          </Button>
          {!saved ? (
            <Button
              type="button"
              className="admin-btn-primary"
              onClick={() => void submit()}
              disabled={loading || saving || groupDomainMissing}
            >
              {saving
                ? "Saving…"
                : mode === "group"
                  ? "Save and show Kaarya address"
                  : "Check mailbox and save"}
            </Button>
          ) : null}
        </>
      }
    >
      {loading ? <p>Loading leave email setup…</p> : null}
      {!loading ? (
        <div className="reimbursement-setup-fields leave-email-setup">
          <div
            className="reimbursement-setup-options"
            role="group"
            aria-label="How Kaarya receives leave emails"
          >
            <button
              type="button"
              className={`reimbursement-setup-option${mode === "mailbox" ? " is-selected" : ""}`}
              onClick={() => {
                setMode("mailbox");
                setSaved(false);
                setError("");
              }}
              aria-pressed={mode === "mailbox"}
            >
              <span className="reimbursement-setup-option-title">Mailbox or alias</span>
              <span className="reimbursement-setup-option-copy">
                Easiest for self-hosted: works with aliases or Google Groups via IMAP (no DNS or
                port 25).
              </span>
            </button>
            <button
              type="button"
              className={`reimbursement-setup-option${mode === "group" ? " is-selected" : ""}`}
              onClick={() => {
                setMode("group");
                setSaved(false);
                setError("");
              }}
              aria-pressed={mode === "group"}
            >
              <span className="reimbursement-setup-option-title">Direct group SMTP</span>
              <span className="reimbursement-setup-option-copy">
                Operator-hosted SMTP receiver (requires public port 25 and MX DNS).
              </span>
            </button>
          </div>
          <label className="admin-field is-required">
            <span>Address employees send leave emails to</span>
            <input
              type="email"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="leave@company.com"
              autoComplete="off"
            />
            <small>
              For a group, enter its existing address. Employees keep emailing this address.
            </small>
          </label>
          {mode === "group" ? (
            <section className="leave-email-guide" aria-label="Connect a group">
              <h3>Connect your group in three steps</h3>
              <ol className="leave-email-guide-steps">
                <li>
                  <strong>1. Save the group address above</strong>
                  <span>Kaarya will generate its own private receiving address.</span>
                </li>
                <li>
                  <strong>2. Add Kaarya to the group</strong>
                  <span>
                    Open your group’s Members page, add the Kaarya address shown below, and choose
                    “Each email” delivery. Keep the group’s sender setting on “Author’s address” so
                    Kaarya can identify the employee. Existing group members still receive mail.
                  </span>
                </li>
                <li>
                  <strong>3. Send a real test email</strong>
                  <span>
                    Ask an active employee to email the group, then check Leave &amp; Attendance →
                    Leave by email for the result.
                  </span>
                </li>
              </ol>
              {inboundAddress ? (
                <div className="leave-email-guide-aside">
                  <label className="admin-field">
                    <span>Kaarya address to add as a group member</span>
                    <input
                      readOnly
                      value={inboundAddress}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void navigator.clipboard.writeText(inboundAddress)}
                  >
                    Copy Kaarya address
                  </Button>
                </div>
              ) : null}
              {!setup?.receiver.inboundDomain ? (
                <p role="status">
                  The Kaarya server operator must configure an inbound mail domain before a group
                  address can be generated.
                </p>
              ) : !publicReceiver ? (
                <p role="status">
                  This receiver is local or not ready for public mail. You can save the group, but
                  Google cannot deliver to Kaarya until its public mail receiver is running.
                </p>
              ) : (
                <p role="status">
                  Kaarya’s mail receiver is running. The server operator must also point the inbound
                  domain’s MX record to it and expose public port 25. Then send a test email.
                </p>
              )}
            </section>
          ) : (
            <section className="leave-email-guide" aria-label="Connect a mailbox">
              <h3>Connect an inbox (works for aliases or Google Groups)</h3>
              <p>
                Zero DNS or port 25 setup needed. For an alias, enter the real inbox that receives
                its messages. For a Google Group, add this inbox as a group member with{" "}
                <strong>Each email</strong> delivery and <strong>Author’s address</strong> sender
                (keep subject prefix and group footer off so DKIM verification passes).
              </p>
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
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="inbox@company.com"
                  autoComplete="username"
                />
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
                  Leave as INBOX, or enter a dedicated folder/Gmail label (for example{" "}
                  <code>Leave</code>) when reusing an existing inbox.
                </small>
              </label>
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
                  Use an app password for the mailbox, not for an alias. Kaarya stores it encrypted
                  and verifies DKIM/DMARC before applying leave.
                </small>
              </label>
              <p>IMAP uses encrypted port 993. Kaarya checks the connection before saving.</p>
            </section>
          )}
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
              If no type is given, Kaarya uses Sick Leave. Nonworking days are skipped. When leave
              balance runs out, remaining days become unpaid leave and leave administrators are
              notified.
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
