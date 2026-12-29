import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { ShiftType } from "../lib/types";
import Select from "./Select";

type Row = { id: string; name: string; defaultShiftTypeId: string | null };

const URL = "/api/org/policies/employee-type-shifts";

/** The shift people get when their employee type is changed. */
export default function EmployeeTypeShifts({
  shifts,
  canEdit,
}: {
  shifts: ShiftType[];
  canEdit: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [rows, setRows] = useState<Row[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<{ data: Row[] }>(URL, { signal: controller.signal })
      .then((body) => setRows(body.data))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        showError(err instanceof Error ? err.message : "Could not load employee type shifts.");
      });
    return () => controller.abort();
  }, [showError]);

  const save = async (row: Row, next: string) => {
    setSavingId(row.id);
    try {
      const body = await api<{ message: string }>(`${URL}/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ shiftTypeId: next || null }),
      });
      setRows((current) =>
        current.map((item) =>
          item.id === row.id ? { ...item, defaultShiftTypeId: next || null } : item,
        ),
      );
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save the shift.");
    } finally {
      setSavingId(null);
    }
  };

  if (!rows.length) return null;
  return (
    <section className="card policies-card" aria-label="Shift for each employee type">
      <div className="policies-card-head">
        <div className="policies-card-title">
          <h2>Shift for each employee type</h2>
        </div>
      </div>
      <p className="hint">
        When someone&apos;s employee type is changed, they move to this shift. Nobody&apos;s shift
        changes until then.
      </p>
      <div className="type-shift-grid">
        {rows.map((row) => {
          const current = shifts.find((shift) => shift.id === row.defaultShiftTypeId);
          return (
            <label key={row.id}>
              <span className="field-label">{row.name}</span>
              <Select
                aria-label={`Shift for ${row.name}`}
                disabled={!canEdit || savingId === row.id}
                value={row.defaultShiftTypeId ?? ""}
                onChange={(next) => void save(row, next)}
                options={[
                  { value: "", label: "Not set" },
                  ...shifts
                    .filter((shift) => shift.status === "active" || shift.id === current?.id)
                    .map((shift) => ({
                      value: shift.id,
                      label: shift.status === "active" ? shift.name : `${shift.name} (inactive)`,
                    })),
                ]}
              />
            </label>
          );
        })}
      </div>
    </section>
  );
}
