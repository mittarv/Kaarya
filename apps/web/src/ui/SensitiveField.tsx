import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";

const shownValue = (locked: boolean, revealed: boolean, displayValue: string, value: string) =>
  locked || revealed ? displayValue : value;

type Props = {
  fieldKey: string;
  label: string;
  value: string;
  masked: boolean;
  revealRequiresReason?: boolean;
  userId: string;
  canReveal: boolean;
  disabled?: boolean;
  onRevealed?: (value: string, extra?: { salaryGradeId?: string | null }) => void;
  onHidden?: () => void;
  children?: (value: string, editable: boolean) => ReactNode;
  compact?: boolean;
};

export default function SensitiveField({
  fieldKey,
  label,
  value,
  masked,
  revealRequiresReason = false,
  userId,
  canReveal,
  disabled = false,
  onRevealed,
  onHidden,
  children,
  compact = false,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [revealed, setRevealed] = useState(false);
  const [displayValue, setDisplayValue] = useState(value);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!revealed) {
      setDisplayValue(value);
    }
  }, [value, revealed]);

  const isLocked = masked && !revealed;
  const editable = !disabled && !isLocked;

  const applyReveal = async (nextReason?: string) => {
    setBusy(true);
    try {
      const body = await api<{
        success: true;
        message: string;
        data: { fieldKey: string; value: string | null; salaryGradeId?: string | null };
      }>(`/api/org/employees/${userId}/reveal-field`, {
        method: "POST",
        body: JSON.stringify({
          fieldKey,
          ...(nextReason?.trim() ? { reason: nextReason.trim() } : {}),
        }),
      });
      const next = body.data.value ?? "";
      setDisplayValue(next);
      setRevealed(true);
      setReasonOpen(false);
      setReason("");
      onRevealed?.(next, { salaryGradeId: body.data.salaryGradeId });
      showSuccess(body.message || "Field revealed.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not reveal field.");
    } finally {
      setBusy(false);
    }
  };

  const hideValue = () => {
    setRevealed(false);
    setDisplayValue(value);
    onHidden?.();
  };

  const startReveal = () => {
    if (!canReveal) {
      return;
    }
    if (revealRequiresReason) {
      setReasonOpen(true);
      return;
    }
    void applyReveal();
  };

  const actionButtons =
    isLocked && canReveal ? (
      <button
        type="button"
        className="sensitive-reveal-btn"
        aria-label="Reveal"
        title="Reveal"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          startReveal();
        }}
        disabled={busy}
      >
        {busy ? (
          <Loader2 size={14} className="icon-spin" aria-hidden />
        ) : (
          <Eye size={14} aria-hidden />
        )}
      </button>
    ) : revealed && masked ? (
      <button
        type="button"
        className="sensitive-reveal-btn"
        aria-label="Hide"
        title="Hide"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          hideValue();
        }}
        disabled={busy}
      >
        <EyeOff size={14} aria-hidden />
      </button>
    ) : null;

  if (compact) {
    return (
      <span className="sensitive-field-compact">
        <span>{shownValue(isLocked, revealed, displayValue, value) || "—"}</span>
        {actionButtons}
        {reasonOpen ? (
          <RevealReasonForm
            reason={reason}
            busy={busy}
            onReasonChange={setReason}
            onCancel={() => {
              setReasonOpen(false);
              setReason("");
            }}
            onConfirm={() => void applyReveal(reason)}
          />
        ) : null}
      </span>
    );
  }

  if (children) {
    return (
      <label className="sensitive-field-wrap">
        <span className="sensitive-field-label">{label}</span>
        <div className="sensitive-field-row">
          <div className="sensitive-field-input">
            {children(shownValue(isLocked, revealed, displayValue, value), editable)}
          </div>
          {actionButtons}
        </div>
        {reasonOpen ? (
          <RevealReasonForm
            reason={reason}
            busy={busy}
            onReasonChange={setReason}
            onCancel={() => {
              setReasonOpen(false);
              setReason("");
            }}
            onConfirm={() => void applyReveal(reason)}
          />
        ) : null}
      </label>
    );
  }

  return (
    <label className="sensitive-field-wrap">
      <span className="sensitive-field-label">{label}</span>
      <div className="sensitive-field-row">
        <input
          className="sensitive-field-input"
          value={shownValue(isLocked, revealed, displayValue, value)}
          disabled={!editable}
          readOnly={isLocked}
          aria-label={label}
        />
        {actionButtons}
      </div>
      {reasonOpen ? (
        <RevealReasonForm
          reason={reason}
          busy={busy}
          onReasonChange={setReason}
          onCancel={() => {
            setReasonOpen(false);
            setReason("");
          }}
          onConfirm={() => void applyReveal(reason)}
        />
      ) : null}
    </label>
  );
}

function RevealReasonForm({
  reason,
  busy,
  onReasonChange,
  onCancel,
  onConfirm,
}: {
  reason: string;
  busy: boolean;
  onReasonChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="sensitive-reveal-reason">
      <label>
        Reason for reveal
        <textarea
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          rows={2}
          placeholder="Why do you need to view this field?"
          required
        />
      </label>
      <div className="row-actions">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" onClick={onConfirm} disabled={busy || !reason.trim()}>
          {busy ? "Revealing…" : "Confirm reveal"}
        </Button>
      </div>
    </div>
  );
}

export const fieldIsMasked = (maskedFields: string[] | undefined, key: string) =>
  Boolean(maskedFields?.includes(key));
