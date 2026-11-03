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
    .replace(/([A-Z])/g, " $1")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getProfileChangeSummary(payload: Record<string, unknown> | null | undefined): {
  tags: Array<{ label: string; tone: "blue" | "purple" | "green" | "amber" | "indigo" }>;
  previewText: string;
} {
  if (!payload || typeof payload !== "object") {
    return { tags: [], previewText: "Profile update request" };
  }

  const tags: Array<{ label: string; tone: "blue" | "purple" | "green" | "amber" | "indigo" }> = [];
  const textParts: string[] = [];

  const hasAddress = Boolean(
    payload.addressLine1 || payload.city || payload.state || payload.postalCode,
  );
  const hasPermanent = Boolean(
    payload.permanentAddressLine1 || payload.permanentCity || payload.permanentState,
  );
  const hasEmergency = Boolean(payload.emergencyContactName || payload.emergencyContactPhone);
  const hasPersonal = Boolean(
    payload.dateOfBirth ||
    payload.gender ||
    payload.maritalStatus ||
    payload.bloodGroup ||
    payload.nationality ||
    payload.personalEmail,
  );
  const hasBank = Boolean(payload.bankName || payload.bankAccountNumber || payload.bankCode);
  const hasStatutory = Boolean(
    payload.taxIdentifier || payload.uan || payload.pfNumber || payload.esicNumber,
  );
  const hasIdentity = Boolean(payload.identityDocumentType || payload.governmentId);

  if (hasPersonal) tags.push({ label: "Personal Details", tone: "blue" });
  if (hasEmergency) tags.push({ label: "Emergency Contact", tone: "purple" });
  if (hasAddress) tags.push({ label: "Current Address", tone: "indigo" });
  if (hasPermanent) tags.push({ label: "Permanent Address", tone: "indigo" });
  if (hasBank) tags.push({ label: "Bank Account", tone: "green" });
  if (hasStatutory) tags.push({ label: "Tax & Statutory", tone: "amber" });
  if (hasIdentity) tags.push({ label: "Identity Proof", tone: "purple" });

  if (payload.city || payload.state) {
    const loc = [payload.city, payload.state].filter(Boolean).join(", ");
    textParts.push(`Address: ${loc}`);
  }
  if (payload.emergencyContactName) {
    const rel = payload.emergencyContactRelation ? ` (${payload.emergencyContactRelation})` : "";
    textParts.push(`Emergency: ${payload.emergencyContactName}${rel}`);
  }
  if (payload.dateOfBirth) {
    textParts.push(`DOB: ${formatPrettyDate(payload.dateOfBirth)}`);
  }
  if (payload.bloodGroup) {
    textParts.push(`Blood: ${String(payload.bloodGroup).toUpperCase()}`);
  }
  if (payload.taxIdentifier) {
    textParts.push(`PAN: ${String(payload.taxIdentifier).toUpperCase()}`);
  }
  if (payload.bankName) {
    textParts.push(`Bank: ${String(payload.bankName)}`);
  }

  if (!textParts.length) {
    const keys = Object.keys(payload);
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
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  isMonospace?: boolean;
  isTag?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div className="profile-review-item is-modified">
      <div className="profile-review-field-header">
        <span className="profile-review-field-label">{label}</span>
        <span className="profile-review-change-tag">Updated</span>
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

  const hasAddress = Boolean(
    hasValue(payload.addressLine1) ||
    hasValue(payload.addressLine2) ||
    hasValue(payload.city) ||
    hasValue(payload.state) ||
    hasValue(payload.postalCode) ||
    hasValue(payload.country),
  );
  const hasPermanent = Boolean(
    hasValue(payload.permanentAddressLine1) ||
    hasValue(payload.permanentAddressLine2) ||
    hasValue(payload.permanentCity) ||
    hasValue(payload.permanentState) ||
    hasValue(payload.permanentPostalCode) ||
    hasValue(payload.permanentCountry),
  );
  const hasEmergency = Boolean(
    hasValue(payload.emergencyContactName) ||
    hasValue(payload.emergencyContactPhone) ||
    hasValue(payload.emergencyContactRelation) ||
    hasValue(payload.emergencyContactAddress),
  );
  const hasPersonal = Boolean(
    hasValue(payload.dateOfBirth) ||
    hasValue(payload.gender) ||
    hasValue(payload.maritalStatus) ||
    hasValue(payload.bloodGroup) ||
    hasValue(payload.nationality) ||
    hasValue(payload.personalEmail) ||
    hasValue(payload.phone) ||
    hasValue(payload.alternatePhone) ||
    hasValue(payload.preferredName),
  );
  const hasBank = Boolean(
    hasValue(payload.bankName) ||
    hasValue(payload.bankAccountHolderName) ||
    hasValue(payload.bankAccountNumber) ||
    hasValue(payload.bankCode) ||
    hasValue(payload.bankBranch) ||
    hasValue(payload.bankAccountType),
  );
  const hasStatutory = Boolean(
    hasValue(payload.taxIdentifier) ||
    hasValue(payload.uan) ||
    hasValue(payload.pfNumber) ||
    hasValue(payload.esicNumber),
  );
  const hasIdentity = Boolean(
    hasValue(payload.identityDocumentType) ||
    hasValue(payload.governmentId) ||
    hasValue(payload.identityIssuingCountry) ||
    hasValue(payload.identityExpiresOn),
  );

  const recognizedKeys = new Set([
    "addressLine1",
    "addressLine2",
    "city",
    "state",
    "postalCode",
    "country",
    "permanentAddressLine1",
    "permanentAddressLine2",
    "permanentCity",
    "permanentState",
    "permanentPostalCode",
    "permanentCountry",
    "emergencyContactName",
    "emergencyContactPhone",
    "emergencyContactRelation",
    "emergencyContactAddress",
    "dateOfBirth",
    "gender",
    "maritalStatus",
    "bloodGroup",
    "nationality",
    "personalEmail",
    "phone",
    "alternatePhone",
    "preferredName",
    "bankName",
    "bankAccountHolderName",
    "bankAccountNumber",
    "bankCode",
    "bankBranch",
    "bankAccountType",
    "taxIdentifier",
    "uan",
    "pfNumber",
    "esicNumber",
    "identityDocumentType",
    "governmentId",
    "identityIssuingCountry",
    "identityExpiresOn",
  ]);

  const otherEntries = Object.entries(payload).filter(
    ([k, v]) => !recognizedKeys.has(k) && hasValue(v),
  );

  const personalFields = [
    payload.dateOfBirth,
    payload.gender,
    payload.maritalStatus,
    payload.bloodGroup,
    payload.nationality,
    payload.personalEmail,
    payload.phone,
    payload.alternatePhone,
    payload.preferredName,
  ].filter(hasValue).length;

  const emergencyFields = [
    payload.emergencyContactName,
    payload.emergencyContactPhone,
    payload.emergencyContactRelation,
    payload.emergencyContactAddress,
  ].filter(hasValue).length;

  const addressFields = [
    payload.addressLine1,
    payload.addressLine2,
    payload.city,
    payload.state,
    payload.postalCode,
    payload.country,
  ].filter(hasValue).length;

  const permanentFields = [
    payload.permanentAddressLine1,
    payload.permanentAddressLine2,
    payload.permanentCity,
    payload.permanentState,
    payload.permanentPostalCode,
    payload.permanentCountry,
  ].filter(hasValue).length;

  const bankFields = [
    payload.bankName,
    payload.bankAccountHolderName,
    payload.bankAccountNumber,
    payload.bankCode,
    payload.bankBranch,
    payload.bankAccountType,
  ].filter(hasValue).length;

  const statutoryFields = [
    payload.taxIdentifier,
    payload.uan,
    payload.pfNumber,
    payload.esicNumber,
  ].filter(hasValue).length;

  const identityFields = [
    payload.identityDocumentType,
    payload.governmentId,
    payload.identityIssuingCountry,
    payload.identityExpiresOn,
  ].filter(hasValue).length;

  const totalModifiedCount =
    personalFields +
    emergencyFields +
    addressFields +
    permanentFields +
    bankFields +
    statutoryFields +
    identityFields +
    otherEntries.length;

  const [showOnlyModified, setShowOnlyModified] = useState(true);

  const hasAnyChanges =
    hasPersonal ||
    hasEmergency ||
    hasAddress ||
    hasPermanent ||
    hasBank ||
    hasStatutory ||
    hasIdentity ||
    otherEntries.length > 0;

  const sectionDisplayName =
    request.section === "personal"
      ? "Personal Details"
      : request.section === "statutory"
        ? "Statutory & Tax"
        : request.section === "bank"
          ? "Bank Details"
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
                    {hasValue(payload.dateOfBirth) && (
                      <ModifiedFieldItem
                        label="Date of Birth"
                        value={formatPrettyDate(payload.dateOfBirth)}
                        sub={
                          calculateAge(payload.dateOfBirth)
                            ? `(${calculateAge(payload.dateOfBirth)})`
                            : undefined
                        }
                      />
                    )}
                    {hasValue(payload.gender) && (
                      <ModifiedFieldItem label="Gender" value={capitalizeFirst(payload.gender)} />
                    )}
                    {hasValue(payload.maritalStatus) && (
                      <ModifiedFieldItem
                        label="Marital Status"
                        value={capitalizeFirst(payload.maritalStatus)}
                      />
                    )}
                    {hasValue(payload.bloodGroup) && (
                      <ModifiedFieldItem
                        label="Blood Group"
                        value={String(payload.bloodGroup).toUpperCase()}
                        isTag
                      />
                    )}
                    {hasValue(payload.nationality) && (
                      <ModifiedFieldItem label="Nationality" value={String(payload.nationality)} />
                    )}
                    {hasValue(payload.personalEmail) && (
                      <ModifiedFieldItem
                        label="Personal Email"
                        value={String(payload.personalEmail)}
                      />
                    )}
                    {hasValue(payload.phone) && (
                      <ModifiedFieldItem
                        label="Phone"
                        value={String(payload.phone)}
                        icon={<Phone size={13} className="text-muted" />}
                      />
                    )}
                    {hasValue(payload.alternatePhone) && (
                      <ModifiedFieldItem
                        label="Alternate Phone"
                        value={String(payload.alternatePhone)}
                        icon={<Phone size={13} className="text-muted" />}
                      />
                    )}
                    {hasValue(payload.preferredName) && (
                      <ModifiedFieldItem
                        label="Preferred Name"
                        value={String(payload.preferredName)}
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
                    {hasValue(payload.emergencyContactName) && (
                      <ModifiedFieldItem
                        label="Contact Name"
                        value={String(payload.emergencyContactName)}
                      />
                    )}
                    {hasValue(payload.emergencyContactRelation) && (
                      <ModifiedFieldItem
                        label="Relationship"
                        value={capitalizeFirst(payload.emergencyContactRelation)}
                      />
                    )}
                    {hasValue(payload.emergencyContactPhone) && (
                      <ModifiedFieldItem
                        label="Contact Phone"
                        value={String(payload.emergencyContactPhone)}
                        icon={<Phone size={13} className="text-muted" />}
                      />
                    )}
                    {hasValue(payload.emergencyContactAddress) && (
                      <div style={{ gridColumn: "1 / -1" }}>
                        <ModifiedFieldItem
                          label="Contact Address"
                          value={String(payload.emergencyContactAddress)}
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
                  <div className="profile-review-address-block is-modified">
                    <div
                      className="profile-review-field-header"
                      style={{ marginBottom: "0.25rem" }}
                    >
                      <span className="profile-review-field-label">Updated Address</span>
                      <span className="profile-review-change-tag">Updated</span>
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
                  <div className="profile-review-address-block is-modified">
                    <div
                      className="profile-review-field-header"
                      style={{ marginBottom: "0.25rem" }}
                    >
                      <span className="profile-review-field-label">Updated Address</span>
                      <span className="profile-review-change-tag">Updated</span>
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
                    {hasValue(payload.bankName) && (
                      <ModifiedFieldItem label="Bank Name" value={String(payload.bankName)} />
                    )}
                    {hasValue(payload.bankAccountHolderName) && (
                      <ModifiedFieldItem
                        label="Account Holder"
                        value={String(payload.bankAccountHolderName)}
                      />
                    )}
                    {hasValue(payload.bankAccountNumber) && (
                      <ModifiedFieldItem
                        label="Account Number"
                        value={String(payload.bankAccountNumber)}
                        isMonospace
                      />
                    )}
                    {hasValue(payload.bankCode) && (
                      <ModifiedFieldItem
                        label="IFSC / Bank Code"
                        value={String(payload.bankCode).toUpperCase()}
                        isMonospace
                      />
                    )}
                    {hasValue(payload.bankBranch) && (
                      <ModifiedFieldItem label="Branch" value={String(payload.bankBranch)} />
                    )}
                    {hasValue(payload.bankAccountType) && (
                      <ModifiedFieldItem
                        label="Account Type"
                        value={capitalizeFirst(payload.bankAccountType)}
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
                    {hasValue(payload.taxIdentifier) && (
                      <ModifiedFieldItem
                        label="PAN / Tax ID"
                        value={String(payload.taxIdentifier).toUpperCase()}
                        isMonospace
                      />
                    )}
                    {hasValue(payload.uan) && (
                      <ModifiedFieldItem
                        label="Universal Account Number (UAN)"
                        value={String(payload.uan)}
                        isMonospace
                      />
                    )}
                    {hasValue(payload.pfNumber) && (
                      <ModifiedFieldItem
                        label="Provident Fund (PF)"
                        value={String(payload.pfNumber)}
                        isMonospace
                      />
                    )}
                    {hasValue(payload.esicNumber) && (
                      <ModifiedFieldItem
                        label="ESIC Number"
                        value={String(payload.esicNumber)}
                        isMonospace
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
                    {hasValue(payload.identityDocumentType) && (
                      <ModifiedFieldItem
                        label="Document Type"
                        value={humanizeKey(String(payload.identityDocumentType))}
                      />
                    )}
                    {hasValue(payload.governmentId) && (
                      <ModifiedFieldItem
                        label="Document / ID Number"
                        value={String(payload.governmentId)}
                        isMonospace
                      />
                    )}
                    {hasValue(payload.identityIssuingCountry) && (
                      <ModifiedFieldItem
                        label="Issuing Country"
                        value={formatCountry(payload.identityIssuingCountry)}
                      />
                    )}
                    {hasValue(payload.identityExpiresOn) && (
                      <ModifiedFieldItem
                        label="Expiry Date"
                        value={formatPrettyDate(payload.identityExpiresOn)}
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
