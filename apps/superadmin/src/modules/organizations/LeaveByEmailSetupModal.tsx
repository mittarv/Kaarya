import { useEffect, useState } from "react";
import { useAppSnackbar } from "@hrms/snackbar";
import { api } from "../../lib/api";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type Receiver = { enabled: boolean; ready: boolean; hostname: string; port: number | null };
type SetupResponse = {
  configured: boolean;
  sourceMode?: string;
  aliasAddress?: string;
  receiver: Receiver;
  lastSyncAt?: string | null;
  lastSyncStatus?: string;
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
  const [address, setAddress] = useState("");
  const [setup, setSetup] = useState<SetupResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const domain = address.trim().toLowerCase().split("@")[1] ?? "";

  useEffect(() => {
    let active = true;
    void api<{ success: true; data: SetupResponse }>(
      `/api/platform/organizations/${organizationId}/leave-by-email/setup`,
    )
      .then(({ data }) => {
        if (!active) return;
        setSetup(data);
        setAddress(data.sourceMode === "smtp" ? (data.aliasAddress ?? "") : "");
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
      setError("Enter a valid leave email address.");
      return;
    }
    setSaving(true);
    try {
      await api(`/api/platform/organizations/${organizationId}/leave-by-email/setup`, {
        method: "PUT",
        body: JSON.stringify({ sourceMode: "smtp", aliasAddress: address.trim() }),
      });
      onSaved();
    } catch (cause) {
      showError("Could not save leave address", cause instanceof Error ? cause.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      title="Set up Leave by email"
      subtitle={`Give ${organizationName} one address for employee leave emails.`}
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
            {saving ? "Saving…" : "Save leave address"}
          </Button>
        </>
      }
    >
      {loading ? <p>Loading leave email setup…</p> : null}
      {!loading && (
        <div className="reimbursement-setup-fields leave-email-setup">
          {setup?.sourceMode && setup.sourceMode !== "smtp" && setup.aliasAddress ? (
            <p className="leave-email-guide" role="status">
              The earlier mailbox or group connection needs to be replaced. Save the address below
              to use Kaarya’s direct mail receiver.
            </p>
          ) : null}
          <section className="leave-email-guide" aria-labelledby="leave-email-setup-guide">
            <h3 id="leave-email-setup-guide">How this works</h3>
            <p>
              Employees send a leave email to the address below. Kaarya receives it directly and
              creates the leave request. No inbox password, group, or external email service is
              needed.
            </p>
            <ol className="leave-email-guide-steps">
              <li>
                <strong>1. Choose an address</strong>
                <span>
                  Use a dedicated subdomain, for example <code>leave@leave.company.com</code>. This
                  keeps the rest of your company’s email working as usual.
                </span>
              </li>
              <li>
                <strong>2. Point that subdomain to Kaarya</strong>
                <span>
                  Ask the person managing your DNS to add the MX record shown below. Kaarya’s mail
                  receiver needs a public hostname and incoming SMTP port 25.
                </span>
              </li>
              <li>
                <strong>3. Send a test email</strong>
                <span>
                  Send from an active employee’s Kaarya work address. Check Leave &amp; Attendance →
                  Leave by email for the result. The first test can take a few minutes while DNS
                  changes take effect.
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
              placeholder="leave@leave.company.com"
              autoComplete="off"
            />
            <small>This address must be dedicated to leave mail. It does not need a mailbox.</small>
          </label>
          {domain && setup?.receiver.hostname ? (
            <section className="leave-email-guide" aria-label="DNS record to add">
              <h3>DNS record to add</h3>
              <p>
                Type: <strong>MX</strong> · Name: <code>{domain}</code> · Priority:{" "}
                <strong>10</strong> · Destination: <code>{setup.receiver.hostname}</code>
              </p>
              <p>
                The destination hostname also needs an A or AAAA record pointing to your Kaarya mail
                server. Open incoming TCP port 25 on that server.{" "}
                <strong>Never replace your company’s main email MX record.</strong> Use a dedicated
                subdomain so normal staff email keeps working.
              </p>
            </section>
          ) : null}
          {!setup?.receiver.enabled || !setup.receiver.hostname || !setup.receiver.ready ? (
            <section className="leave-email-guide" role="status">
              <h3>Mail receiver needs to be started</h3>
              <p>
                Ask your Kaarya server administrator to set LEAVE_EMAIL_SMTP_PORT and
                LEAVE_EMAIL_SMTP_HOSTNAME, then restart the API. In production, they must also set
                the TLS certificate and key file paths. You can save this address now, but emails
                cannot arrive until the receiver is running. If those settings are already present,
                check the API logs for a listener error.
              </p>
            </section>
          ) : setup.receiver.port !== 25 ? (
            <p className="leave-email-guide" role="status">
              Receiver port {setup.receiver.port} is for local testing. Public email delivery needs
              TCP port 25 on the mail server.
            </p>
          ) : null}
          <section className="leave-email-guide" aria-label="Example leave email">
            <h3>Example for employees</h3>
            <p>
              Subject: <code>Leave request</code>
              <br />
              Body: <code>Leave type: Casual Leave</code>
              <br />
              <code>Dates: 01/12/2026 to 03/12/2026</code>
            </p>
            <p>
              “Today” and “tomorrow” also work. Without a type, Kaarya uses Sick Leave. The
              employee’s nonworking days are skipped. If balance runs out, remaining working days
              become unpaid leave and leave administrators are notified.
            </p>
          </section>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </AdminModal>
  );
}
