import { AlertCircle, ArrowLeft, CheckCircle2, Clock, Info, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { ExitCase, ExitCaseStatus, ExitFieldDefinition } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import FilePicker from "../ui/FilePicker";
import LoadingMark from "../ui/LoadingMark";
import TypingLoader from "../ui/TypingLoader";

const STAGES: Array<{ key: ExitCaseStatus; label: string }> = [
  { key: "draft", label: "Draft / Submitted" },
  { key: "acknowledged", label: "Acknowledged" },
  { key: "notice", label: "Notice Period" },
  { key: "clearance", label: "Clearance" },
  { key: "settlement", label: "Settlement" },
  { key: "closed", label: "Closed" },
];

const stageIndex = (status: ExitCaseStatus) => STAGES.findIndex((s) => s.key === status);

export default function OrgVoluntaryExitPage() {
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [activeCase, setActiveCase] = useState<ExitCase | null>(null);
  const [pastCases, setPastCases] = useState<ExitCase[]>([]);
  const [fields, setFields] = useState<ExitFieldDefinition[]>([]);
  const [noticePreview, setNoticePreview] = useState<{
    applicableNoticeDays: number;
    earliestRelievingDate: string;
  } | null>(null);

  // Form state
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [fileValues, setFileValues] = useState<Record<string, File | null>>({});
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("../");
    }
  };

  const loadData = useCallback(async () => {
    try {
      const casesRes = await api<{ success: true; data: ExitCase[] }>(
        "/api/org/exit/cases?mine=true",
      );
      const cases = casesRes.data || [];
      const current = cases.find((c) => c.status !== "closed") || null;
      const closed = cases.filter((c) => c.status === "closed");
      setActiveCase(current);
      setPastCases(closed);

      if (!current) {
        // Fetch notice preview and voluntary fields for submission form
        const [previewRes, fieldsRes] = await Promise.all([
          api<{
            success: true;
            data: { applicableNoticeDays: number; earliestRelievingDate: string };
          }>("/api/org/exit/notice-preview"),
          api<{ success: true; data: ExitFieldDefinition[] }>(
            "/api/org/exit/field-definitions?exitType=voluntary&activeOnly=true",
          ),
        ]);
        setNoticePreview(previewRes.data);
        setLastWorkingDay(previewRes.data.earliestRelievingDate);
        const empFields = (fieldsRes.data || []).filter(
          (f) => !f.isLocked && (f.visibility === "employee" || f.visibility === "both"),
        );
        setFields(empFields);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load exit details.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lastWorkingDay) {
      showError("Please specify your proposed last working day.");
      return;
    }

    // Validate required fields and data formats
    for (const field of fields) {
      const val = formValues[field.key];
      if (field.required && !field.isLocked) {
        const missingFile = field.fieldType === "file" && !fileValues[field.key];
        if (
          missingFile ||
          (field.fieldType !== "file" &&
            (val === undefined ||
              val === null ||
              val === "" ||
              (typeof val === "string" && !val.trim())))
        ) {
          showError(`Please fill in required field: ${field.label}`);
          return;
        }
      }
      if (val !== undefined && val !== null && val !== "") {
        if (field.fieldType === "number") {
          const num = Number(val);
          if (isNaN(num)) {
            showError(`${field.label} must be a valid number.`);
            return;
          }
        }
        if (field.fieldType === "text" || field.fieldType === "textarea") {
          if (typeof val === "string" && val.length > 2000) {
            showError(`${field.label} cannot exceed 2000 characters.`);
            return;
          }
        }
      }
    }

    setConfirmOpen(true);
  };

  const confirmSubmission = async () => {
    setSubmitting(true);
    try {
      const res = await api<{ success: true; message: string; data: ExitCase }>(
        "/api/org/exit/cases/voluntary",
        {
          method: "POST",
          body: JSON.stringify({
            lastWorkingDay,
            values: Object.fromEntries(
              Object.entries(formValues).filter(
                ([key]) => fields.find((field) => field.key === key)?.fieldType !== "file",
              ),
            ),
          }),
        },
      );
      const caseId = res.data?.id;
      if (caseId) {
        for (const [key, file] of Object.entries(fileValues)) {
          if (!file) continue;
          try {
            const form = new FormData();
            form.append("document", file);
            form.append("title", file.name);
            form.append("fieldKey", key);
            await api(`/api/org/exit/cases/${caseId}/documents`, {
              method: "POST",
              body: form,
            });
          } catch (uploadErr) {
            console.error("Failed to upload exit document:", uploadErr);
          }
        }
      }
      showSuccess("Your resignation has been submitted for review.");
      setConfirmOpen(false);
      void loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to submit resignation.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingMark label="Loading exit details" />;
  }

  // Active Exit Case Tracking View
  if (activeCase) {
    const currentIdx = stageIndex(activeCase.status);
    const clearance = activeCase.clearanceRun;
    const settlement = activeCase.settlementCase;

    return (
      <div className="org-stack org-stack-compact">
        <header className="app-hero">
          <div className="badge-line">
            <span className="status-pill is-attention">Exit in Progress</span>
            <span className="badge is-info">Voluntary Exit</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <button
              type="button"
              className="employee-view-back"
              onClick={handleBack}
              aria-label="Back"
              title="Go back"
            >
              <ArrowLeft size={16} strokeWidth={2.2} aria-hidden />
            </button>
            <h1 style={{ margin: 0 }}>Voluntary Exit Status</h1>
          </div>
        </header>

        {/* Pipeline Stepper */}
        <section className="card">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Exit Pipeline</h2>
              <p className="hint">Your case progresses through each stage sequentially.</p>
            </div>
          </div>
          <div
            className="exit-pipeline-stepper"
            style={{ display: "flex", gap: "1rem", flexWrap: "wrap", margin: "1rem 0" }}
          >
            {STAGES.map((stage, idx) => {
              const isPast = idx < currentIdx;
              const isCurrent = idx === currentIdx;
              return (
                <div
                  key={stage.key}
                  style={{
                    flex: "1 1 140px",
                    padding: "0.75rem",
                    borderRadius: "8px",
                    border: isCurrent ? "2px solid var(--primary)" : "1px solid var(--line)",
                    backgroundColor: isCurrent
                      ? "color-mix(in srgb, var(--primary) 8%, var(--surface))"
                      : isPast
                        ? "var(--success-surface)"
                        : "transparent",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      marginBottom: "0.25rem",
                    }}
                  >
                    {isPast ? (
                      <CheckCircle2 size={18} style={{ color: "var(--success)" }} />
                    ) : isCurrent ? (
                      <Clock size={18} style={{ color: "var(--primary)" }} />
                    ) : (
                      <div
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: "50%",
                          border: "1px solid var(--line)",
                        }}
                      />
                    )}
                    <span
                      style={{
                        fontWeight: isCurrent ? 600 : 500,
                        fontSize: "0.875rem",
                        color: isCurrent ? "var(--primary)" : "inherit",
                      }}
                    >
                      {stage.label}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--muted)" }}>
                    {isPast ? "Completed" : isCurrent ? "In Progress" : "Upcoming"}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Case Details Card */}
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Key Dates &amp; Details</h2>
            </div>
          </div>
          <dl
            className="offboard-meta"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "1rem",
            }}
          >
            <div>
              <dt>Proposed Last Working Day</dt>
              <dd style={{ fontWeight: 600 }}>
                {activeCase.lastWorkingDay ? formatDmy(activeCase.lastWorkingDay) : "—"}
              </dd>
            </div>
            <div>
              <dt>Notice Period Required</dt>
              <dd style={{ fontWeight: 600 }}>{activeCase.noticeDays} days</dd>
            </div>
            <div>
              <dt>Submitted On</dt>
              <dd>{formatDmy(activeCase.createdAt)}</dd>
            </div>
            <div>
              <dt>Acknowledged</dt>
              <dd>
                {activeCase.acknowledgedAt
                  ? `Yes, on ${formatDmy(activeCase.acknowledgedAt)}`
                  : "Pending HR acknowledgment"}
              </dd>
            </div>
          </dl>
        </section>

        {/* Dynamic Field Values Submitted */}
        {activeCase.fieldValues && activeCase.fieldValues.length > 0 && (
          <section className="card card-compact">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>Submitted Information</h2>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              {activeCase.fieldValues.map((fv) => (
                <div
                  key={fv.id}
                  style={{
                    borderBottom: "1px solid var(--line)",
                    paddingBottom: "0.5rem",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--muted)",
                      display: "block",
                    }}
                  >
                    {fv.definition.label}
                  </span>
                  <span style={{ fontSize: "0.95rem", fontWeight: 500 }}>
                    {fv.valueText ||
                      (fv.valueNumber !== null ? String(fv.valueNumber) : null) ||
                      (fv.valueDate ? formatDmy(fv.valueDate) : null) ||
                      (fv.valueBool !== null ? (fv.valueBool ? "Yes" : "No") : null) ||
                      (fv.documentId ? "Document attached" : null) ||
                      "—"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Clearance Run Status */}
        {clearance && (
          <section className="card card-compact">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>Exit Clearance Checklist</h2>
                <p className="hint">
                  {clearance.status === "completed"
                    ? "All clearance requirements have been fulfilled."
                    : "Outstanding items requiring handover or return before final settlement."}
                </p>
              </div>
              <span
                className={`status-pill ${clearance.status === "completed" ? "is-success" : "is-attention"}`}
              >
                {clearance.status === "completed" ? "Cleared" : "Pending Action"}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {clearance.items.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "0.75rem",
                    borderRadius: "6px",
                    background: "color-mix(in srgb, var(--line) 15%, var(--surface))",
                    border: "1px solid var(--line)",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <strong style={{ fontSize: "0.9rem" }}>{item.title}</strong>
                      {item.required && <span className="badge is-danger">Required</span>}
                    </div>
                    {item.description && (
                      <p
                        style={{
                          margin: "0.25rem 0 0",
                          fontSize: "0.8rem",
                          color: "var(--muted)",
                        }}
                      >
                        {item.description}
                      </p>
                    )}
                    {item.actionNote && (
                      <p
                        style={{
                          margin: "0.25rem 0 0",
                          fontSize: "0.75rem",
                          color: "var(--muted)",
                          fontStyle: "italic",
                        }}
                      >
                        Note: {item.actionNote}
                      </p>
                    )}
                  </div>
                  <div>
                    <span
                      className={`badge ${
                        item.status === "done"
                          ? "is-success"
                          : item.status === "waived"
                            ? "is-warning"
                            : "is-attention"
                      }`}
                    >
                      {item.status.toUpperCase()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Settlement Summary */}
        {settlement && (
          <section className="card card-compact">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>Final Settlement</h2>
                <p className="hint">
                  {settlement.status === "completed"
                    ? "Full and final settlement has been verified and processed."
                    : "Finance is reviewing pending dues, encashment, and settlement calculations."}
                </p>
              </div>
              <span
                className={`status-pill ${settlement.status === "completed" ? "is-success" : "is-attention"}`}
              >
                {settlement.status === "completed" ? "Processed" : "In Review"}
              </span>
            </div>
            {settlement.amounts && settlement.amounts.netPayable !== undefined && (
              <div style={{ padding: "0.5rem 0" }}>
                <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--muted)" }}>Net Payable</p>
                <p style={{ margin: 0, fontSize: "1.5rem", fontWeight: 700 }}>
                  {settlement.amounts.currency || "INR"}{" "}
                  {settlement.amounts.netPayable.toLocaleString()}
                </p>
              </div>
            )}
          </section>
        )}
      </div>
    );
  }

  // Submission Form View
  return (
    <div className="org-stack org-stack-compact">
      <header className="app-hero">
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <button
            type="button"
            className="employee-view-back"
            onClick={handleBack}
            aria-label="Back"
            title="Go back"
          >
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden />
          </button>
          <h1 style={{ margin: 0 }}>Submit Voluntary Exit</h1>
        </div>
      </header>

      {noticePreview && (
        <div
          style={{
            padding: "1rem",
            borderRadius: "8px",
            background: "color-mix(in srgb, var(--teal) 10%, var(--surface))",
            border: "1px solid color-mix(in srgb, var(--teal) 25%, var(--line))",
            display: "flex",
            alignItems: "flex-start",
            gap: "0.75rem",
          }}
        >
          <Info size={20} style={{ color: "var(--teal-deep)", flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong style={{ color: "var(--navy)" }}>Notice Policy Calculation</strong>
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.875rem", color: "var(--text)" }}>
              Based on your employment designation, your applicable notice period is{" "}
              <strong>{noticePreview.applicableNoticeDays} days</strong>. If submitted today, your
              calculated last working day is{" "}
              <strong>{formatDmy(noticePreview.earliestRelievingDate)}</strong>.
            </p>
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="card"
        style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
      >
        <div className="section-head">
          <div className="section-head-copy">
            <h2>Voluntary Exit Details</h2>
            <p className="hint">Please provide proposed dates and handover information.</p>
          </div>
        </div>

        <div className="exit-form-field">
          <FieldLabel required>Proposed Last Working Day</FieldLabel>
          <input
            type="date"
            required
            value={lastWorkingDay}
            onChange={(e) => setLastWorkingDay(e.target.value)}
          />
        </div>

        {/* Dynamic Fields */}
        {fields.map((field) => {
          const val = formValues[field.key];
          return (
            <div key={field.id} className="exit-form-field">
              <FieldLabel required={field.required}>{field.label}</FieldLabel>
              {field.fieldType === "textarea" ? (
                <textarea
                  rows={3}
                  required={field.required}
                  value={typeof val === "string" ? val : ""}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  placeholder={`Enter ${field.label.toLowerCase()}...`}
                />
              ) : field.fieldType === "dropdown" ? (
                <select
                  required={field.required}
                  value={typeof val === "string" ? val : ""}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                >
                  <option value="">Select option...</option>
                  {(field.options || []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.fieldType === "checkbox" ? (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    cursor: "pointer",
                    fontSize: "0.9rem",
                    fontWeight: "normal",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(val)}
                    onChange={(e) =>
                      setFormValues((prev) => ({ ...prev, [field.key]: e.target.checked }))
                    }
                  />
                  <span>Confirm / Yes</span>
                </label>
              ) : field.fieldType === "date" ? (
                <input
                  type="date"
                  required={field.required}
                  value={typeof val === "string" ? val : ""}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                />
              ) : field.fieldType === "number" ? (
                <input
                  type="number"
                  required={field.required}
                  value={val !== undefined ? String(val) : ""}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                />
              ) : field.fieldType === "file" ? (
                <FilePicker
                  accept=".pdf,.docx,.jpg,.jpeg,.png"
                  file={fileValues[field.key] || null}
                  onChange={(file) => {
                    setFileValues((prev) => ({ ...prev, [field.key]: file }));
                  }}
                  label={`Upload ${field.label}`}
                  hint="PDF, DOCX, JPG or PNG (max 10MB)"
                />
              ) : (
                <input
                  type="text"
                  required={field.required}
                  value={typeof val === "string" ? val : ""}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  placeholder={`Enter ${field.label.toLowerCase()}...`}
                />
              )}
            </div>
          );
        })}

        {!fields.some((f) => f.fieldType === "file" || f.key === "resignation_letter") && (
          <div className="exit-form-field">
            <FieldLabel>Resignation Letter / Supporting Document (Optional)</FieldLabel>
            <FilePicker
              accept=".pdf,.docx,.jpg,.jpeg,.png"
              file={fileValues["resignation_letter"] || null}
              onChange={(file) => {
                setFileValues((prev) => ({ ...prev, resignation_letter: file }));
              }}
              label="Upload resignation letter or document"
              hint="PDF, DOCX, JPG or PNG (max 10MB)"
            />
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? <TypingLoader size="sm" /> : <Send size={16} />}
            Submit Voluntary Exit
          </Button>
        </div>
      </form>

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            className="card"
            style={{
              width: "100%",
              maxWidth: "480px",
              margin: "1rem",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
            }}
          >
            <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start" }}>
              <div
                style={{
                  padding: "0.5rem",
                  borderRadius: "50%",
                  background: "var(--danger-surface)",
                  color: "var(--danger)",
                }}
              >
                <AlertCircle size={24} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: "1.1rem" }}>Confirm Voluntary Exit Submission</h3>
                <p
                  style={{
                    margin: "0.5rem 0 1rem",
                    fontSize: "0.875rem",
                    color: "var(--muted)",
                  }}
                >
                  Are you sure you want to submit your voluntary resignation with proposed last
                  working day <strong>{formatDmy(lastWorkingDay)}</strong>? Once submitted, an exit
                  case will be opened and forwarded to HR and management.
                </p>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                  <Button type="button" variant="ghost" onClick={() => setConfirmOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={submitting}
                    onClick={() => void confirmSubmission()}
                  >
                    {submitting ? <TypingLoader size="sm" /> : "Confirm Submission"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Past Exits History */}
      {pastCases.length > 0 && (
        <section className="card card-compact" style={{ marginTop: "1rem" }}>
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Previous Exits History</h2>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {pastCases.map((c) => (
              <div
                key={c.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "0.75rem",
                  borderRadius: "6px",
                  border: "1px solid var(--line)",
                }}
              >
                <div>
                  <strong>{c.exitType === "voluntary" ? "Voluntary Exit" : "Offboarding"}</strong>
                  <p
                    style={{
                      margin: "0.25rem 0 0",
                      fontSize: "0.8rem",
                      color: "var(--muted)",
                    }}
                  >
                    Closed on: {c.closedAt ? formatDmy(c.closedAt) : "—"}
                  </p>
                </div>
                <span className="status-pill is-success">Closed</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
