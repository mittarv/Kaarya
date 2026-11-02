import { useMemo, useState } from "react";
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
  User,
  X,
} from "lucide-react";
import type { PendingProfileChangeRequest } from "../lib/types";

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
    payload.addressLine1 || payload.city || payload.state || payload.postalCode || payload.country,
  );
  const hasPermanent = Boolean(
    payload.permanentAddressLine1 ||
    payload.permanentCity ||
    payload.permanentState ||
    payload.permanentPostalCode ||
    payload.permanentCountry,
  );
  const hasEmergency = Boolean(
    payload.emergencyContactName ||
    payload.emergencyContactPhone ||
    payload.emergencyContactRelation ||
    payload.emergencyContactAddress,
  );
  const hasPersonal = Boolean(
    payload.dateOfBirth ||
    payload.gender ||
    payload.maritalStatus ||
    payload.bloodGroup ||
    payload.nationality ||
    payload.personalEmail ||
    payload.phone ||
    payload.alternatePhone ||
    payload.preferredName,
  );
  const hasBank = Boolean(
    payload.bankName ||
    payload.bankAccountHolderName ||
    payload.bankAccountNumber ||
    payload.bankCode ||
    payload.bankBranch ||
    payload.bankAccountType,
  );
  const hasStatutory = Boolean(
    payload.taxIdentifier || payload.uan || payload.pfNumber || payload.esicNumber,
  );
  const hasIdentity = Boolean(
    payload.identityDocumentType ||
    payload.governmentId ||
    payload.identityIssuingCountry ||
    payload.identityExpiresOn,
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

  const otherEntries = Object.entries(payload).filter(([k]) => !recognizedKeys.has(k));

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
              {/* Personal Information Group */}
              {hasPersonal && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <User size={16} className="profile-review-card-icon tone-blue" />
                    <h3 className="profile-review-group-title">Personal Information</h3>
                  </div>
                  <div className="profile-review-grid">
                    {payload.dateOfBirth !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Date of Birth</span>
                        <div className="profile-review-field-value">
                          {formatPrettyDate(payload.dateOfBirth)}
                          {calculateAge(payload.dateOfBirth) && (
                            <span className="profile-review-field-sub">
                              {" "}
                              ({calculateAge(payload.dateOfBirth)})
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    {payload.gender !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Gender</span>
                        <div className="profile-review-field-value">
                          {capitalizeFirst(payload.gender)}
                        </div>
                      </div>
                    )}
                    {payload.maritalStatus !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Marital Status</span>
                        <div className="profile-review-field-value">
                          {capitalizeFirst(payload.maritalStatus)}
                        </div>
                      </div>
                    )}
                    {payload.bloodGroup !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Blood Group</span>
                        <div className="profile-review-field-value">
                          <span className="profile-review-tag-pill">
                            {String(payload.bloodGroup).toUpperCase()}
                          </span>
                        </div>
                      </div>
                    )}
                    {payload.nationality !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Nationality</span>
                        <div className="profile-review-field-value">
                          {String(payload.nationality || "—")}
                        </div>
                      </div>
                    )}
                    {payload.personalEmail !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Personal Email</span>
                        <div className="profile-review-field-value">
                          {String(payload.personalEmail || "—")}
                        </div>
                      </div>
                    )}
                    {payload.phone !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Phone</span>
                        <div className="profile-review-field-value">
                          {String(payload.phone || "—")}
                        </div>
                      </div>
                    )}
                    {payload.alternatePhone !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Alternate Phone</span>
                        <div className="profile-review-field-value">
                          {String(payload.alternatePhone || "—")}
                        </div>
                      </div>
                    )}
                    {payload.preferredName !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Preferred Name</span>
                        <div className="profile-review-field-value">
                          {String(payload.preferredName || "—")}
                        </div>
                      </div>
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
                  </div>
                  <div className="profile-review-grid">
                    <div className="profile-review-item">
                      <span className="profile-review-field-label">Contact Name</span>
                      <div className="profile-review-field-value">
                        {String(payload.emergencyContactName || "—")}
                      </div>
                    </div>
                    <div className="profile-review-item">
                      <span className="profile-review-field-label">Relationship</span>
                      <div className="profile-review-field-value">
                        {capitalizeFirst(payload.emergencyContactRelation)}
                      </div>
                    </div>
                    <div className="profile-review-item">
                      <span className="profile-review-field-label">Contact Phone</span>
                      <div
                        className="profile-review-field-value"
                        style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}
                      >
                        <Phone size={13} className="text-muted" />
                        {String(payload.emergencyContactPhone || "—")}
                      </div>
                    </div>
                    {Boolean(payload.emergencyContactAddress) && (
                      <div className="profile-review-item" style={{ gridColumn: "1 / -1" }}>
                        <span className="profile-review-field-label">Contact Address</span>
                        <div className="profile-review-field-value">
                          {String(payload.emergencyContactAddress)}
                        </div>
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
                  </div>
                  <div className="profile-review-address-block">
                    <div className="profile-review-address-line">
                      {[payload.addressLine1, payload.addressLine2].filter(Boolean).join(", ") ||
                        "—"}
                    </div>
                    <div className="profile-review-address-line">
                      {[payload.city, payload.state].filter(Boolean).join(", ")}
                      {payload.postalCode ? ` - ${payload.postalCode}` : ""}
                    </div>
                    {Boolean(payload.country) && (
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
                  </div>
                  <div className="profile-review-address-block">
                    <div className="profile-review-address-line">
                      {[payload.permanentAddressLine1, payload.permanentAddressLine2]
                        .filter(Boolean)
                        .join(", ") || "—"}
                    </div>
                    <div className="profile-review-address-line">
                      {[payload.permanentCity, payload.permanentState].filter(Boolean).join(", ")}
                      {payload.permanentPostalCode ? ` - ${payload.permanentPostalCode}` : ""}
                    </div>
                    {Boolean(payload.permanentCountry) && (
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
                  </div>
                  <div className="profile-review-grid">
                    {payload.bankName !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Bank Name</span>
                        <div className="profile-review-field-value">
                          {String(payload.bankName || "—")}
                        </div>
                      </div>
                    )}
                    {payload.bankAccountHolderName !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Account Holder</span>
                        <div className="profile-review-field-value">
                          {String(payload.bankAccountHolderName || "—")}
                        </div>
                      </div>
                    )}
                    {payload.bankAccountNumber !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Account Number</span>
                        <div
                          className="profile-review-field-value"
                          style={{ fontFamily: "monospace" }}
                        >
                          {String(payload.bankAccountNumber || "—")}
                        </div>
                      </div>
                    )}
                    {payload.bankCode !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">IFSC / Bank Code</span>
                        <div
                          className="profile-review-field-value"
                          style={{ fontFamily: "monospace" }}
                        >
                          {String(payload.bankCode || "—")}
                        </div>
                      </div>
                    )}
                    {payload.bankBranch !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Branch</span>
                        <div className="profile-review-field-value">
                          {String(payload.bankBranch || "—")}
                        </div>
                      </div>
                    )}
                    {payload.bankAccountType !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Account Type</span>
                        <div className="profile-review-field-value">
                          {capitalizeFirst(payload.bankAccountType)}
                        </div>
                      </div>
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
                  </div>
                  <div className="profile-review-grid">
                    {payload.taxIdentifier !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">PAN / Tax ID</span>
                        <div
                          className="profile-review-field-value"
                          style={{ fontFamily: "monospace" }}
                        >
                          {String(payload.taxIdentifier || "—").toUpperCase()}
                        </div>
                      </div>
                    )}
                    {payload.uan !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">
                          Universal Account Number (UAN)
                        </span>
                        <div className="profile-review-field-value">
                          {String(payload.uan || "—")}
                        </div>
                      </div>
                    )}
                    {payload.pfNumber !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Provident Fund (PF)</span>
                        <div className="profile-review-field-value">
                          {String(payload.pfNumber || "—")}
                        </div>
                      </div>
                    )}
                    {payload.esicNumber !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">ESIC Number</span>
                        <div className="profile-review-field-value">
                          {String(payload.esicNumber || "—")}
                        </div>
                      </div>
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
                  </div>
                  <div className="profile-review-grid">
                    {payload.identityDocumentType !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Document Type</span>
                        <div className="profile-review-field-value">
                          {humanizeKey(String(payload.identityDocumentType))}
                        </div>
                      </div>
                    )}
                    {payload.governmentId !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Document / ID Number</span>
                        <div
                          className="profile-review-field-value"
                          style={{ fontFamily: "monospace" }}
                        >
                          {String(payload.governmentId || "—")}
                        </div>
                      </div>
                    )}
                    {payload.identityIssuingCountry !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Issuing Country</span>
                        <div className="profile-review-field-value">
                          {formatCountry(payload.identityIssuingCountry)}
                        </div>
                      </div>
                    )}
                    {payload.identityExpiresOn !== undefined && (
                      <div className="profile-review-item">
                        <span className="profile-review-field-label">Expiry Date</span>
                        <div className="profile-review-field-value">
                          {formatPrettyDate(payload.identityExpiresOn)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Other Custom Fields */}
              {otherEntries.length > 0 && (
                <div className="profile-review-card">
                  <div className="profile-review-card-head">
                    <h3 className="profile-review-group-title">Additional Details</h3>
                  </div>
                  <div className="profile-review-grid">
                    {otherEntries.map(([key, val]) => (
                      <div key={key} className="profile-review-item">
                        <span className="profile-review-field-label">{humanizeKey(key)}</span>
                        <div className="profile-review-field-value">
                          {typeof val === "boolean" ? (val ? "Yes" : "No") : String(val ?? "—")}
                        </div>
                      </div>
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
