import { useEffect, useState } from "react";
import { useAppSnackbar } from "@hrms/snackbar";
import { api } from "../../lib/api";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type SetupValue = {
  aliasAddress: string;
  host: string;
  port: number;
  username: string;
  password: string;
};

const emptySetup: SetupValue = {
  aliasAddress: "",
  host: "",
  port: 993,
  username: "",
  password: "",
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
  const [value, setValue] = useState(emptySetup);
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<{
      success: true;
      data: {
        configured: boolean;
        aliasAddress?: string;
        imapHost?: string;
        imapPort?: number;
        imapUsername?: string;
        isPasswordConfigured?: boolean;
      };
    }>(`/api/platform/organizations/${organizationId}/leave-by-email/setup`)
      .then(({ data }) => {
        if (!active) return;
        setValue({
          aliasAddress: data.aliasAddress ?? "",
          host: data.imapHost ?? "",
          port: data.imapPort ?? 993,
          username: data.imapUsername ?? "",
          password: "",
        });
        setPasswordConfigured(Boolean(data.isPasswordConfigured));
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

  const update = (patch: Partial<SetupValue>) => setValue((current) => ({ ...current, ...patch }));

  const submit = async () => {
    setError("");
    if (!value.aliasAddress.trim() || !value.host.trim() || !value.username.trim()) {
      setError("Fill in the leave email address, mail server, and inbox login email.");
      return;
    }
    if (!passwordConfigured && !value.password) {
      setError("Enter the inbox password.");
      return;
    }
    setSaving(true);
    try {
      await api(`/api/platform/organizations/${organizationId}/leave-by-email/setup`, {
        method: "PUT",
        body: JSON.stringify({ ...value, aliasAddress: value.aliasAddress.trim() }),
      });
      onSaved();
    } catch (cause) {
      showError(
        "Could not save mailbox settings",
        cause instanceof Error ? cause.message : undefined,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      title="Set up Leave by email"
      subtitle={`Tell Kaarya which inbox to watch for ${organizationName}.`}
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
            {saving ? "Checking inbox…" : "Check inbox & save"}
          </Button>
        </>
      }
    >
      {loading ? <p>Loading mailbox settings…</p> : null}
      <div className="reimbursement-setup-fields leave-email-setup">
        <section className="leave-email-guide" aria-labelledby="leave-email-guide-title">
          <h3 id="leave-email-guide-title">Simple steps (you or your IT person)</h3>
          <ol className="leave-email-guide-steps">
            <li>
              <strong>1. Pick a leave email address</strong>
              <span>
                Choose an address staff will write to — for example{" "}
                <code>leave@yourcompany.com</code>. This can be a new address or one you already
                use. Kaarya cannot create this for you; ask your email / IT admin if you need one.
              </span>
            </li>
            <li>
              <strong>2. Make sure mail lands in a real inbox</strong>
              <span>
                That leave address must deliver into an inbox you can log into (same address, or
                forwarded into another mailbox). You will need that inbox’s email and password for
                the fields below.
              </span>
            </li>
            <li>
              <strong>3. Allow Kaarya to read that inbox (this is “IMAP”)</strong>
              <span>
                IMAP is simply the standard way apps safely read email from an inbox — like giving
                Kaarya permission to check for new mail. Ask IT to turn on IMAP for that mailbox,
                then ask them for the <em>mail server name</em> (often <code>imap.gmail.com</code>{" "}
                for Google, or <code>outlook.office365.com</code> for Microsoft). Leave the port as{" "}
                <code>993</code> unless they tell you otherwise.
              </span>
            </li>
            <li>
              <strong>4. Leave type is picked from the email</strong>
              <span>
                Tell employees to send from their Kaarya work email to the leave inbox. Use a
                subject such as “Leave request” and put “Leave type: Casual Leave” and “Dates:
                01/12/2026 to 10/12/2026” in the message. They can write “Dates: today” or “Dates:
                tomorrow” instead. Kaarya checks the sender, uses the named active type, and skips
                the employee’s weekly offs and entity holidays. If no type is named, it uses Sick
                Leave; create an active Sick Leave type first. When a balance runs out, remaining
                working days become unpaid leave and leave/attendance administrators receive an
                email.
              </span>
            </li>
          </ol>
          <div className="leave-email-guide-aside">
            <p>
              <strong>After you save:</strong> when an active employee emails the leave address from
              their Kaarya work email and mentions dates, Kaarya creates a request using the leave
              type they named, or Sick Leave when none is named. The employee’s assigned shift
              decides which weekdays count. Leave auto-approval decides whether the request is
              approved right away or waits for a manager.
            </p>
            <p>
              <strong>Not technical?</strong> Send steps 1–3 to IT, then fill this form with the
              values they give you.
            </p>
          </div>
        </section>

        <label className="admin-field is-required">
          <span>Leave email address (what staff write to)</span>
          <input
            type="email"
            value={value.aliasAddress}
            onChange={(event) => update({ aliasAddress: event.target.value })}
            placeholder="leave@yourcompany.com"
            autoComplete="off"
          />
          <small>
            Example: leave@yourcompany.com — this is the address you tell employees to use.
          </small>
        </label>
        <label className="admin-field is-required">
          <span>Mail server name (IMAP host)</span>
          <input
            value={value.host}
            onChange={(event) => update({ host: event.target.value })}
            placeholder="imap.gmail.com"
            autoComplete="off"
          />
          <small>
            Ask IT for this. It is the server name that lets Kaarya read the inbox — not a website
            link. Google is usually <code>imap.gmail.com</code>; Microsoft is usually{" "}
            <code>outlook.office365.com</code>.
          </small>
        </label>
        <label className="admin-field is-required">
          <span>Inbox login email</span>
          <input
            value={value.username}
            onChange={(event) => update({ username: event.target.value })}
            placeholder="leave@yourcompany.com"
            autoComplete="username"
          />
          <small>The email address used to sign in to the inbox that receives leave mail.</small>
        </label>
        <label className={`admin-field${passwordConfigured ? "" : " is-required"}`}>
          <span>
            Inbox password {passwordConfigured ? "(leave blank to keep the current one)" : ""}
          </span>
          <input
            type="password"
            value={value.password}
            onChange={(event) => update({ password: event.target.value })}
            autoComplete="new-password"
          />
          <small>
            The password for that inbox. Some providers need an “app password” instead of the normal
            login password — IT can create one. Kaarya stores it encrypted and never shows it again.
          </small>
        </label>
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </AdminModal>
  );
}
