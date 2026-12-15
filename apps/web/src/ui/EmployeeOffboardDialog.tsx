import { useEffect, useRef, useState } from "react";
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
  const choicesRef = useRef<HTMLDListElement>(null);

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
      submitLabel="Open Exit Case"
      extraActions={
        canOffboardImmediately ? (
          <button
            type="button"
            className="btn-secondary is-danger"
            onClick={() => setImmediate(true)}
          >
            Offboard Immediately
          </button>
        ) : null
      }
      onClose={onClose}
      onSubmit={onOpenCase}
    >
      <dl className="employee-offboard-options" ref={choicesRef} tabIndex={-1}>
        <div>
          <dt>Open Exit Case</dt>
          <dd>Start the standard offboarding process with notice, clearance, and settlement.</dd>
        </div>
        {canOffboardImmediately ? (
          <div>
            <dt>Offboard Immediately</dt>
            <dd>Skip the remaining steps and mark the employee as exited today.</dd>
          </div>
        ) : null}
      </dl>
    </FormModal>
  );
}
