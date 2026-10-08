import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Banknote, CalendarDays, Receipt, Timer, UserPlus, X } from "lucide-react";
import Button from "./Button";

type Props = {
  /** Leave the employee screen. Closing the prompt goes back to the dashboard. */
  onDismiss?: () => void;
  /** Open Management → People so the admin can be onboarded there. */
  onOnboard?: () => void;
};

const benefits = [
  { icon: Timer, label: "Attendance & Leave" },
  { icon: CalendarDays, label: "Holiday Calendar" },
  { icon: Banknote, label: "My Compensation" },
  { icon: Receipt, label: "My Reimbursement" },
];

export default function OnboardAsEmployee({ onDismiss, onOnboard }: Props) {
  const [promptOpen, setPromptOpen] = useState(true);

  const dismiss = () => {
    setPromptOpen(false);
    onDismiss?.();
  };

  useEffect(() => {
    if (!promptOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPromptOpen(false);
        onDismiss?.();
      }
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [promptOpen, onDismiss]);

  if (!promptOpen) return null;

  return createPortal(
    <div className="guide-overlay onboard-overlay" role="presentation" onClick={dismiss}>
      <div
        className="onboard-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboard-dialog-title"
        aria-describedby="onboard-dialog-copy"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="guide-modal-close onboard-dialog-close"
          aria-label="Close"
          onClick={dismiss}
        >
          <X size={16} />
        </button>
        <div className="onboard-dialog-mark" aria-hidden="true">
          <UserPlus size={26} />
        </div>
        <h2 id="onboard-dialog-title">Onboard as an employee</h2>
        <p id="onboard-dialog-copy">
          You are the entity admin. Onboard as an employee to use attendance, leave, compensation,
          and reimbursement.
        </p>
        <ul className="onboard-dialog-benefits">
          {benefits.map((item) => (
            <li key={item.label}>
              <item.icon size={15} aria-hidden="true" />
              {item.label}
            </li>
          ))}
        </ul>
        <Button
          type="button"
          onClick={() => {
            setPromptOpen(false);
            onOnboard?.();
          }}
        >
          Onboard as an employee
        </Button>
      </div>
    </div>,
    document.body,
  );
}
