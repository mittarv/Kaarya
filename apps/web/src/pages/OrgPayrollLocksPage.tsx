import { useCallback, useEffect, useState } from "react";
import { Info, Lock } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatWorkDate } from "../lib/regularization";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import FieldLabel from "../ui/FieldLabel";
import GuideModal from "../ui/GuideModal";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";
import TextInput from "../ui/TextInput";

type PayrollLock = {
  id: string;
  periodName: string;
  startDate: string;
  endDate: string;
  locked: boolean;
  blockLeaveRequests: boolean;
  lockedAt: string;
  unlockReason: string | null;
  unlockedAt: string | null;
};

const emptyForm = { periodName: "", startDate: "", endDate: "", blockLeaveRequests: false };

export default function OrgPayrollLocksPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [locks, setLocks] = useState<PayrollLock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [unlockTarget, setUnlockTarget] = useState<PayrollLock | null>(null);
  const [unlockReason, setUnlockReason] = useState("");
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const load = useCallback(async () => {
    const body = await api<{ success: true; data: PayrollLock[] }>(
      "/api/org/attendance/payroll-locks",
    );
    setLocks(body.data);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void load()
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load payroll locks.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const createLock = async () => {
    if (!form.periodName.trim() || !form.startDate || !form.endDate) {
      showError("Period name, start date, and end date are required.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/org/attendance/payroll-locks", {
        method: "POST",
        body: JSON.stringify({
          periodName: form.periodName.trim(),
          startDate: form.startDate,
          endDate: form.endDate,
          blockLeaveRequests: form.blockLeaveRequests,
        }),
      });
      showSuccess("Payroll period locked.");
      setForm(emptyForm);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not lock period.");
    } finally {
      setSaving(false);
    }
  };

  const unlockPeriod = async () => {
    if (!unlockTarget) return;
    const reason = unlockReason.trim();
    if (!reason) {
      showError("An unlock reason is required.");
      return;
    }
    setUnlockingId(unlockTarget.id);
    try {
      await api(`/api/org/attendance/payroll-locks/${unlockTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ unlockReason: reason }),
      });
      await load();
      setUnlockTarget(null);
      showSuccess(`${unlockTarget.periodName} unlocked.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not unlock period.");
    } finally {
      setUnlockingId(null);
    }
  };

  return (
    <div className="payrun-page">
      <header className="payrun-header">
        <div>
          <h1>Payroll Locks</h1>
          <p>Freeze leave and attendance for a date range once payroll for that period is done.</p>
        </div>
        <div className="payrun-header-actions">
          <Button type="button" variant="ghost" onClick={() => setGuideOpen(true)}>
            <Info size={16} aria-hidden /> How it works
          </Button>
        </div>
      </header>

      <form
        className="payrun-lock-form"
        onSubmit={(event) => {
          event.preventDefault();
          void createLock();
        }}
      >
        <div className="payrun-lock-field">
          <FieldLabel htmlFor="payroll-lock-period-name">Period name</FieldLabel>
          <TextInput
            id="payroll-lock-period-name"
            value={form.periodName}
            onChange={(event) =>
              setForm((current) => ({ ...current, periodName: event.target.value }))
            }
            placeholder="e.g. October 2026 Payroll"
          />
        </div>
        <div className="payrun-lock-field">
          <FieldLabel htmlFor="payroll-lock-start-date">Start date</FieldLabel>
          <TextInput
            id="payroll-lock-start-date"
            type="date"
            value={form.startDate}
            onChange={(event) =>
              setForm((current) => ({ ...current, startDate: event.target.value }))
            }
          />
        </div>
        <div className="payrun-lock-field">
          <FieldLabel htmlFor="payroll-lock-end-date">End date</FieldLabel>
          <TextInput
            id="payroll-lock-end-date"
            type="date"
            value={form.endDate}
            onChange={(event) =>
              setForm((current) => ({ ...current, endDate: event.target.value }))
            }
          />
        </div>
        <label className="payrun-lock-setting">
          <input
            type="checkbox"
            checked={form.blockLeaveRequests}
            onChange={(event) =>
              setForm((current) => ({ ...current, blockLeaveRequests: event.target.checked }))
            }
            aria-describedby="payrun-lock-setting-help"
          />
          <span>
            <strong>Block new leave requests</strong>
            <small id="payrun-lock-setting-help">
              Off by default. When off, requests can be submitted but stay pending while locked and
              need approval after the period is unlocked. Reimbursements are not affected.
            </small>
          </span>
        </label>
        <Button type="submit" disabled={saving}>
          <Lock size={16} aria-hidden /> {saving ? "Locking…" : "Lock period"}
        </Button>
      </form>

      {error ? (
        <div className="callout" role="alert">
          <strong>Could not load payroll locks</strong>
          <p>{error}</p>
          <Button type="button" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : null}

      {loading ? <LoadingMark label="Loading payroll locks" /> : null}

      {!loading && !error && locks.length === 0 ? (
        <div className="payrun-empty">
          <Lock size={30} aria-hidden />
          <h3>No payroll periods locked</h3>
          <p>
            Lock a period after payroll is run so leave and attendance for those dates stay as they
            were when the payslips were calculated.
          </p>
        </div>
      ) : null}

      {!loading && locks.length > 0 ? (
        <PagedTable
          items={locks}
          resetKey={locks.length}
          itemLabel="payroll locks"
          className="payrun-table-wrap"
        >
          {(rows) => (
            <table className="payrun-table data-table">
              <thead>
                <tr>
                  <th>Period name</th>
                  <th>Start date</th>
                  <th>End date</th>
                  <th>Leave requests</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="is-strong">{row.periodName}</td>
                    <td>{formatWorkDate(row.startDate)}</td>
                    <td>{formatWorkDate(row.endDate)}</td>
                    <td>
                      {!row.locked ? "Not active" : row.blockLeaveRequests ? "Blocked" : "Allowed"}
                    </td>
                    <td>
                      <span className="att-lock-status">
                        <span
                          className={`la-status-pill ${row.locked ? "is-cancelled" : "is-approved"}`}
                        >
                          {row.locked ? "Locked" : "Unlocked"}
                        </span>
                        {row.locked ? (
                          <button
                            type="button"
                            className="text-btn"
                            disabled={unlockingId === row.id}
                            onClick={() => {
                              setUnlockReason("");
                              setUnlockTarget(row);
                            }}
                          >
                            {unlockingId === row.id ? "Unlocking…" : "Unlock"}
                          </button>
                        ) : row.unlockReason ? (
                          <span className="muted">{row.unlockReason}</span>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      ) : null}

      <FormModal
        open={unlockTarget !== null}
        title={`Unlock ${unlockTarget?.periodName ?? "payroll period"}`}
        description={
          unlockTarget
            ? `Leave and attendance between ${formatWorkDate(unlockTarget.startDate)} and ${formatWorkDate(unlockTarget.endDate)} can be changed again. The reason is kept in the audit log.`
            : undefined
        }
        busy={unlockingId !== null}
        submitLabel="Unlock"
        onClose={() => setUnlockTarget(null)}
        onSubmit={unlockPeriod}
      >
        <label>
          Reason for unlocking
          <textarea
            rows={3}
            value={unlockReason}
            onChange={(event) => setUnlockReason(event.target.value)}
            required
          />
        </label>
      </FormModal>

      {guideOpen ? (
        <GuideModal title="Payroll locks" onClose={() => setGuideOpen(false)}>
          <ol className="guide-steps">
            <li>
              <h3>What it is</h3>
              <p>
                A payroll lock freezes leave and attendance for a date range once payroll for that
                period has been run, so the numbers payroll used cannot change underneath it.
              </p>
            </li>
            <li>
              <h3>What is blocked</h3>
              <p>
                Attendance changes and leave approvals or other leave changes are frozen for dates
                inside a locked period. New leave requests are allowed by default but stay pending
                while locked and need approval after the period is unlocked. Turn on “Block new
                leave requests” when creating a lock if employees should not be able to submit
                requests for those dates. Reimbursements are not affected.
              </p>
            </li>
            <li>
              <h3>Unlocking</h3>
              <p>
                Unlock a period if something has to be fixed after payroll. The reason is kept in
                the audit log. Lock it again once the fix is done.
              </p>
            </li>
          </ol>
        </GuideModal>
      ) : null}
    </div>
  );
}
