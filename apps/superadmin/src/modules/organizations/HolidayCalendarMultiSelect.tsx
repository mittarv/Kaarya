import { useEffect, useState } from "react";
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
};

export default function HolidayCalendarMultiSelect({ selectedIds, onChange }: Props) {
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
      {!loading && !loadError && options.length === 0 ? (
        <p className="admin-help">No active calendars yet. Create one under Calendar settings.</p>
      ) : null}
      {!loading && options.length > 0 ? (
        <div className="admin-choice-fieldset" style={{ display: "grid", gap: "0.5rem" }}>
          {options.map((calendar) => {
            const checked = selectedIds.includes(calendar.id);
            const isDefault = checked && selectedIds[0] === calendar.id;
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
