import { AlertTriangle, UserMinus, UserPlus } from "lucide-react";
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
          title="Offboarded"
          hint="This employee is exited and excluded from active headcount."
        >
          <div className="employee-offboard-fold">
            <span className="status-pill is-attention">Exited</span>
            {person.lastWorkingDay || person.offboardNote ? (
              <dl className="offboard-meta">
                {person.lastWorkingDay ? (
                  <>
                    <dt>Last working day</dt>
                    <dd>{person.lastWorkingDay}</dd>
                  </>
                ) : null}
                {person.offboardNote ? (
                  <>
                    <dt>Note</dt>
                    <dd>{person.offboardNote}</dd>
                  </>
                ) : null}
              </dl>
            ) : null}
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
    : `${orgPath(slug, "people")}?tab=exit&action=offboard`;

  return (
    <SettingsFold
      title="Offboarding"
      hint="Initiate the employee offboarding process and complete the required details to proceed."
    >
      <div className="employee-offboard-fold">
        {activeExitCase ? (
          <div
            style={{
              padding: "0.75rem",
              borderRadius: "6px",
              background: "var(--color-primary-bg, #eff6ff)",
              border: "1px solid var(--color-primary-border, #bfdbfe)",
              marginBottom: "0.75rem",
            }}
          >
            <strong style={{ color: "#1e40af" }}>Exit Case in Progress</strong>
            <p style={{ margin: "0.25rem 0", fontSize: "0.85rem", color: "#1e3a8a" }}>
              Stage:{" "}
              <span className="status-pill is-attention">
                {activeExitCase.status.toUpperCase()}
              </span>{" "}
              (
              {activeExitCase.exitType === "voluntary"
                ? "Voluntary Resignation"
                : "Company Offboarding"}
              )
            </p>
            <Link to={exitHref} className="btn btn-ghost">
              View in Employee Management &rarr;
            </Link>
          </div>
        ) : (
          <>
            <Link
              to={exitHref}
              className="btn btn-ghost is-danger-text"
              style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
            >
              <UserMinus size={16} aria-hidden />
              Initiate Offboarding
            </Link>
            {loading ? (
              <p className="hint">Checking requirementsΓÇª</p>
            ) : blockers.length ? (
              <div className="offboard-blockers">
                <p className="offboard-blockers-title">
                  <AlertTriangle size={16} aria-hidden />
                  Resolve these before closing an exit case
                </p>
                <ul>
                  {blockers.map((row) => (
                    <li key={row.id}>
                      <strong>{row.label}</strong>
                      <span>{row.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="hint">
                Open Exit and Resignation to start company offboarding for this person.
              </p>
            )}
          </>
        )}
      </div>
    </SettingsFold>
  );
}
