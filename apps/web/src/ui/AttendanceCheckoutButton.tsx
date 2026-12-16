import { useId, useRef, useState } from "react";
import { LogOut } from "lucide-react";
import { BIOMETRIC_CHECKOUT_REQUIRED } from "../lib/attendance-time";

export default function AttendanceCheckoutButton({
  biometricOnly,
  busy,
  disabled = false,
  className,
  onCheckOut,
}: {
  biometricOnly: boolean;
  busy: boolean;
  disabled?: boolean;
  className: string;
  onCheckOut: () => void;
}) {
  const tipId = useId();
  const tooltip = useRef<HTMLSpanElement>(null);
  const [dismissed, setDismissed] = useState(false);

  const alignTooltip = (button: HTMLButtonElement) => {
    if (!tooltip.current) return;
    const right = button.getBoundingClientRect().right;
    const shift = Math.max(0, tooltip.current.offsetWidth - right + 8);
    tooltip.current.style.translate = shift + "px";
  };

  return (
    <button
      type="button"
      className={biometricOnly ? className + " attendance-biometric-checkout" : className}
      disabled={!biometricOnly && (busy || disabled)}
      aria-disabled={biometricOnly || undefined}
      aria-label={biometricOnly ? "Check Out" : undefined}
      aria-describedby={biometricOnly ? tipId : undefined}
      onClick={biometricOnly ? undefined : onCheckOut}
      onPointerEnter={biometricOnly ? (event) => alignTooltip(event.currentTarget) : undefined}
      onFocus={biometricOnly ? (event) => alignTooltip(event.currentTarget) : undefined}
      onKeyDown={
        biometricOnly
          ? (event) => {
              if (event.key === "Escape" && !dismissed) {
                event.stopPropagation();
                setDismissed(true);
              }
            }
          : undefined
      }
      onBlur={biometricOnly ? () => setDismissed(false) : undefined}
      onMouseLeave={biometricOnly ? () => setDismissed(false) : undefined}
    >
      <LogOut size={16} aria-hidden />
      <span>{busy && !biometricOnly ? "Saving…" : "Check Out"}</span>
      {biometricOnly ? (
        <span
          ref={tooltip}
          id={tipId}
          className="attendance-checkout-tooltip"
          role="tooltip"
          hidden={dismissed}
        >
          {BIOMETRIC_CHECKOUT_REQUIRED}
        </span>
      ) : null}
    </button>
  );
}
