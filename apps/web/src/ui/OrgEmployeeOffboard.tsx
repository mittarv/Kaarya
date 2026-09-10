import { AlertTriangle, Loader2, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { OffboardCheck, PersonRecord } from "../lib/types";
import Button from "./Button";
import FormModal from "./FormModal";
import SettingsFold from "./SettingsFold";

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
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [note, setNote] = useState("");
  const isDeactivated = person.employmentStatus === DEACTIVATED;

  const loadCheck = async () => {
    setLoading(true);
    try {
      const body = await api<{ success: true; data: OffboardCheck }>(
        `/api/org/employees/${person.id}/offboard-check`,
      );
      setCheck(body.data);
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

  const onOffboard = async () => {
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `/api/org/employees/${person.id}/offboard`,
        {
          method: "POST",
          body: JSON.stringify({
            ...(lastWorkingDay ? { lastWorkingDay } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        },
      );
      showSuccess(body.message);
      setModalOpen(false);
      onChanged(body.data);
    } catch (err) {
      if (err instanceof ApiError && err.code === "offboard_blocked") {
        showError(err.message);
        void loadCheck();
      } else {
        showError(err instanceof Error ? err.message : "Could not deactivate employee.");
      }
    } finally {
      setBusy(false);
    }
  };

  const onReactivate = async () => {
    if (!window.confirm(`Return ${person.firstName || person.email} to the active roster?`)) {
      return;
    }
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `/api/org/employees/${person.id}/reactivate`,
        { method: "POST", body: JSON.stringify({}) },
      );
      showSuccess(body.message);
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
      <SettingsFold
        title="Offboarded"
        hint="This employee is deactivated and excluded from active headcount."
      >
        <div className="employee-offboard-fold">
          <span className="status-pill is-attention">Deactivated</span>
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
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void onReactivate()}>
            {busy ? (
              <Loader2 size={16} className="icon-spin" aria-hidden />
            ) : (
              <UserPlus size={16} aria-hidden />
            )}
            Reactivate employee
          </Button>
        </div>
      </SettingsFold>
    );
  }

  const blockers = check?.blockers.filter((row) => row.id !== "already_offboarded") ?? [];

  return (
    <>
      <SettingsFold
        title="Offboard employee"
        hint="Deactivating removes this person from the active roster, manager pickers, and headcount."
      >
        <div className="employee-offboard-fold">
          <Button
            type="button"
            variant="ghost"
            className="is-danger-text"
            disabled={loading || busy || Boolean(blockers.length)}
            onClick={() => setModalOpen(true)}
          >
            <UserMinus size={16} aria-hidden />
            Deactivate
          </Button>

          {loading ? (
            <p className="hint">Checking requirements…</p>
          ) : blockers.length ? (
            <div className="offboard-blockers">
              <p className="offboard-blockers-title">
                <AlertTriangle size={16} aria-hidden />
                Complete these before deactivating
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
            <p className="hint">No blockers — you can deactivate this employee when ready.</p>
          )}
        </div>
      </SettingsFold>

      <FormModal
        open={modalOpen}
        title="Deactivate employee"
        description="They will move to the deactivated list and no longer count toward active employees."
        busy={busy}
        submitLabel="Confirm deactivation"
        onClose={() => setModalOpen(false)}
        onSubmit={onOffboard}
      >
        <label>
          Last working day
          <input
            type="date"
            value={lastWorkingDay}
            onChange={(event) => setLastWorkingDay(event.target.value)}
          />
        </label>
        <label>
          Note (optional)
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Reason or handover notes for the audit trail"
          />
        </label>
      </FormModal>
    </>
  );
}
