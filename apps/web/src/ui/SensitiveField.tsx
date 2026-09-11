import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import FormModal from "./FormModal";
import { nextMaskedOriginal, sensitiveVisibleValue } from "./sensitive-field-display";

type Props = {
  fieldKey: string;
  label: string;
  value: string;
  masked: boolean;
  userId: string;
  canReveal: boolean;
  revealRequiresReason?: boolean;
  disabled?: boolean;
  revealPath?: string;
  emptyLabel?: string;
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
  userId,
  canReveal,
  revealRequiresReason = false,
  disabled = false,
  revealPath,
  emptyLabel = "",
  onRevealed,
  onHidden,
  children,
  compact = false,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [revealed, setRevealed] = useState(false);
  const [plainValue, setPlainValue] = useState<string | null>(null);
  const [maskedOriginal, setMaskedOriginal] = useState(value);
  const [busy, setBusy] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");

  useEffect(() => {
    setRevealed(false);
    setPlainValue(null);
    setMaskedOriginal(value);
    setReasonOpen(false);
    setReason("");
    setReasonError("");
  }, [userId, fieldKey]);

  useEffect(() => {
    setMaskedOriginal((current) =>
      nextMaskedOriginal({
        masked,
        revealed,
        value,
        plainValue,
        current,
      }),
    );
  }, [masked, value, revealed, plainValue]);

  const isLocked = masked && !revealed;
  const editable = !disabled && !isLocked;
  const visibleValue = sensitiveVisibleValue({
    masked,
    revealed,
    value,
    maskedOriginal,
    plainValue,
  });

  const revealWithReason = async (nextReason?: string) => {
    if (!canReveal || busy) {
      return;
    }
    setBusy(true);
    try {
      const body = await api<{
        success: true;
        message: string;
        data: { fieldKey: string; value: string | null; salaryGradeId?: string | null };
      }>(revealPath || `/api/org/employees/${userId}/reveal-field`, {
        method: "POST",
        body: JSON.stringify({ fieldKey, reason: nextReason }),
      });
      const next = body.data.value ?? "";
      setPlainValue(next);
      setRevealed(true);
      onRevealed?.(next, { salaryGradeId: body.data.salaryGradeId });
      showSuccess(body.message || "Field revealed.");
      setReasonOpen(false);
      setReason("");
      setReasonError("");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not reveal field.");
    } finally {
      setBusy(false);
    }
  };

  const requestReveal = () => {
    if (!canReveal || busy) {
      return;
    }
    if (revealRequiresReason) {
      setReason("");
      setReasonError("");
      setReasonOpen(true);
      return;
    }
    void revealWithReason();
  };

  const submitReason = async () => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setReasonError("A reason is required to reveal this field.");
      return;
    }
    await revealWithReason(trimmed);
  };

  const hideValue = () => {
    setRevealed(false);
    onHidden?.();
  };

  const actionButtons =
    isLocked && canReveal ? (
      <button
        type="button"
        className="sensitive-reveal-btn"
        aria-label="Reveal field"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          requestReveal();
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
        aria-label="Hide field"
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

  const reasonModal = (
    <FormModal
      open={reasonOpen}
      title={`Reveal ${label}`}
      description="Enter a reason for this reveal. It is recorded in the activity log."
      busy={busy}
      submitLabel="Reveal"
      onClose={() => {
        if (!busy) {
          setReasonOpen(false);
          setReasonError("");
        }
      }}
      onSubmit={submitReason}
    >
      <label>
        Reason
        <input
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            if (reasonError) setReasonError("");
          }}
          placeholder="Why do you need to see this field?"
          autoFocus
          required
        />
      </label>
      {reasonError ? <p className="field-error">{reasonError}</p> : null}
    </FormModal>
  );

  if (compact) {
    return (
      <>
        <span className="sensitive-field-compact">
          <span>{visibleValue || emptyLabel || "—"}</span>
          {actionButtons}
        </span>
        {reasonModal}
      </>
    );
  }

  if (children) {
    return (
      <>
        <label className="sensitive-field-wrap">
          <span className="sensitive-field-label">{label}</span>
          <div className="sensitive-field-row">
            <div className="sensitive-field-input">{children(visibleValue, editable)}</div>
            {actionButtons}
          </div>
        </label>
        {reasonModal}
      </>
    );
  }

  return (
    <>
      <label className="sensitive-field-wrap">
        <span className="sensitive-field-label">{label}</span>
        <div className="sensitive-field-row">
          <input
            className="sensitive-field-input"
            value={visibleValue}
            disabled={!editable}
            readOnly={isLocked}
            aria-label={label}
          />
          {actionButtons}
        </div>
      </label>
      {reasonModal}
    </>
  );
}

export const fieldIsMasked = (maskedFields: string[] | undefined, key: string) =>
  Boolean(maskedFields?.includes(key));

export const fieldRequiresRevealReason = (
  revealRequiresReasonFields: string[] | undefined,
  key: string,
) => Boolean(revealRequiresReasonFields?.includes(key));
