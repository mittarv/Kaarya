import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import ConfirmModal from "../../ui/ConfirmModal";
import SearchableSelect from "../../ui/SearchableSelect";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

type HolidayType = "public" | "company" | "optional";

type Holiday = {
  id: string;
  name: string;
  date: string;
  holidayType: HolidayType;
  holidayTypeLabel?: string;
  description: string | null;
};

type HolidayCalendar = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  holidayCount: number;
  entityCount?: number;
  holidays?: Holiday[];
};

type CountryOption = { code: string; name: string };

const HOLIDAY_TYPE_OPTIONS: Array<{ value: HolidayType; label: string }> = [
  { value: "public", label: "Public" },
  { value: "company", label: "Company" },
  { value: "optional", label: "Optional" },
];

const currentYear = () => String(new Date().getFullYear());

const yearOptions = () => {
  const now = new Date().getFullYear();
  const years: Array<{ value: string; label: string }> = [{ value: "", label: "All years" }];
  for (let year = now + 5; year >= now; year -= 1) {
    years.push({ value: String(year), label: String(year) });
  }
  return years;
};

const formYearOptions = (includeYear?: string) => {
  const now = new Date().getFullYear();
  const years = new Set<string>();
  for (let year = now; year <= now + 5; year += 1) {
    years.add(String(year));
  }
  if (includeYear && /^\d{4}$/.test(includeYear)) years.add(includeYear);
  return [...years].toSorted((a, b) => Number(b) - Number(a));
};

