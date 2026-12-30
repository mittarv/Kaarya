import { useCallback, useEffect, useState } from "react";
import { History, IdCard, Pencil } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatDmy } from "../lib/dates";
import type { TypeChange } from "../lib/employee-type-change";
import type { PeopleOptions } from "../lib/types";
import Button from "./Button";
import Callout from "./Callout";
import ChangeEmployeeTypeDialog from "./ChangeEmployeeTypeDialog";
import ConfirmDialog from "./ConfirmDialog";
import FormModal from "./FormModal";
import PagedTable from "./PagedTable";

type Loaded = { data: TypeChange[]; own: boolean };

/** The current type, a change that is waiting for its date, and the history. */
export default function EmployeeTypeCard({
  orgSlug,
  person,
  options,
  canChange,
  onChanged,
}: {
  orgSlug: string;
  person: {
    userId: string;
    name: string;
    employmentType: string;
    designationId: string;
    employeeNumber: string | null;
  };
  options: PeopleOptions | null;
  canChange: boolean;
  onChanged: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [open, setOpen] = useState<"change" | "history" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/org/employees/${person.userId}/type-changes`;

  const load = useCallback(async () => {
    try {
      setLoaded(await api<Loaded>(url));
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load employee type changes.");
    }
  }, [url, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const changes = loaded?.data ?? [];
  const waiting = changes.find((row) => row.status === "scheduled");
  const past = changes.filter((row) => row.status !== "scheduled");
  const since = past.find((row) => row.status === "applied")?.effectiveOn;

  const cancel = async () => {
    if (!waiting) return;
    setBusy(true);
    try {
      const body = await api<{ message: string }>(`${url}/${waiting.id}/cancel`, {
        method: "POST",
      });
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel the change.");
    } finally {
      setBusy(false);
      setOpen(null);
      void load();
    }
  };

  return (
    <div className="employee-center-card">
      <div className="employee-center-card-head">
        <div className="employee-center-card-title">
          <IdCard size={18} aria-hidden />
          <h3>Employee type</h3>
        </div>
        <div className="employee-center-card-actions">
          {canChange && loaded && !loaded.own && !waiting ? (
            <Button variant="ghost" className="btn-sm" onClick={() => setOpen("change")}>
              <Pencil size={14} aria-hidden /> Change employee type
            </Button>
          ) : null}
          <Button
            variant="ghost"
            className="btn-sm"
            disabled={!past.length}
            onClick={() => setOpen("history")}
          >
            <History size={14} aria-hidden /> History ({past.length})
          </Button>
        </div>
      </div>
      <div className="employee-center-grid">
        <div className="employee-center-tile">
          <div className="employee-center-tile-label">Current type</div>
          <div className="employee-center-tile-value">{person.employmentType}</div>
          {since ? <div className="employee-center-tile-meta">Since {formatDmy(since)}</div> : null}
        </div>
        {waiting ? (
          <div className="employee-center-tile">
            <div className="employee-center-tile-label">Scheduled change</div>
            <div className="employee-center-tile-value">{waiting.to}</div>
            <div className="employee-center-tile-meta">
              From {formatDmy(waiting.effectiveOn)}
              {canChange && !loaded?.own ? (
                <>
                  {" · "}
                  <button type="button" className="text-btn" onClick={() => setOpen("cancel")}>
                    Cancel change
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {waiting?.failure ? (
        <Callout title="This change has not happened yet" dismissible={false}>
          {waiting.failure} It goes through by itself once this is fixed.
        </Callout>
      ) : null}

      {open === "change" ? (
        <ChangeEmployeeTypeDialog
          orgSlug={orgSlug}
          person={person}
          options={options}
          onClose={() => setOpen(null)}
          onChanged={() => {
            void load();
            onChanged();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={open === "cancel" && Boolean(waiting)}
        danger
        title="Cancel this change?"
        description={
          waiting
            ? `${person.name} stays ${person.employmentType} and does not become ${waiting.to} on ${formatDmy(waiting.effectiveOn)}.`
            : null
        }
        confirmLabel="Cancel change"
        cancelLabel="Keep it"
        busy={busy}
        onConfirm={cancel}
        onClose={() => setOpen(null)}
      />
      <FormModal
        open={open === "history"}
        portal
        className="center-history-modal"
        title="Employee type history"
        submitLabel="Close"
        hideCancel
        onClose={() => setOpen(null)}
        onSubmit={() => setOpen(null)}
      >
        <PagedTable
          items={past}
          itemLabel="changes"
          className="data-table-wrap center-history-table-wrap"
        >
          {(rows) => (
            <table className="data-table center-history-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Change</th>
                  <th>Leave</th>
                  <th>Changed by</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDmy(row.effectiveOn)}</td>
                    <td>
                      {row.status === "cancelled"
                        ? `To ${row.to} (cancelled)`
                        : `${row.from ?? "Not set"} to ${row.to}`}
                    </td>
                    <td>{row.leaveTreatment === "carry" ? "Carried forward" : "Reset"}</td>
                    <td>{row.changedBy ?? "—"}</td>
                    <td>{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      </FormModal>
    </div>
  );
}
