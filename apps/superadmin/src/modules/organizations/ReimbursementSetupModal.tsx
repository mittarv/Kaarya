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
};

export default function ReimbursementSetupModal({ value, onChange, onClose }: Props) {
  const update = (patch: Partial<ReimbursementSetup>) => onChange({ ...value, ...patch });

  return (
    <AdminModal
      title="Set up Reimbursements"
      subtitle="Choose where this entity will manage and receive employee reimbursement claims."
      onClose={onClose}
      size="md"
      footer={
        <Button type="button" className="admin-btn-primary" onClick={onClose}>
          Done
        </Button>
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
            Claims come from your provider; employees view synced claims in Kaarya.
          </span>
        </button>
      </div>

      {value.source === "external" ? (
        <div className="reimbursement-setup-fields">
          <label className="admin-field">
            <span>Provider name</span>
            <input
              value={value.provider}
              onChange={(event) => update({ provider: event.target.value })}
              placeholder="e.g. Acme Expenses"
            />
          </label>
          <label className="admin-field">
            <span>Claims API URL</span>
            <input
              type="url"
              value={value.apiUrl}
              onChange={(event) => update({ apiUrl: event.target.value })}
              placeholder="https://provider.example/api/claims"
            />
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
            The API must return the documented JSON contract. Kaarya encrypts the token at rest.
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
