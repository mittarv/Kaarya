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
};

export default function HolidayCalendarMultiSelect({
  selectedIds,
  onChange,
  attachedOptions = [],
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
    return [...byId.values()].sort(
      (a, b) => b.year - a.year || a.country.localeCompare(b.country) || a.name.localeCompare(b.name),
    );
  }, [options, attachedOptions]);

  const toggle = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((item) => item !== id));
      return;
    }
    onChange([...selectedIds, id]);
  };

  return (
    <div className="admin-field">
      <span>Holiday calendars</span>
      <p className="admin-help" style={{ margin: "0.25rem 0 0.5rem" }}>
        Attach active calendars from Calendar settings. The first selected calendar is the default
        for this entity.
      </p>
      {loading ? <p className="admin-loading">Loading calendars…</p> : null}
      {loadError ? <p className="admin-error">{loadError}</p> : null}
      {!loading && !loadError && mergedOptions.length === 0 ? (
        <p className="admin-help">No active calendars yet. Create one under Calendar settings.</p>
      ) : null}
      {!loading && mergedOptions.length > 0 ? (
        <div className="admin-choice-fieldset" style={{ display: "grid", gap: "0.5rem" }}>
          {mergedOptions.map((calendar) => {
            const checked = selectedIds.includes(calendar.id);
            const isDefault = checked && selectedIds[0] === calendar.id;
            const inactive = calendar.status !== "active";
            return (
              <label
                key={calendar.id}
                className={`admin-check${checked ? " is-on" : ""}`}
                style={{ alignItems: "flex-start" }}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(calendar.id)}
                />
                <span>
                  <strong>
                    {calendar.name}
                    {isDefault ? " · default" : ""}
                    {inactive ? " · inactive" : ""}
                  </strong>
                  <small style={{ display: "block", opacity: 0.75 }}>
                    {calendar.country} · {calendar.year}
                  </small>
                </span>
              </label>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
