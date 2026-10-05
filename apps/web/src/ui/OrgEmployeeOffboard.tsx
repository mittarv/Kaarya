import { AlertTriangle, ArrowRight, CheckCircle2, Clock, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { orgPath } from "../lib/paths";
import type { ExitCase, OffboardCheck, PersonRecord } from "../lib/types";
import Button from "./Button";
import ConfirmDialog from "./ConfirmDialog";
import SettingsFold from "./SettingsFold";
import TypingLoader from "./TypingLoader";

const DEACTIVATED = "exited";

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
  const [check, setCheck] = useState<OffboardCheck | null>(null);
  const [activeExitCase, setActiveExitCase] = useState<ExitCase | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmReactivate, setConfirmReactivate] = useState(false);
  const isDeactivated = person.employmentStatus === DEACTIVATED;

  const loadCheck = async () => {
    setLoading(true);
    try {
      const [checkBody, casesBody] = await Promise.all([
        api<{ success: true; data: OffboardCheck }>(
          `/api/org/employees/${person.id}/offboard-check`,
        ),
        api<{ success: true; data: ExitCase[] }>(
          `/api/org/exit/cases?membershipIds=${person.membershipId}`,
        ).catch(() => ({ success: true as const, data: [] })),
      ]);
      setCheck(checkBody.data);
      const active = (casesBody.data || []).find((c) => c.status !== "closed") || null;
      setActiveExitCase(active);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load offboard requirements.");
      setCheck(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canEdit || isDeactivated) {
      setCheck(null);
      return;
    }
    void loadCheck();
  }, [person.id, canEdit, isDeactivated]);

  const onReactivate = async () => {
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `/api/org/employees/${person.id}/reactivate`,
        { method: "POST", body: JSON.stringify({}) },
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
      <>
        <SettingsFold
          icon={<UserMinus size={17} />}
          title="Offboarded"
          hint="This employee is exited and excluded from active headcount."
        >
          <div className="employee-offboard-container">
            <div className="employee-offboard-overview-card exited-card">
              <div
                className="employee-offboard-icon-box"
                style={{
                  background: "color-mix(in srgb, var(--muted) 15%, var(--surface))",
                  color: "var(--muted)",
                }}
              >
                <UserMinus size={20} />
              </div>
              <div className="employee-offboard-overview-copy">
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <h4>Employment Status: Exited</h4>
                  <span className="status-pill is-attention">Exited</span>
                </div>
                <p>This employee record is archived from active headcount.</p>
                {person.lastWorkingDay || person.offboardNote ? (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "1.25rem",
                      marginTop: "0.65rem",
                      padding: "0.65rem 0.85rem",
                      borderRadius: "0.5rem",
                      background: "color-mix(in srgb, var(--surface) 95%, var(--bg) 5%)",
                      border: "1px solid var(--line)",
                    }}
                  >
                    {person.lastWorkingDay ? (
                      <div>
                        <span
                          style={{ fontSize: "0.74rem", color: "var(--muted)", display: "block" }}
                        >
                          Last Working Day
                        </span>
                        <strong style={{ fontSize: "0.88rem", color: "var(--text)" }}>
                          {person.lastWorkingDay}
                        </strong>
                      </div>
                    ) : null}
                    {person.offboardNote ? (
                      <div>
                        <span
                          style={{ fontSize: "0.74rem", color: "var(--muted)", display: "block" }}
                        >
                          Note
                        </span>
                        <span style={{ fontSize: "0.85rem", color: "var(--text)" }}>
                          {person.offboardNote}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="offboard-action-section">
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmReactivate(true)}
              >
                {busy ? <TypingLoader size="sm" /> : <UserPlus size={16} aria-hidden />}
                Reactivate employee
              </Button>
            </div>
          </div>
        </SettingsFold>
        <ConfirmDialog
          open={confirmReactivate}
          title="Reactivate employee?"
          description={`Return ${person.firstName || person.email} to the active roster?`}
          confirmLabel="Reactivate"
          busy={busy}
          onClose={() => !busy && setConfirmReactivate(false)}
          onConfirm={() => void onReactivate()}
        />
      </>
    );
  }

  const blockers = check?.blockers.filter((row) => row.id !== "already_offboarded") ?? [];
  const slug = orgSlugFromUser(readUser()) || "";
  const exitHref = activeExitCase
    ? `${orgPath(slug, "people")}?tab=exit&caseId=${encodeURIComponent(activeExitCase.id)}`
    : `${orgPath(slug, "people")}?tab=exit&action=offboard&membershipId=${encodeURIComponent(person.membershipId)}`;

  return (
    <SettingsFold
      icon={<UserMinus size={17} />}
      title="Offboarding"
      hint="Initiate employee separation, handover checklists, asset returns, and final settlement."
    >
      <div className="employee-offboard-container">
        {activeExitCase ? (
          <div className="employee-offboard-overview-card active-exit-card">
            <div
              className="employee-offboard-icon-box"
              style={{
                background: "color-mix(in srgb, var(--primary) 12%, var(--surface))",
                color: "var(--primary)",
              }}
            >
              <Clock size={20} />
            </div>
            <div className="employee-offboard-overview-copy">
              <div
                style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}
              >
                <h4>Exit Case in Progress</h4>
                <span className="status-pill is-attention">
                  {activeExitCase.status.toUpperCase()}
                </span>
              </div>
              <p>
                {activeExitCase.exitType === "voluntary"
                  ? "Voluntary Resignation"
                  : "Company Offboarding"}{" "}
                · Case ID: {activeExitCase.id.slice(0, 8)}…
              </p>
              <div style={{ marginTop: "0.75rem" }}>
                <Link
                  to={exitHref}
                  className="btn btn-primary"
                  style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}
                >
                  <span>Open Exit Case</span>
                  <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="employee-offboard-overview-card">
              <div className="employee-offboard-icon-box">
                <UserMinus size={20} />
              </div>
              <div className="employee-offboard-overview-copy">
                <h4>Employee Separation & Exit</h4>
                <p>
                  Initiate the formal separation process, manage handover items, track asset
                  returns, and execute final clearance.
                </p>
              </div>
            </div>

            {loading ? (
              <div className="offboard-status-loading">
                <TypingLoader size="sm" />
                <span style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
                  Checking offboarding prerequisites…
                </span>
              </div>
            ) : blockers.length ? (
              <div className="offboard-blockers-card">
                <div className="offboard-blockers-card-header">
                  <AlertTriangle size={17} />
                  <span>Prerequisites to resolve before exit clearance ({blockers.length})</span>
                </div>
                <p className="offboard-blockers-card-desc">
                  The following requirements or items need clearance during this exit workflow:
                </p>
                <ul className="offboard-blockers-grid">
                  {blockers.map((row) => (
                    <li key={row.id} className="offboard-blocker-item">
                      <span className="offboard-blocker-bullet" />
                      <div>
                        <strong style={{ color: "var(--text)" }}>{row.label}</strong>:{" "}
                        <span style={{ color: "var(--muted)" }}>{row.detail}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="offboard-ready-banner">
                <CheckCircle2 size={16} />
                <span>Ready for offboarding — No active blockers on record</span>
              </div>
            )}

            <div className="offboard-action-section">
              <Link to={exitHref} className="btn-danger-outline">
                <UserMinus size={16} aria-hidden />
                <span>Initiate Offboarding</span>
              </Link>
              <span className="offboard-action-note">
                Opens the separation workflow in Employee Management.
              </span>
            </div>
          </>
        )}
      </div>
    </SettingsFold>
  );
}
