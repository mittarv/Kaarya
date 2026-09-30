import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";

export type HolidayCalendarOption = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
};

type Props = {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  /** Already attached (may include inactive calendars not returned by the active list). */
  attachedOptions?: HolidayCalendarOption[];
  hideLabel?: boolean;
};

export default function HolidayCalendarMultiSelect({
  selectedIds,
  onChange,
  attachedOptions = [],
  hideLabel = false,
}: Props) {
  const [options, setOptions] = useState<HolidayCalendarOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    void api<{ success: true; data: HolidayCalendarOption[] }>(
      "/api/platform/holiday-calendars?status=active",
    )
      .then((body) => {
        if (!cancelled) setOptions(body.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Could not load calendars.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const mergedOptions = useMemo(() => {
    const byId = new Map<string, HolidayCalendarOption>();
    for (const row of options) byId.set(row.id, row);
    for (const row of attachedOptions) {
      if (!byId.has(row.id)) byId.set(row.id, row);
    }
    return [...byId.values()].toSorted(
      (a, b) =>
        b.year - a.year || a.country.localeCompare(b.country) || a.name.localeCompare(b.name),
    );
  }, [options, attachedOptions]);

  const toggle = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((item) => item !== id));
      return;
    }
    onChange([...selectedIds, id]);
  };

  const makeDefault = (id: string) => {
    onChange([id, ...selectedIds.filter((item) => item !== id)]);
  };

  const availableToAdd = mergedOptions.filter(
    (calendar) => calendar.status === "active" && !selectedIds.includes(calendar.id),
  );
  const selectedCalendars = selectedIds.flatMap((id) => {
    const calendar = mergedOptions.find((row) => row.id === id);
    return calendar ? [calendar] : [];
  });

  return (
    <div className="org-calendar-picker">
      {hideLabel ? null : <p className="org-calendar-label">Holiday calendars</p>}
      {!loading && !loadError && mergedOptions.length > 0 ? (
        <p className="org-edit-section-hint">
          Optional. Attach calendars used for leave and public holidays. The first selected calendar
          is the default for this entity.
        </p>
      ) : null}
      {loading ? <p className="admin-loading">Loading calendars…</p> : null}
      {loadError ? (
        <p className="org-edit-note" role="alert">
          Could not load calendars.
        </p>
      ) : null}
      {!loading && !loadError && mergedOptions.length === 0 ? (
        <p className="org-edit-empty">
          No holiday calendars yet. Create them in Holiday Calendars, then return here to attach
          one.
        </p>
      ) : null}
      {!loading && !loadError && mergedOptions.length > 0 ? (
        <label className="admin-field org-calendar-add">
          <span>Add calendar</span>
          <select
            value=""
            onChange={(event) => {
              const id = event.target.value;
              if (!id) return;
              onChange([...selectedIds, id]);
            }}
            disabled={availableToAdd.length === 0}
          >
            <option value="">
              {availableToAdd.length === 0
                ? selectedIds.length > 0
                  ? "All calendars are attached"
                  : "No active calendars"
                : "Choose a calendar"}
            </option>
            {availableToAdd.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>
                {calendar.name} · {calendar.country} · {calendar.year}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {!loading && selectedCalendars.length > 0 ? (
        <div className="org-calendar-list">
          {selectedCalendars.map((calendar) => {
            const isDefault = selectedIds[0] === calendar.id;
            const inactive = calendar.status !== "active";
            return (
              <div
                key={calendar.id}
                className={`org-calendar-item is-on${isDefault ? " is-default" : ""}`}
              >
                <label>
                  <input type="checkbox" checked onChange={() => toggle(calendar.id)} />
                  <span className="org-calendar-copy">
                    <strong>
                      {calendar.name}
                      {isDefault ? <em className="admin-badge is-success">Default</em> : null}
                      {inactive ? <em className="admin-badge is-neutral">Inactive</em> : null}
                    </strong>
                    <small>
                      {calendar.country} · {calendar.year}
                      {inactive
                        ? " · Inactive (remove to detach)"
                        : isDefault
                          ? " · Default for this entity"
                          : " · Attached"}
                    </small>
                  </span>
                </label>
                {!isDefault ? (
                  <button
                    type="button"
                    className="org-calendar-default-btn"
                    onClick={() => makeDefault(calendar.id)}
                  >
                    Make default
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