export default function CalendarSettingsPage() {
  const { setNotice, setError } = usePlatform();
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [calendars, setCalendars] = useState<HolidayCalendar[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("");
  const [countryFilter, setCountryFilter] = useState("");

  const [calendarModal, setCalendarModal] = useState<"create" | "edit" | null>(null);
  const [editingCalendar, setEditingCalendar] = useState<HolidayCalendar | null>(null);
  const [calendarForm, setCalendarForm] = useState({
    name: "",
    year: currentYear(),
    country: "",
  });
  const [confirmCountryChange, setConfirmCountryChange] = useState(false);

  const [detail, setDetail] = useState<HolidayCalendar | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [holidayForm, setHolidayForm] = useState({
    name: "",
    date: "",
    holidayType: "public" as HolidayType,
  });
  const [saving, setSaving] = useState(false);
  const [pendingDeleteCalendar, setPendingDeleteCalendar] = useState<HolidayCalendar | null>(null);
  const [pendingDeleteHoliday, setPendingDeleteHoliday] = useState<Holiday | null>(null);
  const [deleting, setDeleting] = useState(false);

  const countryLabel = (code: string) => countries.find((row) => row.code === code)?.name ?? code;
  const suggestedCalendarName = (country: string, year: string) =>
    country && year ? `${countryLabel(country)} ${year}` : "";
  const calendarLabel = (row: { name?: string; country: string; year: number }) =>
    row.name?.trim() || `${countryLabel(row.country)} ${row.year}`;
  const countryOptions = useMemo(
    () => countries.map((row) => ({ value: row.code, label: row.name })),
    [countries],
  );

  const patchCalendarForm = (patch: Partial<typeof calendarForm>) => {
    setCalendarForm((current) => {
      const next = { ...current, ...patch };
      const previousSuggested = suggestedCalendarName(current.country, current.year);
      const nextSuggested = suggestedCalendarName(next.country, next.year);
      if (!current.name.trim() || current.name.trim() === previousSuggested) {
        next.name = nextSuggested;
      }
      return next;
    });
  };

  const filtersActive = Boolean(
    search.trim() || statusFilter !== "all" || yearFilter || countryFilter,
  );
  const showFilters = !loading && (calendars.length > 0 || filtersActive);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (yearFilter) params.set("year", yearFilter);
    if (countryFilter) params.set("country", countryFilter);
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  }, [search, statusFilter, yearFilter, countryFilter]);

  const load = async () => {
    const body = await api<{ success: true; data: HolidayCalendar[] }>(
      `/api/platform/holiday-calendars${query}`,
    );
    setCalendars(body.data);
  };

  useEffect(() => {
    void api<{ success: true; data: CountryOption[] }>("/api/catalog/countries")
      .then((body) => setCountries(body.data ?? []))
      .catch(() => setCountries([]));
  }, []);

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load calendars."))
      .finally(() => setLoading(false));
  }, [query]);

  const openCreateCalendar = () => {
    setDetail(null);
    setDetailLoading(false);
    setEditingHoliday(null);
    setEditingCalendar(null);
    setCalendarForm({
      name: "",
      year: currentYear(),
      country: "",
    });
    setConfirmCountryChange(false);
    setCalendarModal("create");
  };

  const blankHolidayForm = (year?: number) => ({
    name: "",
    date: year ? `${year}-01-01` : "",
    holidayType: "public" as HolidayType,
  });

  const openDetail = async (id: string) => {
    setCalendarModal(null);
    setEditingCalendar(null);
    setDetailLoading(true);
    setEditingHoliday(null);
    try {
      const body = await api<{ success: true; data: HolidayCalendar }>(
        `/api/platform/holiday-calendars/${id}`,
      );
      setDetail(body.data);
      setHolidayForm(blankHolidayForm(body.data.year));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open calendar.");
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const saveCalendar = async () => {
    if (!calendarForm.name.trim()) {
      setError("Calendar name is required.");
      return;
    }
    if (!calendarForm.country.trim()) {
      setError("Country is required.");
      return;
    }
    const year = Number.parseInt(calendarForm.year, 10);
    if (!year) {
      setError("Select a valid year.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: calendarForm.name.trim(),
        year,
        country: calendarForm.country.trim().toUpperCase(),
        ...(calendarModal === "edit" &&
        editingCalendar &&
        calendarForm.country.trim().toUpperCase() !== editingCalendar.country
          ? { confirmCountryChange }
          : {}),
      };
      if (calendarModal === "edit" && editingCalendar) {
        await api(`/api/platform/holiday-calendars/${editingCalendar.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setNotice("Holiday calendar updated.");
        setCalendarModal(null);
        setEditingCalendar(null);
        await load();
        if (detail) await openDetail(detail.id);
      } else {
        const created = await api<{ success: true; data: HolidayCalendar }>(
          "/api/platform/holiday-calendars",
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        );
        setNotice("Holiday calendar created.");
        setCalendarModal(null);
        setEditingCalendar(null);
        await load();
        if (created.data?.id) await openDetail(created.data.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save calendar.");
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (row: HolidayCalendar) => {
    const status = row.status === "active" ? "inactive" : "active";
    try {
      await api(`/api/platform/holiday-calendars/${row.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice(status === "active" ? "Calendar activated." : "Calendar deactivated.");
      await load();
      if (detail?.id === row.id) await openDetail(row.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status.");
    }
  };

  const askDeleteCalendar = (row: HolidayCalendar) => {
    setPendingDeleteCalendar(row);
  };

  const confirmDeleteCalendar = async () => {
    if (!pendingDeleteCalendar || deleting) {
      return;
    }
    const row = pendingDeleteCalendar;
    setDeleting(true);
    try {
      await api(`/api/platform/holiday-calendars/${row.id}`, { method: "DELETE" });
      setNotice("Holiday calendar deleted.");
      if (detail?.id === row.id) setDetail(null);
      setPendingDeleteCalendar(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete calendar.");
    } finally {
      setDeleting(false);
    }
  };

  const saveHoliday = async () => {
    if (!detail || !holidayForm.name.trim() || !holidayForm.date.trim()) {
      setError("Holiday name and date are required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: holidayForm.name.trim(),
        date: holidayForm.date,
        holidayType: holidayForm.holidayType,
        description: null,
      };
      const calendarId = detail.id;
      const saved = editingHoliday
        ? await api<{ success: true; data: Holiday }>(
            `/api/platform/holiday-calendars/holidays/${editingHoliday.id}`,
            { method: "PUT", body: JSON.stringify(payload) },
          )
        : await api<{ success: true; data: Holiday }>(
            `/api/platform/holiday-calendars/${calendarId}/holidays`,
            { method: "POST", body: JSON.stringify(payload) },
          );
      const holiday = saved.data;
      setDetail((current) => {
        if (!current || current.id !== calendarId || !holiday) return current;
        const holidays = editingHoliday
          ? (current.holidays ?? []).map((row) => (row.id === holiday.id ? holiday : row))
          : [...(current.holidays ?? []), holiday];
        holidays.sort((a, b) => a.date.localeCompare(b.date));
        return { ...current, holidays, holidayCount: holidays.length };
      });
      setCalendars((rows) =>
        rows.map((row) =>
          row.id === calendarId
            ? {
                ...row,
                holidayCount: editingHoliday ? row.holidayCount : row.holidayCount + 1,
              }
            : row,
        ),
      );
      setNotice(editingHoliday ? "Holiday updated." : "Holiday added.");
      setEditingHoliday(null);
      setHolidayForm(blankHolidayForm(detail.year));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save holiday.");
    } finally {
      setSaving(false);
    }
  };

  const askRemoveHoliday = (holiday: Holiday) => {
    setPendingDeleteHoliday(holiday);
  };

  const confirmRemoveHoliday = async () => {
    if (!pendingDeleteHoliday || deleting) {
      return;
    }
    const holiday = pendingDeleteHoliday;
    setDeleting(true);
    try {
      await api(`/api/platform/holiday-calendars/holidays/${holiday.id}`, { method: "DELETE" });
      setNotice("Holiday removed.");
      setPendingDeleteHoliday(null);
      if (detail) await openDetail(detail.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove holiday.");
    } finally {
      setDeleting(false);
    }
  };

  const countryChanging =
    calendarModal === "edit" &&
    editingCalendar &&
    calendarForm.country.trim().toUpperCase() !== editingCalendar.country &&
    (editingCalendar.holidayCount > 0 || (editingCalendar.holidays?.length ?? 0) > 0);

  return (
    <>
      <AdminPageHeader
        title="Holiday Calendars"
        actions={
          !loading && (calendars.length > 0 || filtersActive) ? (
            <Button type="button" className="admin-btn-primary" onClick={openCreateCalendar}>
              Add holiday calendar
            </Button>
          ) : undefined
        }
      />

      <div className="admin-page-body">
        <div className="admin-section-intro">
          <h2>Holiday calendars · {loading ? "…" : calendars.length}</h2>
          <p>Create holiday calendars by country and year.</p>
        </div>

        {showFilters ? (
          <div className="calendar-toolbar">
            <input
              className="calendar-toolbar-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name or country"
              aria-label="Search calendars"
            />
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Status filter"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <select
              value={yearFilter}
              onChange={(event) => setYearFilter(event.target.value)}
              aria-label="Year filter"
            >
              {yearOptions().map((row) => (
                <option key={row.value || "all"} value={row.value}>
                  {row.label}
                </option>
              ))}
            </select>
            <div className="calendar-toolbar-country">
              <SearchableSelect
                value={countryFilter}
                onChange={setCountryFilter}
                options={[{ value: "", label: "All countries" }, ...countryOptions]}
                placeholder="All countries"
                searchPlaceholder="Search countries"
                emptyMessage="No countries match your search."
              />
            </div>
          </div>
        ) : null}

        {loading ? <p className="admin-loading">Loading holiday calendars…</p> : null}

        {!loading && calendars.length === 0 ? (
          <div className="admin-card admin-empty">
            <h3>{filtersActive ? "No matching calendars" : "No holiday calendars yet"}</h3>
            <p>
              {filtersActive
                ? "Try a different country, year, or status, or clear the filters."
                : "Add a calendar for a country and year, then attach it to entities."}
            </p>
            {filtersActive ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setYearFilter("");
                  setCountryFilter("");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button type="button" className="admin-btn-primary" onClick={openCreateCalendar}>
                Add holiday calendar
              </Button>
            )}
          </div>
        ) : null}

        {!loading && calendars.length > 0 ? (
          <div className="admin-card calendar-table-card">
            <table className="calendar-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Country</th>
                  <th>Year</th>
                  <th>Status</th>
                  <th>Holidays</th>
                  <th>Entities</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {calendars.map((row) => (
                  <tr key={row.id}>
                    <td>{calendarLabel(row)}</td>
                    <td>{countryLabel(row.country)}</td>
                    <td>{row.year}</td>
                    <td>
                      <span className={`status-pill is-${row.status}`}>{row.status}</span>
                    </td>
                    <td>{row.holidayCount}</td>
                    <td>{row.entityCount ?? 0}</td>
                    <td className="calendar-table-actions">
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void openDetail(row.id)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          setDetail(null);
                          setDetailLoading(false);
                          setEditingHoliday(null);
                          setEditingCalendar(row);
                          setCalendarForm({
                            name: row.name,
                            year: String(row.year),
                            country: row.country,
                          });
                          setConfirmCountryChange(false);
                          setCalendarModal("edit");
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void toggleStatus(row)}
                      >
                        {row.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => askDeleteCalendar(row)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {detail || detailLoading ? (
        <AdminModal
          title={detail ? calendarLabel(detail) : "Holiday calendar"}
          subtitle={detail ? detail.status : undefined}
          size="xl"
          onClose={() => {
            if (saving) return;
            setEditingHoliday(null);
            setDetail(null);
            setDetailLoading(false);
          }}
          footer={
            <Button
              type="button"
              className="admin-btn-primary"
              onClick={() => {
                setEditingHoliday(null);
                setDetail(null);
                setDetailLoading(false);
              }}
            >
              Close
            </Button>
          }
        >
          {detailLoading || !detail ? (
            <p className="admin-loading">Loading calendar…</p>
          ) : (
            <>
              <form
                className="holiday-inline"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveHoliday();
                }}
              >
                <label className="admin-field">
                  <span>{editingHoliday ? "Edit holiday" : "Add holiday"}</span>
                  <input
                    value={holidayForm.name}
                    onChange={(event) =>
                      setHolidayForm((current) => ({ ...current, name: event.target.value }))
                    }
                    placeholder="Republic Day"
                    maxLength={120}
                    required
                  />
                </label>
                <label className="admin-field holiday-form-date">
                  <span>Date</span>
                  <input
                    type="date"
                    value={holidayForm.date}
                    onChange={(event) =>
                      setHolidayForm((current) => ({ ...current, date: event.target.value }))
                    }
                    required
                  />
                </label>
                <label className="admin-field holiday-form-type">
                  <span>Type</span>
                  <select
                    value={holidayForm.holidayType}
                    onChange={(event) =>
                      setHolidayForm((current) => ({
                        ...current,
                        holidayType: event.target.value as HolidayType,
                      }))
                    }
                  >
                    {HOLIDAY_TYPE_OPTIONS.map((row) => (
                      <option key={row.value} value={row.value}>
                        {row.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="holiday-inline-actions">
                  {editingHoliday ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => {
                        setEditingHoliday(null);
                        setHolidayForm(blankHolidayForm(detail.year));
                      }}
                    >
                      Cancel
                    </Button>
                  ) : null}
                  <Button type="submit" className="admin-btn-primary" disabled={saving}>
                    {saving ? "Saving…" : editingHoliday ? "Save" : "Add"}
                  </Button>
                </div>
              </form>
              {(detail.holidays ?? []).length === 0 ? (
                <p className="admin-inline-note">No holidays in this calendar yet.</p>
              ) : (
                <table className="calendar-table">
                  <thead>
                    <tr>
                      <th>Holiday</th>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(detail.holidays ?? []).map((holiday) => (
                      <tr key={holiday.id}>
                        <td>{holiday.name}</td>
                        <td>{holiday.date}</td>
                        <td>{holiday.holidayTypeLabel || holiday.holidayType}</td>
                        <td className="calendar-table-actions">
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => {
                              setEditingHoliday(holiday);
                              setHolidayForm({
                                name: holiday.name,
                                date: holiday.date,
                                holidayType: holiday.holidayType,
                              });
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => askRemoveHoliday(holiday)}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </AdminModal>
      ) : null}

      {calendarModal ? (
        <AdminModal
          title={calendarModal === "create" ? "Add holiday calendar" : "Edit holiday calendar"}
          subtitle="Each holiday calendar belongs to one country and one year."
          size="lg"
          onClose={() => !saving && setCalendarModal(null)}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setCalendarModal(null)}
              >
                Cancel
              </Button>
              <Button type="button" disabled={saving} onClick={() => void saveCalendar()}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          }
        >
          <div className="calendar-form calendar-form-modal">
            <label className="admin-field">
              <span>Holiday calendar name</span>
              <input
                value={calendarForm.name}
                onChange={(event) =>
                  setCalendarForm((current) => ({ ...current, name: event.target.value }))
                }
                placeholder="India public holidays 2026"
                maxLength={120}
                required
              />
            </label>
            <div className="calendar-form-meta">
              <label className="admin-field is-required calendar-form-country">
                <span>Country</span>
                <SearchableSelect
                  value={calendarForm.country}
                  onChange={(country) => patchCalendarForm({ country })}
                  options={countryOptions}
                  placeholder="Choose a country"
                  searchPlaceholder="Type a country name"
                  emptyMessage="No countries match your search."
                />
              </label>
              <label className="admin-field calendar-form-year">
                <span>Year</span>
                <select
                  value={calendarForm.year}
                  onChange={(event) => patchCalendarForm({ year: event.target.value })}
                  required
                >
                  {formYearOptions(calendarForm.year).map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {countryChanging ? (
              <label className="admin-field calendar-confirm-row">
                <span>
                  <input
                    type="checkbox"
                    checked={confirmCountryChange}
                    onChange={(event) => setConfirmCountryChange(event.target.checked)}
                  />{" "}
                  Confirm country change (this calendar already has holidays)
                </span>
              </label>
            ) : null}
          </div>
        </AdminModal>
      ) : null}

      {pendingDeleteCalendar ? (
        <ConfirmModal
          title="Delete holiday calendar?"
          description={
            <>
              Delete the <strong>{calendarLabel(pendingDeleteCalendar)}</strong> holiday calendar?
              All holidays in this calendar will be removed
              {(pendingDeleteCalendar.entityCount ?? 0) > 0
                ? `, and it will be detached from ${pendingDeleteCalendar.entityCount} entit${
                    pendingDeleteCalendar.entityCount === 1 ? "y" : "ies"
                  }`
                : ""}
              .
            </>
          }
          confirmLabel="Delete calendar"
          danger
          busy={deleting}
          onClose={() => !deleting && setPendingDeleteCalendar(null)}
          onConfirm={() => void confirmDeleteCalendar()}
        />
      ) : null}

      {pendingDeleteHoliday ? (
        <ConfirmModal
          title="Remove holiday?"
          description={
            <>
              Remove <strong>{pendingDeleteHoliday.name}</strong> from this calendar?
            </>
          }
          confirmLabel="Remove holiday"
          danger
          busy={deleting}
          onClose={() => !deleting && setPendingDeleteHoliday(null)}
          onConfirm={() => void confirmRemoveHoliday()}
        />
      ) : null}
    </>
  );
}
