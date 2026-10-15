import { FileText, Send, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { orgPath } from "../lib/paths";
import { localIsoDate } from "../lib/salary-structure";
import type { ExitCase, PersonRecord } from "../lib/types";
import Button from "./Button";
import ConfirmDialog from "./ConfirmDialog";
import TypingLoader from "./TypingLoader";

const DEACTIVATED = "exited";

const nextDay = (iso: string) => {
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const formatRequestId = (id?: string | null) => {
  if (!id) return "EX-000123";
  if (id.startsWith("EX-")) return id;
  const digits = id
    .replace(/[^0-9a-fA-F]/g, "")
    .slice(0, 6)
    .toUpperCase();
  return `EX-${digits.padStart(6, "0")}`;
};

const formatExitDate = (dateStr?: string | null) => {
  if (!dateStr) return "—";
  const parsed = new Date(dateStr.includes("T") ? dateStr : `${dateStr.slice(0, 10)}T00:00:00`);
  if (isNaN(parsed.getTime())) return dateStr;
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = parsed.toLocaleDateString("en-US", { month: "short" });
  const year = parsed.getFullYear();
  return `${day} ${month} ${year}`;
};

const formatExitStatusLabel = (status?: string | null) => {
  switch (status) {
    case "draft":
      return "Pending Approval";
    case "acknowledged":
      return "Acknowledged";
    case "notice":
      return "Notice Period";
    case "clearance":
      return "Clearance";
    case "settlement":
      return "Settlement";
    case "closed":
      return "Closed";
    default:
      return "Pending Approval";
  }
};

export default function OrgEmployeeOffboard({
  person,
  canEdit,
  onChanged,
}: {
  person: PersonRecord;
  canEdit: boolean;
  onChanged: (person: PersonRecord) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [activeExitCase, setActiveExitCase] = useState<ExitCase | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReactivate, setConfirmReactivate] = useState(false);
  const [rejoinedOn, setRejoinedOn] = useState("");
  const isDeactivated = person.employmentStatus === DEACTIVATED;

  const loadActiveCase = async () => {
    try {
      const casesBody = await api<{ success: true; data: ExitCase[] }>(
        `/api/org/exit/cases?membershipIds=${person.membershipId}`,
      ).catch(() => ({ success: true as const, data: [] }));
      const active = (casesBody.data || []).find((c) => c.status !== "closed") || null;
      setActiveExitCase(active);
    } catch {
      setActiveExitCase(null);
    }
  };

  useEffect(() => {
    if (!canEdit || isDeactivated) {
      return;
    }
    void loadActiveCase();
  }, [person.membershipId, canEdit, isDeactivated]);

  const onReactivate = async () => {
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `/api/org/employees/${person.id}/reactivate`,
        { method: "POST", body: JSON.stringify({ rejoinedOn }) },
      );
      showSuccess(body.message);
      setConfirmReactivate(false);
      onChanged(body.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not reactivate employee.");
    } finally {
      setBusy(false);
    }
  };

  if (!canEdit) {
    return null;
  }

  if (isDeactivated) {
    return (
      <div className="profile-exit-card">
        <div className="profile-exit-card-header">
          <h3 className="profile-exit-title">Offboarded</h3>
          <p className="profile-exit-subtitle">
            This employee is exited and excluded from active headcount.
          </p>
        </div>
        <div className="profile-exit-status-box">
          <div className="profile-exit-status-left">
            <div className="profile-exit-doc-icon" aria-hidden>
              <UserMinus size={22} />
            </div>
            <div className="profile-exit-status-content">
              <h4 className="profile-exit-request-title">Employment Status: Exited</h4>
              <p className="profile-exit-request-desc">
                This employee record is archived from active headcount.
              </p>
              {person.lastWorkingDay || person.offboardNote ? (
                <div className="profile-exit-meta-grid">
                  {person.lastWorkingDay ? (
                    <div className="profile-exit-meta-cell">
                      <span className="profile-exit-meta-label">Last Working Day</span>
                      <span className="profile-exit-meta-value">{person.lastWorkingDay}</span>
                    </div>
                  ) : null}
                  {person.offboardNote ? (
                    <div className="profile-exit-meta-cell">
                      <span className="profile-exit-meta-label">Note</span>
                      <span className="profile-exit-meta-value">{person.offboardNote}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          <div className="profile-exit-status-right">
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setRejoinedOn(localIsoDate(new Date()));
                setConfirmReactivate(true);
              }}
            >
              {busy ? <TypingLoader size="sm" /> : <UserPlus size={16} aria-hidden />}
              Reactivate employee
            </Button>
          </div>
        </div>
        <ConfirmDialog
          open={confirmReactivate}
          title="Reactivate employee?"
          description={
            <div className="payrun-confirm">
              <p>Return {person.firstName || person.email} to the active roster?</p>
              <label className="payrun-field">
                <span>Rejoining date</span>
                <input
                  type="date"
                  value={rejoinedOn}
                  min={person.lastWorkingDay ? nextDay(person.lastWorkingDay) : undefined}
                  onChange={(event) => setRejoinedOn(event.target.value)}
                />
              </label>
              <p className="payrun-hint">
                Pay starts from this date. Their original joining date is kept for tenure.
              </p>
            </div>
          }
          confirmLabel="Reactivate"
          confirmDisabled={!rejoinedOn}
          busy={busy}
          onClose={() => !busy && setConfirmReactivate(false)}
          onConfirm={() => void onReactivate()}
        />
      </div>
    );
  }

  const slug = orgSlugFromUser(readUser()) || "";
  const exitHref = activeExitCase
    ? `${orgPath(slug, "people")}?tab=exit&caseId=${encodeURIComponent(activeExitCase.id)}`
    : `${orgPath(slug, "people")}?tab=exit&action=offboard&membershipId=${encodeURIComponent(person.membershipId)}`;

  return (
    <>
      {activeExitCase ? (
        <div className="profile-exit-card">
          <div className="profile-exit-card-header">
            <h3 className="profile-exit-title">Exit Request &amp; Handover</h3>
            <p className="profile-exit-subtitle">
              Track the status of your exit request and complete pending handover activities.
            </p>
          </div>
          <div className="profile-exit-status-box">
            <div className="profile-exit-status-left">
              <div className="profile-exit-doc-icon" aria-hidden>
                <FileText size={22} />
              </div>
              <div className="profile-exit-status-content">
                <h4 className="profile-exit-request-title">
                  {activeExitCase.exitType === "voluntary"
                    ? "Voluntary Exit Request"
                    : "Offboarding Request"}
                </h4>
                <p className="profile-exit-request-desc">
                  {activeExitCase.exitType === "voluntary"
                    ? "Your exit request has been submitted and is awaiting approval."
                    : "Employee separation and handover process is in progress."}
                </p>
                <div className="profile-exit-meta-grid">
                  <div className="profile-exit-meta-cell">
                    <span className="profile-exit-meta-label">Request ID</span>
                    <span className="profile-exit-meta-value">
                      {formatRequestId(activeExitCase.id)}
                    </span>
                  </div>
                  <div className="profile-exit-meta-cell">
                    <span className="profile-exit-meta-label">Requested Last Working Date</span>
                    <span className="profile-exit-meta-value">
                      {formatExitDate(activeExitCase.lastWorkingDay)}
                    </span>
                  </div>
                  <div className="profile-exit-meta-cell">
                    <span className="profile-exit-meta-label">Submitted on</span>
                    <span className="profile-exit-meta-value">
                      {formatExitDate(activeExitCase.createdAt)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
            <div className="profile-exit-status-right">
              <span className="profile-exit-badge-pending">
                {formatExitStatusLabel(activeExitCase.status)}
              </span>
              <Link to={exitHref} className="profile-exit-details-btn">
                View Details &rarr;
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="profile-exit-card profile-exit-initial-card">
          <div>
            <h3 className="profile-exit-title">Resignation &amp; Exit</h3>
            <p className="profile-exit-subtitle">
              Submit a voluntary resignation request, view your notice period policy, or track your
              exit handover status.
            </p>
          </div>
          <Link
            to={exitHref}
            className="profile-exit-action-btn"
            style={{ textDecoration: "none" }}
          >
            <Send size={15} />
            Exit Request &amp; Handover
          </Link>
        </div>
      )}
    </>
  );
}
