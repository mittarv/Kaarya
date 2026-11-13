import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { IconChevronLeft, IconChevronRight } from "../admin/icons";
import Button from "../../ui/Button";
import SearchableSelect from "../../ui/SearchableSelect";

export type HolidayCalendarOption = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  holidayCount?: number;
  _count?: { holidays: number };
  holidays?: Array<{ id?: string; name?: string; date?: string }>;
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
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState("");
  const [countries, setCountries] = useState<Array<{ code: string; name: string }>>([]);
  const [draft, setDraft] = useState({
    name: "",
    country: "",
    year: String(new Date().getFullYear()),
  });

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

  useEffect(() => {
    let cancelled = false;
    void api<{ success: true; data: Array<{ code: string; name: string }> }>(
      "/api/catalog/countries",
    )
      .then((body) => {
        if (!cancelled) setCountries(body.data);
      })
      .catch(() => {
        if (!cancelled) setCountries([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const yearOptions = useMemo(() => {
    const start = new Date().getFullYear();
    return Array.from({ length: 6 }, (_, index) => String(start + index));
  }, []);

  const createCalendar = async () => {
    if (saving || !draft.name.trim() || !draft.country) return;
    setSaving(true);
    setCreateError("");
    try {
      const body = await api<{ success: true; data: HolidayCalendarOption }>(
        "/api/platform/holiday-calendars",
        {
          method: "POST",
          body: JSON.stringify({
            name: draft.name.trim(),
            country: draft.country,
            year: Number(draft.year),
            status: "active",
          }),
        },
      );
      const created = body.data;
      setOptions((current) =>
        current.some((row) => row.id === created.id) ? current : [created, ...current],
      );
      if (!selectedIds.includes(created.id)) onChange([...selectedIds, created.id]);
      setCreating(false);
      setDraft({ name: "", country: "", year: String(new Date().getFullYear()) });
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Could not create the calendar.");
    } finally {
      setSaving(false);
    }
  };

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

  const [page, setPage] = useState(1);
  const CAL_PAGE_SIZE = 5;
  const totalPages = Math.max(1, Math.ceil(mergedOptions.length / CAL_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pagedOptions = mergedOptions.slice(
    (safePage - 1) * CAL_PAGE_SIZE,
    safePage * CAL_PAGE_SIZE,
  );

  if (hideLabel) {
    return (
      <div className="holiday-calendars-content">
        <div className="holiday-calendars-available-list">
          {loading ? (
            <p className="admin-loading" style={{ margin: "20px 0", color: "#526080" }}>
              Loading calendars…
            </p>
          ) : null}
          {loadError ? (
            <p className="org-edit-note" role="alert" style={{ color: "#ef4444" }}>
              Could not load calendars.
            </p>
          ) : null}
          {!loading &&
            !loadError &&
            pagedOptions.map((calendar) => {
              const isSelected = selectedIds.includes(calendar.id);
              const count =
                calendar.holidayCount ??
                calendar._count?.holidays ??
                calendar.holidays?.length ??
                0;
              const subtext = count > 0 ? `${count} holidays` : "No holidays yet";

              return (
                <div
                  key={calendar.id}
                  className={`holiday-calendar-row-item ${isSelected ? "is-selected" : ""}`}
                  onClick={() => toggle(calendar.id)}
                  role="checkbox"
                  aria-checked={isSelected}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      toggle(calendar.id);
                    }
                  }}
                >
                  <div className={`holiday-calendar-checkbox ${isSelected ? "is-checked" : ""}`}>
                    {isSelected && (
                      <svg
                        viewBox="0 0 24 24"
                        width="12"
                        height="12"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>

                  <div className="holiday-calendar-details">
                    <span className="holiday-calendar-name">{calendar.name}</span>
                    <span className="holiday-calendar-subtext">{subtext}</span>
                  </div>
                </div>
              );
            })}
        </div>
        {mergedOptions.length > 5 ? (
          <div
            className="orgs-table-footer"
            style={{ marginTop: "12px", borderTop: "none", padding: "8px 0 0 0" }}
          >
            <div
              className="orgs-pagination"
              role="navigation"
              aria-label="Holiday calendars pagination"
            >
              <button
                type="button"
                className="orgs-page-btn"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                title="Previous page"
              >
                <IconChevronLeft width={16} height={16} />
              </button>

              <button
                type="button"
                className="orgs-page-btn is-active"
                aria-label={`Page ${safePage}`}
                aria-current="page"
              >
                {safePage}
              </button>

              <button
                type="button"
                className="orgs-page-btn"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                title="Next page"
              >
                <IconChevronRight width={16} height={16} />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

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
      {!loading && !loadError ? (
        <label className="admin-field org-calendar-add">
          <span>Add calendar</span>
          <select
            className="sa-select"
            value=""
            onChange={(event) => {
              const id = event.target.value;
              if (!id) return;
              if (id === "__create__") {
                setCreating(true);
                setCreateError("");
                return;
              }
              setCreating(false);
              onChange([...selectedIds, id]);
            }}
          >
            <option value="">Choose a calendar</option>
            {availableToAdd.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>
                {calendar.name} · {calendar.country} · {calendar.year}
              </option>
            ))}
            <option value="__create__">Add new calendar</option>
          </select>
        </label>
      ) : null}
      {creating ? (
        <div
          className="org-calendar-create"
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void createCalendar();
          }}
        >
          <label className="admin-field">
            <span>Holiday calendar name</span>
            <input
              value={draft.name}
              onChange={(event) =>
                setDraft((current) => ({ ...current, name: event.target.value }))
              }
              placeholder="India public holidays 2026"
              maxLength={120}
            />
          </label>
          <label className="admin-field">
            <span>Country</span>
            <SearchableSelect
              value={draft.country}
              onChange={(country) => setDraft((current) => ({ ...current, country }))}
              options={countries.map((row) => ({ value: row.code, label: row.name }))}
              placeholder="Choose a country"
              searchPlaceholder="Type a country name"
              emptyMessage="No countries match your search."
            />
          </label>
          <label className="admin-field">
            <span>Year</span>
            <select
              className="sa-select"
              value={draft.year}
              onChange={(event) =>
                setDraft((current) => ({ ...current, year: event.target.value }))
              }
            >
              {yearOptions.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </label>
          {createError ? (
            <p className="org-edit-note org-calendar-create-error" role="alert">
              {createError}
            </p>
          ) : null}
          <div className="org-calendar-create-actions">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => setCreating(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="admin-btn-primary"
              disabled={saving || !draft.name.trim() || !draft.country}
              onClick={() => void createCalendar()}
            >
              {saving ? "Creating…" : "Create calendar"}
            </Button>
          </div>
        </div>
      ) : null}
      {!loading && !loadError && mergedOptions.length > 0 && availableToAdd.length === 0 ? (
        <p className="org-calendar-attached-note" role="status">
          All calendars are attached.
        </p>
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
