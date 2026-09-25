import { useState } from "react";
import OrgMyAttendancePage from "./OrgMyAttendancePage";
import OrgMyLeavePage from "./OrgMyLeavePage";

/** Personal Attendance ↔ Leave switcher for employed members only. */
export default function EmployeeLeaveAttendance({
  permissions,
  canAttendance,
  canLeave,
  isEmployed = true,
}: {
  permissions: string[];
  canAttendance: boolean;
  canLeave: boolean;
  isEmployed?: boolean;
}) {
  if (!isEmployed) {
    return (
      <div className="callout" role="status">
        <strong>Employee roster required</strong>
        <p>
          Onboard yourself as an employee from Dashboard to use personal leave and attendance. Until
          then you can only manage leave and attendance for the organization.
        </p>
      </div>
    );
  }

  const initial: "leave" | "attendance" = canAttendance ? "attendance" : "leave";
  const [view, setView] = useState<"leave" | "attendance">(initial);
  const [applyLeaveOpen, setApplyLeaveOpen] = useState(false);

  if (view === "leave" && canLeave) {
    return (
      <OrgMyLeavePage
        permissions={permissions}
        isEmployed={isEmployed}
        onOpenAttendance={canAttendance ? () => setView("attendance") : undefined}
        initialApplyOpen={applyLeaveOpen}
        onClearInitialApply={() => setApplyLeaveOpen(false)}
      />
    );
  }

  return (
    <OrgMyAttendancePage
      permissions={permissions}
      isEmployed={isEmployed}
      onOpenLeave={canLeave ? () => setView("leave") : undefined}
    />
  );
}
