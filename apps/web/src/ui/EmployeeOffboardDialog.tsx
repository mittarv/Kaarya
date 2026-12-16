import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, ClipboardList, LogOut } from "lucide-react";
import { api } from "../lib/api";
import FormModal from "./FormModal";
import ImmediateOffboardDialog from "./ImmediateOffboardDialog";

export default function EmployeeOffboardDialog({
  employee,
  canOffboardImmediately,
  onClose,
  onOpenCase,
  onOffboarded,
}: {
  employee: { membershipId: string; name: string };
  canOffboardImmediately: boolean;
  onClose: () => void;
  onOpenCase: () => void;
  onOffboarded: (caseId: string, message: string) => void;
}) {
  const [immediate, setImmediate] = useState(false);
  const choicesRef = useRef<HTMLDivElement>(null);
  const choiceId = useId();

  useEffect(() => {
    if (!immediate) choicesRef.current?.focus({ preventScroll: true });
  }, [immediate]);

  if (immediate && canOffboardImmediately) {
    return (
      <ImmediateOffboardDialog
        employeeName={employee.name}
        lastWorkingDay="Today"
        onClose={() => setImmediate(false)}
        onConfirm={async (reason) => {
          const result = await api<{ success: true; message: string; data: { id: string } }>(
            "/api/org/exit/cases/offboarding/" +
              encodeURIComponent(employee.membershipId) +
              "/immediate",
            { method: "POST", body: JSON.stringify({ reason }) },
          );
          onOffboarded(result.data.id, result.message);
        }}
      />
    );
  }

  return (
    <FormModal
      open
      portal
      className="employee-offboard-choice offboarding-flow"
      title="Offboard employee"
      description={"Choose how to offboard " + employee.name + "."}
      hideSubmit
      onClose={onClose}
      onSubmit={onOpenCase}
    >
      <div className="employee-offboard-options" ref={choicesRef} tabIndex={-1}>
        <button
          type="submit"
          className="employee-offboard-option"
          aria-labelledby={choiceId + "-case"}
          aria-describedby={choiceId + "-case-description"}
        >
          <span className="employee-offboard-option-icon" aria-hidden="true">
            <ClipboardList size={20} />
          </span>
          <span className="employee-offboard-option-copy">
            <strong id={choiceId + "-case"}>Open Exit Case</strong>
            <span id={choiceId + "-case-description"}>
              Start the standard process with notice, clearance, and settlement.
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        {canOffboardImmediately ? (
          <button
            type="button"
            className="employee-offboard-option is-danger"
            aria-labelledby={choiceId + "-immediate"}
            aria-describedby={choiceId + "-immediate-description"}
            onClick={() => setImmediate(true)}
          >
            <span className="employee-offboard-option-icon" aria-hidden="true">
              <LogOut size={20} />
            </span>
            <span className="employee-offboard-option-copy">
              <strong id={choiceId + "-immediate"}>Offboard Immediately</strong>
              <span id={choiceId + "-immediate-description"}>
                Skip the remaining steps and mark the employee as exited today.
              </span>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </FormModal>
  );
}
