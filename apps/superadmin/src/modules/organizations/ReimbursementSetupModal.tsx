import { useState } from "react";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

export type ReimbursementSetup = {
  source: "in_house" | "external";
  provider: string;
  apiUrl: string;
  apiToken: string;
};

type Props = {
  value: ReimbursementSetup;
  onChange: (value: ReimbursementSetup) => void;
  onClose: () => void;
  /** Shown when external is selected — open-source provider contract. */
  formatDocsHref?: string;
};

const isValidHttpsUrl = (raw: string) => {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
};

export default function ReimbursementSetupModal({
  value,
  onChange,
  onClose,
  formatDocsHref = "https://github.com/mittarv/hrms/blob/dev/docs/integrations/external-reimbursements.md",
}: Props) {
  const [attempted, setAttempted] = useState(false);
  const update = (patch: Partial<ReimbursementSetup>) => onChange({ ...value, ...patch });

  const externalInvalid =
    value.source === "external" &&
    (!value.provider.trim() || !isValidHttpsUrl(value.apiUrl.trim()));

  const finish = () => {
    setAttempted(true);
    if (externalInvalid) return;
    onClose();
  };

  return (
    <AdminModal
      title="Set up Reimbursements"
      subtitle="Choose where this entity will manage and receive employee reimbursement claims."
      onClose={onClose}
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" className="admin-btn-primary" onClick={finish}>
            Done
          </Button>
        </>
      }
    >
      <div
        className="reimbursement-setup-options"
        role="radiogroup"
        aria-label="Reimbursement source"
      >
        <button
          type="button"
          role="radio"
          aria-checked={value.source === "in_house"}
          className={`reimbursement-setup-option${value.source === "in_house" ? " is-selected" : ""}`}
          onClick={() => update({ source: "in_house" })}
        >
          <span className="reimbursement-setup-option-title">In-house</span>
          <span className="reimbursement-setup-option-copy">
            Employees submit claims in Kaarya; your team reviews them here.
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value.source === "external"}
          className={`reimbursement-setup-option${value.source === "external" ? " is-selected" : ""}`}
          onClick={() => update({ source: "external" })}
        >
          <span className="reimbursement-setup-option-title">External provider</span>
          <span className="reimbursement-setup-option-copy">
            Claims come from your provider; employees view synced claims in Kaarya (read-only).
          </span>
        </button>
      </div>

      {value.source === "external" ? (
        <div className="reimbursement-setup-fields">
          <label
            className={`admin-field${attempted && !value.provider.trim() ? " is-invalid" : ""}`}
          >
            <span>Provider name</span>
            <input
              value={value.provider}
              onChange={(event) => update({ provider: event.target.value })}
              placeholder="e.g. Acme Expenses"
              autoComplete="off"
            />
            {attempted && !value.provider.trim() ? (
              <small className="field-error">Provider name is required.</small>
            ) : null}
          </label>
          <label
            className={`admin-field${attempted && !isValidHttpsUrl(value.apiUrl.trim()) ? " is-invalid" : ""}`}
          >
            <span>Claims API URL</span>
            <input
              type="url"
              value={value.apiUrl}
              onChange={(event) => update({ apiUrl: event.target.value })}
              placeholder="https://provider.example/api/claims"
              autoComplete="off"
            />
            {attempted && !isValidHttpsUrl(value.apiUrl.trim()) ? (
              <small className="field-error">Enter a valid HTTPS URL without credentials.</small>
            ) : null}
          </label>
          <label className="admin-field">
            <span>
              Bearer token <span className="reimbursement-setup-optional">Optional</span>
            </span>
            <input
              type="password"
              autoComplete="new-password"
              value={value.apiToken}
              onChange={(event) => update({ apiToken: event.target.value })}
            />
          </label>
          <p className="reimbursement-setup-help">
            The API must return the documented JSON contract (match employees by{" "}
            <code>employeeEmail</code>). Kaarya encrypts the token at rest.{" "}
            <a href={formatDocsHref} target="_blank" rel="noreferrer">
              Open supported format
            </a>
          </p>
        </div>
      ) : (
        <p className="reimbursement-setup-help">
          Employees will submit claims in Kaarya and your team will review them here.
        </p>
      )}
    </AdminModal>
  );
}
