import { useEffect, useState } from "react";
import { useAppSnackbar } from "@hrms/snackbar";
import { api } from "../../lib/api";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type LeaveType = { id: string; name: string };
type SetupValue = {
  aliasAddress: string;
  host: string;
  port: number;
  username: string;
  password: string;
  defaultLeaveTypeId: string;
};

const emptySetup: SetupValue = {
  aliasAddress: "",
  host: "",
  port: 993,
  username: "",
  password: "",
  defaultLeaveTypeId: "",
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
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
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
        defaultLeaveTypeId?: string;
        leaveTypes: LeaveType[];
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
          defaultLeaveTypeId: data.defaultLeaveTypeId ?? "",
        });
        setPasswordConfigured(Boolean(data.isPasswordConfigured));
        setLeaveTypes(data.leaveTypes);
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
      setError("Enter the alias address, IMAP host, and mailbox username.");
      return;
    }
    if (!value.defaultLeaveTypeId) {
      setError("Choose the leave type email requests should use.");
      return;
    }
    if (!passwordConfigured && !value.password) {
      setError("Enter the mailbox password.");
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
      subtitle={`Configure the mailbox Kaarya will monitor for ${organizationName}.`}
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
            disabled={loading || saving || leaveTypes.length === 0}
          >
            {saving ? "Connecting…" : "Test connection & save"}
          </Button>
        </>
      }
    >
      {loading ? <p>Loading entity leave types…</p> : null}
      <div className="reimbursement-setup-fields">
        <div className="entity-modules-subtitle">
          <strong>Before you save</strong>
          <ul>
            <li>Create this alias and forward its messages into the mailbox below.</li>
            <li>Enable secure IMAP access on port 993 for that mailbox.</li>
            <li>Kaarya matches the sender&apos;s email to an active employee.</li>
          </ul>
        </div>
        <label className="admin-field">
          <span>Leave request alias email</span>
          <input
            type="email"
            value={value.aliasAddress}
            onChange={(event) => update({ aliasAddress: event.target.value })}
            placeholder="leave@company.com"
            autoComplete="off"
          />
          <small>Employees send their out-of-office leave emails to this address.</small>
        </label>
        <label className="admin-field">
          <span>IMAP server</span>
          <input
            value={value.host}
            onChange={(event) => update({ host: event.target.value })}
            placeholder="imap.company.com"
            autoComplete="off"
          />
        </label>
        <label className="admin-field">
          <span>Mailbox username</span>
          <input
            value={value.username}
            onChange={(event) => update({ username: event.target.value })}
            autoComplete="username"
          />
        </label>
        <label className="admin-field">
          <span>Mailbox password {passwordConfigured ? "(leave blank to keep current)" : ""}</span>
          <input
            type="password"
            value={value.password}
            onChange={(event) => update({ password: event.target.value })}
            autoComplete="new-password"
          />
          <small>Encrypted before storage. Kaarya never displays the saved password.</small>
        </label>
        <label className="admin-field">
          <span>Default leave type</span>
          <select
            value={value.defaultLeaveTypeId}
            onChange={(event) => update({ defaultLeaveTypeId: event.target.value })}
          >
            <option value="">Choose a leave type</option>
            {leaveTypes.map((leaveType) => (
              <option key={leaveType.id} value={leaveType.id}>
                {leaveType.name}
              </option>
            ))}
          </select>
          {leaveTypes.length === 0 ? (
            <small>
              Create an active leave type for this entity before setting up email leave.
            </small>
          ) : null}
        </label>
        {error ? <p className="field-error">{error}</p> : null}
      </div>
    </AdminModal>
  );
}
