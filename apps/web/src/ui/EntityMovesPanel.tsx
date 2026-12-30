import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRightLeft } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatDmy } from "../lib/dates";
import type { EntityMove, MoveOptions, ScheduledMove } from "../lib/employee-move";
import { orgPath } from "../lib/paths";
import Button from "./Button";
import ConfirmDialog from "./ConfirmDialog";
import LoadingMark from "./LoadingMark";
import MoveEmployeeDialog from "./MoveEmployeeDialog";
import PagedTable from "./PagedTable";

/** Everyone who moved out of or into this entity, and the button to move someone. */
export default function EntityMovesPanel({
  orgSlug,
  options,
  onMoved,
}: {
  orgSlug: string;
  options: MoveOptions;
  onMoved: () => void;
}) {
  const [moves, setMoves] = useState<EntityMove[] | null>(null);
  const [scheduled, setScheduled] = useState<ScheduledMove[]>([]);
  const [cancelling, setCancelling] = useState<ScheduledMove | null>(null);
  const [busy, setBusy] = useState(false);
  const { showError, showSuccess } = useAppSnackbar();
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const body = await api<{ data: EntityMove[]; scheduled: ScheduledMove[] }>(
        "/api/org/employees/moves",
      );
      setMoves(body.data);
      setScheduled(body.scheduled);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load moves.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cancelMove = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      const body = await api<{ message: string }>(
        `/api/org/employees/moves/scheduled/${cancelling.id}`,
        { method: "DELETE" },
      );
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel the move.");
    } finally {
      setBusy(false);
      setCancelling(null);
      void load();
    }
  };

  return (
    <div className="people-group">
      <div className="employee-profile-panel-head">
        <h2>Moved employees</h2>
        <Button type="button" className="people-toolbar-action" onClick={() => setMoving(true)}>
          <ArrowRightLeft size={15} aria-hidden /> Move an employee
        </Button>
      </div>
      {scheduled.length ? (
        <>
          <h3 className="offboarded-subhead">Scheduled moves</h3>
          <PagedTable items={scheduled} itemLabel="scheduled moves">
            {(rows) => (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>ID</th>
                    <th>Moving to</th>
                    <th>First day there</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link className="text-btn" to={orgPath(orgSlug, `people/${row.userId}`)}>
                          {row.name}
                        </Link>
                      </td>
                      <td>{row.employeeNumber || "—"}</td>
                      <td>
                        {row.otherEntity}
                        {row.failure ? (
                          <p className="field-error">Not moved yet: {row.failure}</p>
                        ) : null}
                      </td>
                      <td>{formatDmy(row.effectiveOn)}</td>
                      <td>
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => setCancelling(row)}
                        >
                          Cancel move
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
          <h3 className="offboarded-subhead">Past moves</h3>
        </>
      ) : null}
      {error ? (
        <div className="callout" role="alert">
          <p>{error}</p>
          <Button type="button" variant="ghost" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : !moves ? (
        <LoadingMark label="Loading moves" />
      ) : !moves.length ? (
        <p className="hint">Nobody has moved into or out of this entity yet.</p>
      ) : (
        <PagedTable items={moves} itemLabel="moves">
          {(rows) => (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>ID</th>
                  <th>Move</th>
                  <th>First day in the new entity</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link className="text-btn" to={orgPath(orgSlug, `people/${row.userId}`)}>
                        {row.name}
                      </Link>
                    </td>
                    <td>{row.employeeNumber || "—"}</td>
                    <td>
                      {row.direction === "out" ? "Moved to" : "Moved from"} {row.otherEntity}
                    </td>
                    <td>{formatDmy(row.effectiveOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}
      <ConfirmDialog
        open={Boolean(cancelling)}
        danger
        title="Cancel this move?"
        description={
          cancelling
            ? `${cancelling.name} stays here and does not move to ${cancelling.otherEntity} on ${formatDmy(cancelling.effectiveOn)}.`
            : null
        }
        confirmLabel="Cancel move"
        cancelLabel="Keep it"
        busy={busy}
        onConfirm={cancelMove}
        onClose={() => setCancelling(null)}
      />
      {moving ? (
        <MoveEmployeeDialog
          orgSlug={orgSlug}
          entities={options.entities}
          people={options.people}
          onClose={() => setMoving(false)}
          onMoved={() => {
            void load();
            onMoved();
          }}
        />
      ) : null}
    </div>
  );
}
