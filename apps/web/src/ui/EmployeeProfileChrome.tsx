import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Briefcase,
  CalendarDays,
  Clock,
  FileText,
  IdCard,
  Info,
  Landmark,
  LogOut,
  Pencil,
  Receipt,
  Sliders,
  User,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import {
  summarizeProfileCompletion,
  type ProfileCompletionSectionItem,
} from "../lib/employee-profile-completion";
import {
  filterVisibleProfileBadges,
  PROFILE_INPUT_CLASS,
  type ProfileChangeStatusTone,
} from "../lib/employee-profile-sections";
import FieldLabel from "./FieldLabel";
import { PersonAvatar } from "./PersonAvatar";

/** Non-interactive profile input used when a field is viewed read-only. */
export function ReadOnlyProfileInput({ label, value }: { label: string; value: string }) {
  return (
    <input
      className={PROFILE_INPUT_CLASS}
      readOnly
      tabIndex={-1}
      value={value}
      aria-label={label}
    />
  );
}

export function EmployeeProfileField({
  label,
  required = false,
  changeStatus = null,
  children,
}: {
  label: string;
  required?: boolean;
  changeStatus?: "pending" | "approved" | "rejected" | null;
  children: ReactNode;
}) {
  const statusClass =
    changeStatus === "pending"
      ? "is-change-pending"
      : changeStatus === "approved"
        ? "is-change-approved"
        : changeStatus === "rejected"
          ? "is-change-rejected"
          : "";
  return (
    <label className={`employee-profile-field${statusClass ? ` ${statusClass}` : ""}`}>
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
  if (id === "attendance") return <Clock size={16} aria-hidden />;
  if (id === "leave") return <CalendarDays size={16} aria-hidden />;
  if (id === "claims") return <Wallet size={16} aria-hidden />;
  if (id === "exit") return <LogOut size={16} aria-hidden />;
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
  const items = groups.flatMap((group) => group.items);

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

const PROFILE_MODAL_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const keepModalFocusInside = (event: KeyboardEvent, container: HTMLElement | null) => {
  if (!container) return;
  const items = [...container.querySelectorAll<HTMLElement>(PROFILE_MODAL_FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0,
  );
  if (items.length === 0) {
    event.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const outside = !container.contains(active);
  if (event.shiftKey && (active === first || outside)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || outside)) {
    event.preventDefault();
    first.focus();
  }
};

/** Reusable synchronized profile completion indicator (ring, badge, count label, stepper). */
export function ProfileCompletionSummary({
  sections,
}: {
  sections: ReadonlyArray<ProfileCompletionSectionItem>;
}) {
  const { totalCount, completedCount, remainingCount, percent, allCompleted, badgeLabel } =
    summarizeProfileCompletion(sections);
  const unitLabel = totalCount === 1 ? "section" : "sections";
  if (!totalCount) return null;

  return (
    <div className="employee-hero-right">
      <div
        className="employee-progress-ring-box"
        style={{
          background: `conic-gradient(var(--primary) ${percent * 3.6}deg, var(--line) 0deg)`,
        }}
      >
        <div className="employee-progress-ring-inner">
          <span className="ring-percent">{percent}%</span>
        </div>
      </div>
      <div className="employee-progress-text-block">
        <div className="progress-header-line">
          <strong>Profile completion</strong>
          {remainingCount > 0 ? (
            <span className="progress-left-pill">{badgeLabel}</span>
          ) : (
            <span className="progress-done-pill">{badgeLabel}</span>
          )}
        </div>
        <div className="progress-count-sub">
          {allCompleted ? (
            <>
              <strong>All {totalCount}</strong> {unitLabel} completed
            </>
          ) : (
            <>
              <strong>{completedCount}</strong> of {totalCount} {unitLabel} completed
            </>
          )}
        </div>
        <div className="progress-stepper" aria-hidden>
          {sections.map((sec) => (
            <span
              key={sec.label}
              className={`progress-step-pill${sec.complete ? " is-filled" : ""}`}
              title={`${sec.label}: ${sec.complete ? "Completed" : "Pending"}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const markRevealOverflow = (target: HTMLElement | null) => {
  if (!target) return;
  const overflow = Math.ceil(target.scrollWidth - target.clientWidth);
  if (overflow > 0) {
    target.dataset.overflow = "true";
    target.style.setProperty("--hero-reveal-shift", `-${overflow}px`);
  } else {
    delete target.dataset.overflow;
    target.style.removeProperty("--hero-reveal-shift");
  }
};

const clearRevealOverflow = (target: HTMLElement | null) => {
  if (!target) return;
  delete target.dataset.overflow;
  target.style.removeProperty("--hero-reveal-shift");
};

/** Reusable single-line text container that slides overflowing text into view on hover. */
function OverflowRevealText({
  as: Tag = "span",
  className,
  textClassName = "preview-bar-val-text",
  text,
}: {
  as?: "h1" | "p" | "span";
  className: string;
  textClassName?: string;
  text: string;
}) {
  return (
    <Tag
      className={className}
      title={text}
      onMouseEnter={(event) => markRevealOverflow(event.currentTarget)}
      onMouseLeave={(event) => clearRevealOverflow(event.currentTarget)}
      onFocus={(event) => markRevealOverflow(event.currentTarget)}
      onBlur={(event) => clearRevealOverflow(event.currentTarget)}
    >
      <span className={textClassName}>{text}</span>
    </Tag>
  );
}

/** Shared profile header card matching the Figma profile specification. */
export function EmployeeProfileHero({
  firstName,
  lastName,
  email,
  avatarUrl,
  displayName,
  jobTitle,
  pending = false,
  employmentStatus,
  employeeNumber,
  departmentName,
  workLocation,
  employmentType,
  reportsToName,
  completionSections,
}: {
  firstName?: string | null;
  lastName?: string | null;
  email: string;
  avatarUrl?: string | null;
  displayName: string;
  jobTitle: string;
  pending?: boolean;
  employmentStatus?: string | null;
  employeeNumber?: string | null;
  departmentName?: string | null;
  workLocation?: string | null;
  employmentType?: string | null;
  reportsToName?: string | null;
  completionSections: ReadonlyArray<ProfileCompletionSectionItem>;
  completedSectionCount?: number;
  remainingCount?: number;
  completionPercent?: number;
}) {
  const isOffboarding = employmentStatus === "offboarding";
  const isOffboarded = employmentStatus === "offboarded" || employmentStatus === "deactivated";
  const isActive = employmentStatus === "active";
  const typeValue =
    employmentType && !["user", "employee"].includes(employmentType.toLowerCase())
      ? employmentType
      : "Not Provided";
  const heroDetails = [
    { label: "Employee ID", value: employeeNumber || "Not Provided" },
    { label: "Department", value: departmentName || "Not Provided" },
    { label: "Work Location", value: workLocation || "Not Provided" },
    { label: "Type", value: typeValue },
    { label: "Reports To", value: reportsToName || "Not Provided" },
  ];

  return (
    <div className="employee-hero-card">
      <div className="employee-hero-main">
        <div className="employee-hero-left">
          <div className="employee-avatar-wrapper">
            <PersonAvatar
              firstName={firstName}
              lastName={lastName}
              email={email}
              avatarUrl={avatarUrl}
              size="lg"
            />
            {isActive && !pending ? (
              <span className="employee-avatar-dot" title="Active" aria-label="Active" />
            ) : null}
          </div>
          <div className="employee-hero-identity">
            <div className="employee-hero-name-row">
              <OverflowRevealText as="h1" className="employee-hero-name" text={displayName} />
              <span
                className={`employee-status-badge ${
                  pending
                    ? "is-neutral"
                    : isActive
                      ? "is-active"
                      : isOffboarding
                        ? "is-progress"
                        : isOffboarded
                          ? "is-offboarded"
                          : "is-neutral"
                }`}
              >
                {pending
                  ? "Pending"
                  : isActive
                    ? "Active"
                    : isOffboarding
                      ? "Offboarding"
                      : isOffboarded
                        ? "Offboarded"
                        : employmentStatus || "Active"}
              </span>
            </div>
            <OverflowRevealText as="p" className="employee-hero-job-title" text={jobTitle} />
            <div className="employee-preview-bar">
              {heroDetails.map((detail) => (
                <div
                  key={detail.label}
                  className="preview-bar-cell"
                  onMouseEnter={(event) =>
                    markRevealOverflow(
                      event.currentTarget.querySelector<HTMLElement>(".preview-bar-val"),
                    )
                  }
                  onMouseLeave={(event) =>
                    clearRevealOverflow(
                      event.currentTarget.querySelector<HTMLElement>(".preview-bar-val"),
                    )
                  }
                >
                  <span className="preview-bar-label">{detail.label}</span>
                  <OverflowRevealText className="preview-bar-val" text={detail.value} />
                </div>
              ))}
            </div>
          </div>
        </div>

        <ProfileCompletionSummary sections={completionSections} />
      </div>
    </div>
  );
}

/** Shared section panel header with Edit / Save Changes actions. */
export type ProfileSectionBadge = {
  id?: string;
  key: string;
  label: string;
  description?: string;
  status?: "pending" | "approved" | "rejected";
  tone?: ProfileChangeStatusTone;
};

/** Renders visible profile section approval/rejection pills consistently across headers. */
export function ProfileStatusBadges({
  badges,
  editing = false,
}: {
  badges?: ReadonlyArray<ProfileSectionBadge>;
  editing?: boolean;
}) {
  const visible = filterVisibleProfileBadges(badges, editing);
  if (!visible.length) return null;
  return (
    <>
      {visible.map((badge) => {
        const toneClass =
          badge.tone === "active"
            ? "is-active"
            : badge.tone === "rejected"
              ? "is-rejected"
              : "is-progress";
        return (
          <span
            key={badge.key}
            className={`employee-status-badge ${toneClass} profile-pending-section-badge`}
            role="status"
            title={badge.description}
          >
            {badge.label}
          </span>
        );
      })}
    </>
  );
}

export function ProfilePanelHead({
  activeSection,
  canEdit,
  editing,
  saving,
  pendingBadges,
  onStartEdit,
  onCancel,
}: {
  activeSection: string;
  canEdit: boolean;
  editing: boolean;
  saving: boolean;
  pendingBadges?: ReadonlyArray<ProfileSectionBadge>;
  onStartEdit: () => void;
  onCancel: () => void;
}) {
  const heading =
    activeSection === "job"
      ? "Job Details"
      : activeSection === "personal"
        ? "Personal Details"
        : activeSection === "identity"
          ? "Identity Details"
          : activeSection === "bank"
            ? "Bank Details"
            : activeSection === "custom"
              ? "Custom fields"
              : activeSection === "payslips"
                ? "Payslips"
                : activeSection === "documents"
                  ? "Other Documents"
                  : null;
  if (!heading && !canEdit && !pendingBadges?.length) return null;
  return (
    <div className="employee-profile-panel-head">
      {heading ? <h2>{heading}</h2> : <div />}
      <div className="employee-profile-panel-actions">
        <ProfileStatusBadges badges={pendingBadges} editing={editing} />
        {canEdit && !editing ? (
          <button type="button" className="profile-panel-btn-edit" onClick={onStartEdit}>
            <Pencil size={15} aria-hidden />
            <span>Edit</span>
          </button>
        ) : null}
        {canEdit && editing ? (
          <>
            <button
              type="button"
              className="profile-panel-btn-edit"
              onClick={onCancel}
              disabled={saving}
            >
              <span>Cancel</span>
            </button>
            <button type="submit" className="profile-panel-btn-save" disabled={saving}>
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Shared confirmation dialog shown before saving profile updates. */
export function ProfileSaveConfirmModal({
  open,
  saving,
  titleId = "profile-save-confirm-title",
  onClose,
  onConfirm,
}: {
  open: boolean;
  saving: boolean;
  titleId?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = modalRef.current;
    const focusTarget =
      dialog?.querySelector<HTMLElement>(
        "button:not([disabled]).profile-save-modal-btn-confirm, button:not([disabled])",
      ) ?? dialog;
    focusTarget?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab") {
        keepModalFocusInside(event, modalRef.current);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (openerRef.current?.isConnected) {
        openerRef.current.focus();
      }
    };
  }, [open, saving]);

  if (!open) return null;

  return (
    <div
      className="profile-save-modal-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="profile-save-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <button
          type="button"
          className="profile-save-modal-close"
          aria-label="Close"
          onClick={onClose}
          disabled={saving}
        >
          <X size={18} />
        </button>

        <div className="profile-save-modal-badge" aria-hidden>
          <Info size={22} />
        </div>

        <h3 id={titleId} className="profile-save-modal-title">
          Are you sure you want to save changes
        </h3>

        <div className="profile-save-modal-actions">
          <button
            type="button"
            className="profile-save-modal-btn-cancel"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="profile-save-modal-btn-confirm"
            onClick={onConfirm}
            disabled={saving}
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
