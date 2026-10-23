import { Eye, EyeOff } from "lucide-react";
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { nextMaskedOriginal, sensitiveVisibleValue } from "./sensitive-field-display";
import TypingLoader from "./TypingLoader";

type Props = {
  fieldKey: string;
  label: string;
  value: string;
  masked: boolean;
  userId: string;
  canReveal: boolean;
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
  disabled = false,
  revealPath,
  emptyLabel = "",
  onRevealed,
  onHidden,
  children,
  compact = false,
}: Props) {
  const inputId = `sensitive-field-${useId()}`;
  const { showError, showSuccess } = useAppSnackbar();
  const [revealed, setRevealed] = useState(false);
  const [plainValue, setPlainValue] = useState<string | null>(null);
  const [maskedOriginal, setMaskedOriginal] = useState(value);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRevealed(false);
    setPlainValue(null);
    setMaskedOriginal(value);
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

  const requestReveal = async () => {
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
        body: JSON.stringify({ fieldKey }),
      });
      const next = body.data.value ?? "";
      setPlainValue(next);
      setRevealed(true);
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
          void requestReveal();
        }}
        disabled={busy}
      >
        {busy ? <TypingLoader size="sm" /> : <Eye size={14} aria-hidden />}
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

  const childControl = children?.(visibleValue, editable);
  const labelledChildControl =
    isValidElement(childControl) && childControl.type === "input"
      ? cloneElement(childControl as ReactElement<{ id?: string; "aria-label"?: string }>, {
          id: inputId,
          "aria-label": label,
        })
      : childControl;

  if (compact) {
    return (
      <span className="sensitive-field-compact">
        <span>{visibleValue || emptyLabel || "—"}</span>
        {actionButtons}
      </span>
    );
  }

  if (children) {
    return (
      <div className="sensitive-field-wrap">
        <label className="sensitive-field-label" htmlFor={inputId}>
          {label}
        </label>
        <div className={`sensitive-field-row${actionButtons ? " has-reveal" : ""}`}>
          <div className="sensitive-field-input">{labelledChildControl}</div>
          {actionButtons}
        </div>
      </div>
    );
  }

  return (
    <div className="sensitive-field-wrap">
      <label className="sensitive-field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className={`sensitive-field-row${actionButtons ? " has-reveal" : ""}`}>
        <input
          id={inputId}
          className="sensitive-field-input"
          value={visibleValue}
          disabled={!editable}
          readOnly={isLocked}
          aria-label={label}
        />
        {actionButtons}
      </div>
    </div>
  );
}

export const fieldIsMasked = (maskedFields: string[] | undefined, key: string) =>
  Boolean(maskedFields?.includes(key));
