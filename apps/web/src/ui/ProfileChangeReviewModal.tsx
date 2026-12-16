import { useMemo, useState, type ReactNode } from "react";
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  Calendar,
  Check,
  Home,
  Mail,
  MapPin,
  Phone,
  PhoneCall,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from "lucide-react";
import type { PendingProfileChangeRequest } from "../lib/types";
import { identityDocumentTypeLabel } from "../lib/profile-display";

function hasValue(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === "string" && val.trim() === "") return false;
  return true;
}

function capitalizeFirst(val: unknown): string {
  if (!val || typeof val !== "string") return "—";
  return val.charAt(0).toUpperCase() + val.slice(1);
}

function formatPrettyDate(val: unknown): string {
  if (!val) return "—";
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function calculateAge(val: unknown): string | null {
  if (!val) return null;
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return null;
  const diffMs = Date.now() - d.getTime();
  const ageDate = new Date(diffMs);
  const years = Math.abs(ageDate.getUTCFullYear() - 1970);
  return years > 0 && years < 120 ? `${years} yrs` : null;
}

function formatCountry(code: unknown): string {
  if (!code || typeof code !== "string") return "—";
  const c = code.trim().toUpperCase();
  const map: Record<string, string> = {
    IN: "India (IN)",
    US: "United States (US)",
    GB: "United Kingdom (GB)",
    CA: "Canada (CA)",
    AU: "Australia (AU)",
    SG: "Singapore (SG)",
    AE: "United Arab Emirates (AE)",
    DE: "Germany (DE)",
  };
  return map[c] || c;
}

function humanizeKey(key: string): string {
  return key
    .replace(/^custom\./, "")
    .replace(/([A-Z])/g, " $1")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const DATE_PROFILE_KEYS = new Set(["dateOfBirth", "identityExpiresOn"]);

export function isFieldModified(
  key: string,
  proposedVal: unknown,
  currentProfile?: Record<string, unknown> | null,
): boolean {
  if (proposedVal === undefined) return false;
  if (!hasValue(proposedVal)) return Boolean(currentProfile && hasValue(currentProfile[key]));
  if (!currentProfile) return true;
  const currentVal = currentProfile[key];
  if (currentVal === undefined || currentVal === null || currentVal === "") {
    return hasValue(proposedVal);
  }

  const strProposed = String(proposedVal).trim();
  const strCurrent = String(currentVal).trim();

  if (strProposed === strCurrent) return false;

  if (DATE_PROFILE_KEYS.has(key)) {
    const d1Iso = strProposed.includes("T") ? strProposed.slice(0, 10) : strProposed;
    const d2Iso = strCurrent.includes("T") ? strCurrent.slice(0, 10) : strCurrent;
    return d1Iso !== d2Iso;
  }

  return strProposed !== strCurrent;
}

export function getProfileChangeSummary(
  payload: Record<string, unknown> | null | undefined,
  currentProfile?: Record<string, unknown> | null,
): {
  tags: Array<{ label: string; tone: "blue" | "purple" | "green" | "amber" | "indigo" }>;
  previewText: string;
} {
  if (!payload || typeof payload !== "object") {
    return { tags: [], previewText: "Profile update request" };
  }

  const isMod = (k: string) => isFieldModified(k, payload[k], currentProfile);
  const tags: Array<{ label: string; tone: "blue" | "purple" | "green" | "amber" | "indigo" }> = [];
  const textParts: string[] = [];

  const hasAddress = [
    "addressLine1",
    "addressLine2",
    "city",
    "state",
    "postalCode",
    "country",
  ].some(isMod);
  const hasPermanent = [
    "permanentAddressLine1",
    "permanentAddressLine2",
    "permanentCity",
    "permanentState",
    "permanentPostalCode",
    "permanentCountry",
  ].some(isMod);
  const hasEmergency = [
    "emergencyContactName",
    "emergencyContactPhone",
    "emergencyContactRelation",
    "emergencyContactAddress",
  ].some(isMod);
  const hasPersonal = [
    "firstName",
    "lastName",
    "dateOfBirth",
    "gender",
    "maritalStatus",
    "bloodGroup",
    "nationality",
    "personalEmail",
    "phone",
    "alternatePhone",
    "preferredName",
  ].some(isMod);
  const hasBank = [
    "bankName",
    "bankAccountHolderName",
    "bankAccountNumber",
    "bankCode",
    "bankBranch",
    "bankAccountType",
  ].some(isMod);
  const hasStatutory = ["taxIdentifier", "uan", "pfNumber", "esicNumber"].some(isMod);
  const hasIdentity = [
    "identityDocumentType",
    "governmentId",
    "identityIssuingCountry",
    "identityExpiresOn",
  ].some(isMod);

  if (hasPersonal) tags.push({ label: "Personal Details", tone: "blue" });
  if (hasEmergency) tags.push({ label: "Emergency Contact", tone: "purple" });
  if (hasAddress) tags.push({ label: "Current Address", tone: "indigo" });
  if (hasPermanent) tags.push({ label: "Permanent Address", tone: "indigo" });
  if (hasBank) tags.push({ label: "Bank Account", tone: "green" });
  if (hasStatutory) tags.push({ label: "Tax & Statutory", tone: "amber" });
  if (hasIdentity) tags.push({ label: "Identity Proof", tone: "purple" });

  if (isMod("city") || isMod("state")) {
    const loc = [payload.city, payload.state].filter(Boolean).join(", ");
    textParts.push(`Address: ${loc}`);
  }
  if (isMod("emergencyContactName")) {
    const rel = payload.emergencyContactRelation ? ` (${payload.emergencyContactRelation})` : "";
    textParts.push(`Emergency: ${payload.emergencyContactName}${rel}`);
  }
  if (isMod("dateOfBirth")) {
    textParts.push(`DOB: ${formatPrettyDate(payload.dateOfBirth)}`);
  }
  if (isMod("bloodGroup")) {
    textParts.push(`Blood: ${String(payload.bloodGroup).toUpperCase()}`);
  }
  if (isMod("taxIdentifier")) {
    textParts.push(`PAN: ${String(payload.taxIdentifier).toUpperCase()}`);
  }
  if (isMod("bankName")) {
    textParts.push(`Bank: ${String(payload.bankName)}`);
  }

  if (!textParts.length) {
    const changedKeys = Object.keys(payload).filter(isMod);
    const keys = changedKeys.length ? changedKeys : Object.keys(payload);
    if (keys.length) {
      textParts.push(
        `${keys.slice(0, 3).map(humanizeKey).join(", ")}${keys.length > 3 ? "…" : ""}`,
      );
    } else {
      textParts.push("Profile update request");
    }
  }

  return {
    tags,
    previewText: textParts.join(" • "),
  };
}

function ModifiedFieldItem({
  label,
  value,
  sub,
  isMonospace,
  isTag,
  icon,
  isModified = true,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  isMonospace?: boolean;
  isTag?: boolean;
  icon?: ReactNode;
  isModified?: boolean;
}) {
  return (
    <div className={`profile-review-item${isModified ? " is-modified" : " is-unchanged"}`}>
      <div className="profile-review-field-header">
        <span className="profile-review-field-label">{label}</span>
        {isModified ? (
          <span className="profile-review-change-tag">Updated</span>
        ) : (
          <span
            className="profile-review-change-tag is-neutral"
            style={{ background: "var(--line, #e2e8f0)", color: "var(--muted, #64748b)" }}
          >
            Unchanged
          </span>
        )}
      </div>
      <div
        className="profile-review-field-value"
        style={{
          ...(isMonospace ? { fontFamily: "monospace" } : {}),
          ...(icon ? { display: "flex", alignItems: "center", gap: "0.35rem" } : {}),
        }}
      >
        {icon}
        {isTag ? <span className="profile-review-tag-pill">{value}</span> : value}
        {sub ? <span className="profile-review-field-sub"> {sub}</span> : null}
      </div>
    </div>
  );
}

export function ProfileChangeReviewModal({
  open,
  request,
  deciding,
  onClose,
  onApprove,
  onReject,
}: {
  open: boolean;
  request: PendingProfileChangeRequest;
  deciding: boolean;
  onClose: () => void;
  onApprove: () => void;
  onReject: (reason?: string) => void;
}) {
  const [rejectingMode, setRejectingMode] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [showOnlyModified, setShowOnlyModified] = useState(true);
  const payload = useMemo(
    () =>
      request.payload && typeof request.payload === "object"
        ? (request.payload as Record<string, unknown>)
        : {},
    [request.payload],
  );

  if (!open) return null;

  const initials =
    request.name
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || "")
      .join("") || "E";

  const isMod = (k: string) => isFieldModified(k, payload[k], request.currentProfile);

  const personalKeys = [
    "firstName",
    "lastName",
    "dateOfBirth",
    "gender",
    "maritalStatus",
    "bloodGroup",
    "nationality",
    "personalEmail",
    "phone",
    "alternatePhone",
    "preferredName",
  ];
  const emergencyKeys = [
    "emergencyContactName",
    "emergencyContactPhone",
    "emergencyContactRelation",
    "emergencyContactAddress",
  ];
  const addressKeys = ["addressLine1", "addressLine2", "city", "state", "postalCode", "country"];
  const permanentKeys = [
    "permanentAddressLine1",
    "permanentAddressLine2",
    "permanentCity",
    "permanentState",
    "permanentPostalCode",
    "permanentCountry",
  ];
  const bankKeys = [
    "bankName",
    "bankAccountHolderName",
    "bankAccountNumber",
    "bankCode",
    "bankBranch",
    "bankAccountType",
  ];
  const statutoryKeys = ["taxIdentifier", "uan", "pfNumber", "esicNumber"];
  const identityKeys = [
    "identityDocumentType",
    "governmentId",
    "identityIssuingCountry",
    "identityExpiresOn",
  ];

  const personalFields = personalKeys.filter(isMod).length;
  const emergencyFields = emergencyKeys.filter(isMod).length;
  const addressFields = addressKeys.filter(isMod).length;
  const permanentFields = permanentKeys.filter(isMod).length;
  const bankFields = bankKeys.filter(isMod).length;
  const statutoryFields = statutoryKeys.filter(isMod).length;
  const identityFields = identityKeys.filter(isMod).length;

  const hasAddress = showOnlyModified
    ? addressKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : addressKeys.some((k) => hasValue(payload[k]));
  const hasPermanent = showOnlyModified
    ? permanentKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : permanentKeys.some((k) => hasValue(payload[k]));
  const hasEmergency = showOnlyModified
    ? emergencyKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : emergencyKeys.some((k) => hasValue(payload[k]));
  const hasPersonal = showOnlyModified
    ? personalKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : personalKeys.some((k) => hasValue(payload[k]));
  const hasBank = showOnlyModified
    ? bankKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : bankKeys.some((k) => hasValue(payload[k]));
  const hasStatutory = showOnlyModified
    ? statutoryKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : statutoryKeys.some((k) => hasValue(payload[k]));
  const hasIdentity = showOnlyModified
    ? identityKeys.some((k) => isMod(k) && hasValue(payload[k]))
    : identityKeys.some((k) => hasValue(payload[k]));

  const recognizedKeys = new Set([
    ...personalKeys,
    ...emergencyKeys,
    ...addressKeys,
    ...permanentKeys,
    ...bankKeys,
    ...statutoryKeys,
    ...identityKeys,
  ]);
  const clearedFields = [...recognizedKeys].filter((key) => isMod(key) && !hasValue(payload[key]));

  const otherEntries = Object.entries(payload).filter(
    ([k, v]) => !recognizedKeys.has(k) && (showOnlyModified ? isMod(k) : hasValue(v)),
  );
  const otherModifiedCount = Object.entries(payload).filter(
    ([k]) => !recognizedKeys.has(k) && isMod(k),
  ).length;

  const totalModifiedCount =
    personalFields +
    emergencyFields +
    addressFields +
    permanentFields +
    bankFields +
    statutoryFields +
    identityFields +
    otherModifiedCount;

  const hasAnyChanges =
    hasPersonal ||
    hasEmergency ||
    hasAddress ||
    hasPermanent ||
    hasBank ||
    hasStatutory ||
    hasIdentity ||
    clearedFields.length > 0 ||
    otherEntries.length > 0;

  const sectionDisplayName =
    request.section === "personal"
      ? "Personal Details"
      : request.section === "statutory"
        ? "Statutory & Tax"
        : request.section === "bank"
          ? "Bank & Statutory"
          : request.section === "identity"
            ? "Identity Proof"
            : capitalizeFirst(request.section);

  const formattedSubmissionDate = formatPrettyDate(request.createdAt);

  return (
    <div className="la-modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="profile-review-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-review-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="la-modal-close"
          aria-label="Close"
          disabled={deciding}
          onClick={onClose}
        >
          <X size={18} />
        </button>

        {/* Modal Header */}
        <div className="profile-review-header">
          <div className="profile-review-title-row">
            <h2 id="profile-review-title" className="profile-review-title">
              Review Profile Change Request
            </h2>
            <div className="profile-review-badges">
              <span className="profile-review-badge section-badge">{sectionDisplayName}</span>
              <span className="profile-review-badge pending-badge">Pending Review</span>
            </div>
          </div>

          {/* Employee Hero Card */}
          <div className="profile-review-employee-card">
            <div className="profile-review-avatar">{initials}</div>
            <div className="profile-review-employee-meta">
              <strong className="profile-review-employee-name">{request.name}</strong>
              <div className="profile-review-submeta">
                {[request.employeeNumber, request.designationName, request.departmentName]
                  .filter(Boolean)
                  .join(" • ") || "Employee"}
              </div>
              <div className="profile-review-submeta-row">
                {request.email && (
                  <span className="profile-review-meta-item">
                    <Mail size={13} aria-hidden /> {request.email}
                  </span>
                )}
                <span className="profile-review-meta-item">
                  <Calendar size={13} aria-hidden /> Submitted on {formattedSubmissionDate}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Body */}
        <div className="profile-review-body">
          {rejectingMode ? (
            <div className="profile-review-rejection-box">
              <div className="profile-review-rejection-head">
                <AlertCircle size={20} className="profile-review-reject-icon" />
                <div>
                  <h3
                    className="profile-review-group-title"
                    style={{ color: "#b91c1c", margin: 0 }}
                  >
                    Reject this profile change request?
                  </h3>
                  <p className="profile-review-hint" style={{ margin: "0.25rem 0 0" }}>
                    Please provide an optional reason so {request.name} knows what needs to be
                    updated.
                  </p>
                </div>
              </div>
              <label className="profile-review-label" htmlFor="rejection-reason">
                Reason for rejection (optional)
              </label>
              <textarea
                id="rejection-reason"
                className="profile-review-textarea"
                rows={3}
                placeholder="e.g. Incomplete address, blurry ID, invalid tax number..."
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                maxLength={500}
              />
              <div className="profile-review-rejection-actions">
                <button
                  type="button"
                  className="profile-change-btn is-ghost"
                  onClick={() => setRejectingMode(false)}
                  disabled={deciding}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="profile-change-btn is-reject"
                  disabled={deciding}
                  onClick={() => onReject(rejectionReason.trim() || undefined)}
                >
                  <X size={15} /> Confirm Rejection
                </button>
              </div>
            </div>
          ) : (
            <div className="profile-review-sections">
              {hasAnyChanges ? (
                <div className="profile-review-summary-banner">
                  <div className="profile-review-summary-left">
                    <Sparkles size={16} className="profile-review-summary-icon" />
                    <div>
                      <strong>
                        Latest Changes ({totalModifiedCount}{" "}
                        {totalModifiedCount === 1 ? "field" : "fields"} updated)
                      </strong>
                      <p>Only modified profile fields are displayed below for review.</p>
                    </div>
                  </div>
                  <label className="profile-review-filter-toggle">
                    <input
                      type="checkbox"
                      checked={showOnlyModified}
                      onChange={(e) => setShowOnlyModified(e.target.checked)}
                    />
                    <span>Show modified fields only</span>
                  </label>
                </div>
              ) : null}

              {clearedFields.length > 0 && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <h3 className="profile-review-group-title">Fields to clear</h3>
                    <span className="profile-review-count-badge">
                      {clearedFields.length} updated
                    </span>
                  </div>
                  <div className="profile-review-grid">
                    {clearedFields.map((key) => (
                      <ModifiedFieldItem
                        key={key}
                        label={humanizeKey(key)}
                        value="Clear current value"
                      />
                    ))}
                  </div>
                </div>
              )}

              {!hasAnyChanges && (
                <div
                  className="profile-review-card"
                  style={{ textAlign: "center", padding: "2rem" }}
                >
                  <p className="profile-review-hint" style={{ margin: 0 }}>
                    No modified fields found in this change request.
                  </p>
                </div>
              )}

              {/* Personal Information Group */}
              {hasPersonal && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <User size={16} className="profile-review-card-icon tone-blue" />
                    <h3 className="profile-review-group-title">Personal Information</h3>
                    <span className="profile-review-count-badge">{personalFields} updated</span>
                  </div>
                  <div className="profile-review-grid">
                    {(!showOnlyModified || isMod("firstName")) && hasValue(payload.firstName) && (
                      <ModifiedFieldItem
                        label="First Name"
                        value={String(payload.firstName)}
                        isModified={isMod("firstName")}
                      />
                    )}
                    {(!showOnlyModified || isMod("lastName")) && hasValue(payload.lastName) && (
                      <ModifiedFieldItem
                        label="Last Name"
                        value={String(payload.lastName)}
                        isModified={isMod("lastName")}
                      />
                    )}
                    {(!showOnlyModified || isMod("dateOfBirth")) &&
                      hasValue(payload.dateOfBirth) && (
                        <ModifiedFieldItem
                          label="Date of Birth"
                          value={formatPrettyDate(payload.dateOfBirth)}
                          isModified={isMod("dateOfBirth")}
                          sub={
                            calculateAge(payload.dateOfBirth)
                              ? `(${calculateAge(payload.dateOfBirth)})`
                              : undefined
                          }
                        />
                      )}
                    {(!showOnlyModified || isMod("gender")) && hasValue(payload.gender) && (
                      <ModifiedFieldItem
                        label="Gender"
                        value={capitalizeFirst(payload.gender)}
                        isModified={isMod("gender")}
                      />
                    )}
                    {(!showOnlyModified || isMod("maritalStatus")) &&
                      hasValue(payload.maritalStatus) && (
                        <ModifiedFieldItem
                          label="Marital Status"
                          value={capitalizeFirst(payload.maritalStatus)}
                          isModified={isMod("maritalStatus")}
                        />
                      )}
                    {(!showOnlyModified || isMod("bloodGroup")) && hasValue(payload.bloodGroup) && (
                      <ModifiedFieldItem
                        label="Blood Group"
                        value={String(payload.bloodGroup).toUpperCase()}
                        isTag
                        isModified={isMod("bloodGroup")}
                      />
                    )}
                    {(!showOnlyModified || isMod("nationality")) &&
                      hasValue(payload.nationality) && (
                        <ModifiedFieldItem
                          label="Nationality"
                          value={String(payload.nationality)}
                          isModified={isMod("nationality")}
                        />
                      )}
                    {(!showOnlyModified || isMod("personalEmail")) &&
                      hasValue(payload.personalEmail) && (
                        <ModifiedFieldItem
                          label="Personal Email"
                          value={String(payload.personalEmail)}
                          isModified={isMod("personalEmail")}
                        />
                      )}
                    {(!showOnlyModified || isMod("phone")) && hasValue(payload.phone) && (
                      <ModifiedFieldItem
                        label="Phone"
                        value={String(payload.phone)}
                        isModified={isMod("phone")}
                        icon={<Phone size={13} className="text-muted" />}
                      />
                    )}
                    {(!showOnlyModified || isMod("alternatePhone")) &&
                      hasValue(payload.alternatePhone) && (
                        <ModifiedFieldItem
                          label="Alternate Phone"
                          value={String(payload.alternatePhone)}
                          isModified={isMod("alternatePhone")}
                          icon={<Phone size={13} className="text-muted" />}
                        />
                      )}
                    {(!showOnlyModified || isMod("preferredName")) &&
                      hasValue(payload.preferredName) && (
                        <ModifiedFieldItem
                          label="Preferred Name"
                          value={String(payload.preferredName)}
                          isModified={isMod("preferredName")}
                        />
                      )}
                  </div>
                </div>
              )}

              {/* Emergency Contact Group */}
              {hasEmergency && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <PhoneCall size={16} className="profile-review-card-icon tone-purple" />
                    <h3 className="profile-review-group-title">Emergency Contact</h3>
                    <span className="profile-review-count-badge">{emergencyFields} updated</span>
                  </div>
                  <div className="profile-review-grid">
                    {(!showOnlyModified || isMod("emergencyContactName")) &&
                      hasValue(payload.emergencyContactName) && (
                        <ModifiedFieldItem
                          label="Contact Name"
                          value={String(payload.emergencyContactName)}
                          isModified={isMod("emergencyContactName")}
                        />
                      )}
                    {(!showOnlyModified || isMod("emergencyContactRelation")) &&
                      hasValue(payload.emergencyContactRelation) && (
                        <ModifiedFieldItem
                          label="Relationship"
                          value={capitalizeFirst(payload.emergencyContactRelation)}
                          isModified={isMod("emergencyContactRelation")}
                        />
                      )}
                    {(!showOnlyModified || isMod("emergencyContactPhone")) &&
                      hasValue(payload.emergencyContactPhone) && (
                        <ModifiedFieldItem
                          label="Contact Phone"
                          value={String(payload.emergencyContactPhone)}
                          isModified={isMod("emergencyContactPhone")}
                          icon={<Phone size={13} className="text-muted" />}
                        />
                      )}
                    {(!showOnlyModified || isMod("emergencyContactAddress")) &&
                      hasValue(payload.emergencyContactAddress) && (
                        <div style={{ gridColumn: "1 / -1" }}>
                          <ModifiedFieldItem
                            label="Contact Address"
                            value={String(payload.emergencyContactAddress)}
                            isModified={isMod("emergencyContactAddress")}
                          />
                        </div>
                      )}
                  </div>
                </div>
              )}

              {/* Current Address Group */}
              {hasAddress && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <MapPin size={16} className="profile-review-card-icon tone-indigo" />
                    <h3 className="profile-review-group-title">Current Residential Address</h3>
                    <span className="profile-review-count-badge">{addressFields} updated</span>
                  </div>
                  <div
                    className={`profile-review-address-block ${addressFields > 0 ? "is-modified" : "is-unchanged"}`}
                  >
                    <div
                      className="profile-review-field-header"
                      style={{ marginBottom: "0.25rem" }}
                    >
                      <span className="profile-review-field-label">Residential Address</span>
                      {addressFields > 0 ? (
                        <span className="profile-review-change-tag">Updated</span>
                      ) : (
                        <span
                          className="profile-review-change-tag is-neutral"
                          style={{
                            background: "var(--line, #e2e8f0)",
                            color: "var(--muted, #64748b)",
                          }}
                        >
                          Unchanged
                        </span>
                      )}
                    </div>
                    {[payload.addressLine1, payload.addressLine2].filter(hasValue).length > 0 && (
                      <div className="profile-review-address-line">
                        {[payload.addressLine1, payload.addressLine2].filter(hasValue).join(", ")}
                      </div>
                    )}
                    {[payload.city, payload.state].filter(hasValue).length > 0 && (
                      <div className="profile-review-address-line">
                        {[payload.city, payload.state].filter(hasValue).join(", ")}
                        {hasValue(payload.postalCode) ? ` - ${payload.postalCode}` : ""}
                      </div>
                    )}
                    {hasValue(payload.country) && (
                      <div className="profile-review-address-country">
                        {formatCountry(payload.country)}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Permanent Address Group */}
              {hasPermanent && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <Home size={16} className="profile-review-card-icon tone-indigo" />
                    <h3 className="profile-review-group-title">Permanent Address</h3>
                    <span className="profile-review-count-badge">{permanentFields} updated</span>
                  </div>
                  <div
                    className={`profile-review-address-block ${permanentFields > 0 ? "is-modified" : "is-unchanged"}`}
                  >
                    <div
                      className="profile-review-field-header"
                      style={{ marginBottom: "0.25rem" }}
                    >
                      <span className="profile-review-field-label">Permanent Address</span>
                      {permanentFields > 0 ? (
                        <span className="profile-review-change-tag">Updated</span>
                      ) : (
                        <span
                          className="profile-review-change-tag is-neutral"
                          style={{
                            background: "var(--line, #e2e8f0)",
                            color: "var(--muted, #64748b)",
                          }}
                        >
                          Unchanged
                        </span>
                      )}
                    </div>
                    {[payload.permanentAddressLine1, payload.permanentAddressLine2].filter(hasValue)
                      .length > 0 && (
                      <div className="profile-review-address-line">
                        {[payload.permanentAddressLine1, payload.permanentAddressLine2]
                          .filter(hasValue)
                          .join(", ")}
                      </div>
                    )}
                    {[payload.permanentCity, payload.permanentState].filter(hasValue).length >
                      0 && (
                      <div className="profile-review-address-line">
                        {[payload.permanentCity, payload.permanentState]
                          .filter(hasValue)
                          .join(", ")}
                        {hasValue(payload.permanentPostalCode)
                          ? ` - ${payload.permanentPostalCode}`
                          : ""}
                      </div>
                    )}
                    {hasValue(payload.permanentCountry) && (
                      <div className="profile-review-address-country">
                        {formatCountry(payload.permanentCountry)}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Bank Details Group */}
              {hasBank && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <Building2 size={16} className="profile-review-card-icon tone-green" />
                    <h3 className="profile-review-group-title">Bank Account Details</h3>
                    <span className="profile-review-count-badge">{bankFields} updated</span>
                  </div>
                  <div className="profile-review-grid">
                    {(!showOnlyModified || isMod("bankName")) && hasValue(payload.bankName) && (
                      <ModifiedFieldItem
                        label="Bank Name"
                        value={String(payload.bankName)}
                        isModified={isMod("bankName")}
                      />
                    )}
                    {(!showOnlyModified || isMod("bankAccountHolderName")) &&
                      hasValue(payload.bankAccountHolderName) && (
                        <ModifiedFieldItem
                          label="Account Holder"
                          value={String(payload.bankAccountHolderName)}
                          isModified={isMod("bankAccountHolderName")}
                        />
                      )}
                    {(!showOnlyModified || isMod("bankAccountNumber")) &&
                      hasValue(payload.bankAccountNumber) && (
                        <ModifiedFieldItem
                          label="Account Number"
                          value={String(payload.bankAccountNumber)}
                          isMonospace
                          isModified={isMod("bankAccountNumber")}
                        />
                      )}
                    {(!showOnlyModified || isMod("bankCode")) && hasValue(payload.bankCode) && (
                      <ModifiedFieldItem
                        label="IFSC / Bank Code"
                        value={String(payload.bankCode).toUpperCase()}
                        isMonospace
                        isModified={isMod("bankCode")}
                      />
                    )}
                    {(!showOnlyModified || isMod("bankBranch")) && hasValue(payload.bankBranch) && (
                      <ModifiedFieldItem
                        label="Branch"
                        value={String(payload.bankBranch)}
                        isModified={isMod("bankBranch")}
                      />
                    )}
                    {(!showOnlyModified || isMod("bankAccountType")) &&
                      hasValue(payload.bankAccountType) && (
                        <ModifiedFieldItem
                          label="Account Type"
                          value={capitalizeFirst(payload.bankAccountType)}
                          isModified={isMod("bankAccountType")}
                        />
                      )}
                  </div>
                </div>
              )}

              {/* Statutory & Tax Details Group */}
              {hasStatutory && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <ShieldCheck size={16} className="profile-review-card-icon tone-amber" />
                    <h3 className="profile-review-group-title">Statutory & Tax Details</h3>
                    <span className="profile-review-count-badge">{statutoryFields} updated</span>
                  </div>
                  <div className="profile-review-grid">
                    {(!showOnlyModified || isMod("taxIdentifier")) &&
                      hasValue(payload.taxIdentifier) && (
                        <ModifiedFieldItem
                          label="PAN / Tax ID"
                          value={String(payload.taxIdentifier).toUpperCase()}
                          isMonospace
                          isModified={isMod("taxIdentifier")}
                        />
                      )}
                    {(!showOnlyModified || isMod("uan")) && hasValue(payload.uan) && (
                      <ModifiedFieldItem
                        label="Universal Account Number (UAN)"
                        value={String(payload.uan)}
                        isMonospace
                        isModified={isMod("uan")}
                      />
                    )}
                    {(!showOnlyModified || isMod("pfNumber")) && hasValue(payload.pfNumber) && (
                      <ModifiedFieldItem
                        label="Provident Fund (PF)"
                        value={String(payload.pfNumber)}
                        isMonospace
                        isModified={isMod("pfNumber")}
                      />
                    )}
                    {(!showOnlyModified || isMod("esicNumber")) && hasValue(payload.esicNumber) && (
                      <ModifiedFieldItem
                        label="ESIC Number"
                        value={String(payload.esicNumber)}
                        isMonospace
                        isModified={isMod("esicNumber")}
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Identity Details Group */}
              {hasIdentity && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <BadgeCheck size={16} className="profile-review-card-icon tone-purple" />
                    <h3 className="profile-review-group-title">Identity & Government Proof</h3>
                    <span className="profile-review-count-badge">{identityFields} updated</span>
                  </div>
                  <div className="profile-review-grid">
                    {(!showOnlyModified || isMod("identityDocumentType")) &&
                      hasValue(payload.identityDocumentType) && (
                        <ModifiedFieldItem
                          label="Document Type"
                          value={identityDocumentTypeLabel(String(payload.identityDocumentType))}
                          isModified={isMod("identityDocumentType")}
                        />
                      )}
                    {(!showOnlyModified || isMod("governmentId")) &&
                      hasValue(payload.governmentId) && (
                        <ModifiedFieldItem
                          label="Document / ID Number"
                          value={String(payload.governmentId)}
                          isMonospace
                          isModified={isMod("governmentId")}
                        />
                      )}
                    {(!showOnlyModified || isMod("identityIssuingCountry")) &&
                      hasValue(payload.identityIssuingCountry) && (
                        <ModifiedFieldItem
                          label="Issuing Country"
                          value={formatCountry(payload.identityIssuingCountry)}
                          isModified={isMod("identityIssuingCountry")}
                        />
                      )}
                    {(!showOnlyModified || isMod("identityExpiresOn")) &&
                      hasValue(payload.identityExpiresOn) && (
                        <ModifiedFieldItem
                          label="Expiry Date"
                          value={formatPrettyDate(payload.identityExpiresOn)}
                          isModified={isMod("identityExpiresOn")}
                        />
                      )}
                  </div>
                </div>
              )}

              {/* Other Custom Fields */}
              {otherEntries.length > 0 && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <h3 className="profile-review-group-title">Additional Details</h3>
                    <span className="profile-review-count-badge">
                      {otherEntries.length} updated
                    </span>
                  </div>
                  <div className="profile-review-grid">
                    {otherEntries.map(([key, val]) => (
                      <ModifiedFieldItem
                        key={key}
                        label={humanizeKey(key)}
                        value={typeof val === "boolean" ? (val ? "Yes" : "No") : String(val)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Actions */}
        {!rejectingMode && (
          <div className="profile-review-actions">
            <button
              type="button"
              className="profile-change-btn is-reject-outline"
              disabled={deciding}
              onClick={() => setRejectingMode(true)}
            >
              <X size={15} /> Reject Request
            </button>
            <div className="profile-review-actions-right">
              <button
                type="button"
                className="profile-change-btn is-ghost"
                disabled={deciding}
                onClick={onClose}
              >
                Close
              </button>
              <button
                type="button"
                className="profile-change-btn is-approve"
                disabled={deciding}
                onClick={onApprove}
              >
                <Check size={16} strokeWidth={2.5} />
                {deciding ? "Approving…" : "Approve Changes"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
