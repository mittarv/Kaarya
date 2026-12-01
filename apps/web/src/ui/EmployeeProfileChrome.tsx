import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Briefcase,
  FileText,
  IdCard,
  Landmark,
  Receipt,
  Sliders,
  User,
  UserPlus,
} from "lucide-react";
import FieldLabel from "./FieldLabel";

export function EmployeeProfileField({
  label,
  required = false,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="employee-profile-field">
      <FieldLabel required={required}>{label}</FieldLabel>
      {children}
    </label>
  );
}

function SectionNavIcon({ id }: { id: string }) {
  if (id === "job") return <Briefcase size={16} aria-hidden />;
  if (id === "personal") return <User size={16} aria-hidden />;
  if (id === "identity") return <IdCard size={16} aria-hidden />;
  if (id === "bank") return <Landmark size={16} aria-hidden />;
  if (id === "documents") return <FileText size={16} aria-hidden />;
  if (id === "payslips") return <Receipt size={16} aria-hidden />;
  if (id === "custom") return <Sliders size={16} aria-hidden />;
  return null;
}

export function EmployeeProfileNav({
  groups,
  activeId,
  onSelect,
  variant,
}: {
  groups: Array<{ label: string; items: Array<{ id: string; label: string }> }>;
  activeId: string;
  onSelect?: (id: string) => void;
  variant?: "horizontal" | "vertical";
}) {
  const isHorizontal = variant === "horizontal";
  const items = groups
    .flatMap((group) => group.items)
    .filter((item) => !isHorizontal || item.id !== "documents");

  return (
    <nav
      className={`employee-profile-nav ${isHorizontal ? "is-horizontal" : ""}`}
      aria-label="Profile sections"
    >
      <ul>
        {items.map((item) => {
          const active = item.id === activeId;
          const displayLabel =
            isHorizontal && item.id === "bank"
              ? "Bank & Statutory"
              : isHorizontal && item.id === "job"
                ? "Job Details"
                : isHorizontal && item.id === "personal"
                  ? "Personal Details"
                  : isHorizontal && item.id === "identity"
                    ? "Identity Details"
                    : item.label;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={active ? "is-active" : undefined}
                aria-current={active ? "true" : undefined}
                onClick={() => onSelect?.(item.id)}
              >
                {isHorizontal ? <SectionNavIcon id={item.id} /> : null}
                <span>{displayLabel}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Determines whether the non-employee admin onboarding card should be shown. */
export const showNonEmployeeOnboarding = ({
  isEmployed = true,
  canManageOnboarding = false,
}: {
  isEmployed?: boolean;
  canManageOnboarding?: boolean;
}) => !isEmployed && canManageOnboarding;

/** Direct onboarding shortcut shown on profile when an org admin is not onboarded as an employee. */
export function NonEmployeeOnboardingCard({ to }: { to: string }) {
  return (
    <div className="profile-exit-card profile-exit-initial-card">
      <div>
        <h3 className="profile-exit-title">Onboarding</h3>
        <p className="profile-exit-subtitle">
          Invite people into the entity and track onboarding that is still in progress.
        </p>
      </div>
      <Link to={to} className="profile-exit-action-btn" style={{ textDecoration: "none" }}>
        <UserPlus size={15} aria-hidden />
        <span>Onboarding</span>
      </Link>
    </div>
  );
}
