import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRightLeft } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import type { EntityMove, MoveOptions } from "../lib/employee-move";
import { orgPath } from "../lib/paths";
import Button from "./Button";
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
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMoves((await api<{ data: EntityMove[] }>("/api/org/employees/moves")).data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load moves.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="people-group">
      <div className="employee-profile-panel-head">
        <h2>Moved employees</h2>
        <Button type="button" className="people-toolbar-action" onClick={() => setMoving(true)}>
          <ArrowRightLeft size={15} aria-hidden /> Move an employee
        </Button>
      </div>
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
