import { useState } from "react";
import FieldLabel from "./FieldLabel";
import FormModal from "./FormModal";

export type ExitBlocker = { label: string; detail: string };

export const blockerItems = (message: string): ExitBlocker[] | null => {
  const prefix = "Cannot close exit case due to organizational blockers:";
  if (!message.startsWith(prefix)) return null;
  const items = message
    .slice(prefix.length)
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
  if (!items.length) return null;
  return items.map((item) => {
    const separator = item.indexOf(": ");
    return separator === -1
      ? { label: "", detail: item }
      : { label: item.slice(0, separator), detail: item.slice(separator + 2) };
  });
};

export function ExitBlockerList({ items }: { items: ExitBlocker[] }) {
  return (
    <ul className="exit-blocker-list">
      {items.map(({ label, detail }) => (
        <li key={`${label}:${detail}`}>
          {label && <strong>{label}</strong>}
          <span>{detail}</span>
        </li>
      ))}
    </ul>
  );
}

export default function ImmediateOffboardDialog({
  employeeName,
  lastWorkingDay,
  stages,
  onClose,
  onConfirm,
}: {
  employeeName: string;
  lastWorkingDay: string;
  stages?: string[];
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blockers = blockerItems(error);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not offboard the employee.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      title="Offboard employee immediately?"
      description="This marks the employee as exited and records a closed exit case."
      className="immediate-offboard-dialog offboarding-flow"
      portal
      busy={busy}
      submitLabel="Offboard Immediately"
      submitDanger
      submitDisabled={!reason.trim()}
      onClose={onClose}
      onSubmit={submit}
    >
      <div className="immediate-offboard-summary">
        <dl>
          <dt>Employee</dt>
          <dd>{employeeName}</dd>
          <dt>Last working day</dt>
          <dd>{lastWorkingDay}</dd>
        </dl>
        {stages && stages.length > 0 ? <p>Stages to skip: {stages.join(", ")}.</p> : null}
      </div>
      <label className="immediate-offboard-reason">
        <FieldLabel required>Reason for immediate offboarding</FieldLabel>
        <textarea
          autoFocus
          required
          maxLength={500}
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {error ? (
        <div className="immediate-offboard-error" role="alert">
          {blockers ? (
            <>
              <strong>Resolve these items before offboarding</strong>
              <ExitBlockerList items={blockers} />
            </>
          ) : (
            <p>{error}</p>
          )}
        </div>
      ) : null}
    </FormModal>
  );
}
