import { useEffect, useMemo, useState } from "react";
import { Sun, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { findCountryOption } from "../lib/country-options";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import type { Holiday, HolidayCalendar, HolidayType } from "../lib/types";
import Button from "./Button";
import CountrySelect from "./CountrySelect";
import FormModal from "./FormModal";
import LoadingMark from "./LoadingMark";
import Select from "./Select";

const HOLIDAY_TYPE_OPTIONS: Array<{ value: HolidayType; label: string }> = [
  { value: "public", label: "Public" },
  { value: "company", label: "Company" },
  { value: "optional", label: "Optional" },
];

type CalendarForm = {
  name: string;
  year: string;
  country: string;
  status: "active" | "inactive";
};

type HolidayForm = {
  name: string;
  date: string;
  holidayType: HolidayType;
  description: string;
};

const currentYear = () => String(new Date().getFullYear());

const emptyCalendar = (): CalendarForm => ({
  name: "",
  year: currentYear(),
  country: "",
  status: "active",
});

const emptyHoliday = (year?: number): HolidayForm => ({
  name: "",
  date: year ? `${year}-01-01` : "",
  holidayType: "public",
  description: "",
});

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) return "You do not have permission to manage holiday calendars.";
    if (err.status >= 500 || err.code === "network_error") {
      return "Something went wrong. Please try again.";
    }
    return err.message || fallback;
  }
  return fallback;
};

const yearOptions = () => {
  const now = new Date().getFullYear();
  const years: Array<{ value: string; label: string }> = [{ value: "", label: "All years" }];
  for (let year = now + 1; year >= now - 5; year -= 1) {
    years.push({ value: String(year), label: String(year) });
  }
  return years;
};

export default function OrgHolidayCalendars({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const countries = useCountryCatalog();
  const canEdit = permissions.includes("leave.edit");

  const [loading, setLoading] = useState(true);
  const [calendars, setCalendars] = useState<HolidayCalendar[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("");
  const [countryFilter, setCountryFilter] = useState("");

  const [calendarModal, setCalendarModal] = useState<"create" | "edit" | null>(null);
  const [editingCalendar, setEditingCalendar] = useState<HolidayCalendar | null>(null);
  const [calendarForm, setCalendarForm] = useState<CalendarForm>(emptyCalendar());
  const [confirmCountryChange, setConfirmCountryChange] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HolidayCalendar | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [holidayModal, setHolidayModal] = useState<"create" | "edit" | null>(null);
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [holidayForm, setHolidayForm] = useState<HolidayForm>(emptyHoliday());
  const [saving, setSaving] = useState(false);

  const countryLabel = (code: string) => findCountryOption(countries, code)?.name ?? code;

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
      `/api/org/holiday-calendars${query}`,
    );
    setCalendars(body.data);
  };

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) => showError(mapError(err, "Could not load holiday calendars.")))
      .finally(() => setLoading(false));
  }, [query, showError]);

  const openDetail = async (id: string) => {
    setDetailId(id);
    setDetailLoading(true);
    try {
      const body = await api<{ success: true; data: HolidayCalendar }>(
        `/api/org/holiday-calendars/${id}`,
      );
      setDetail(body.data);
    } catch (err) {
      showError(mapError(err, "Could not open calendar."));
      setDetailId(null);
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
    setHolidayModal(null);
    setEditingHoliday(null);
  };

  const openCreateCalendar = () => {
    setEditingCalendar(null);
    setCalendarForm(emptyCalendar());
    setConfirmCountryChange(false);
    setCalendarModal("create");
  };

  const openEditCalendar = (row: HolidayCalendar) => {
    setEditingCalendar(row);
    setCalendarForm({
      name: row.name,
      year: String(row.year),
      country: row.country,
      status: row.status === "inactive" ? "inactive" : "active",
    });
    setConfirmCountryChange(false);
    setCalendarModal("edit");
  };

  const saveCalendar = async () => {
    if (!calendarForm.name.trim() || !calendarForm.country.trim()) {
      showError("Name and country are required.");
      return;
    }
    const year = Number.parseInt(calendarForm.year, 10);
    if (!year) {
      showError("Enter a valid year.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: calendarForm.name.trim(),
        year,
        country: calendarForm.country.trim().toUpperCase(),
        status: calendarForm.status,
        ...(calendarModal === "edit" &&
        editingCalendar &&
        calendarForm.country.trim().toUpperCase() !== editingCalendar.country
          ? { confirmCountryChange }
          : {}),
      };
      if (calendarModal === "edit" && editingCalendar) {
        await api(`/api/org/holiday-calendars/${editingCalendar.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showSuccess("Holiday calendar updated.");
      } else {
        await api("/api/org/holiday-calendars", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Holiday calendar created.");
      }
      setCalendarModal(null);
      setEditingCalendar(null);
      await load();
      if (detailId) await openDetail(detailId);
    } catch (err) {
      showError(mapError(err, "Could not save calendar."));
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (row: HolidayCalendar) => {
    const status = row.status === "active" ? "inactive" : "active";
    try {
      await api(`/api/org/holiday-calendars/${row.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      showSuccess(status === "active" ? "Calendar activated." : "Calendar deactivated.");
      await load();
      if (detailId === row.id) await openDetail(row.id);
    } catch (err) {
      showError(mapError(err, "Could not update status."));
    }
  };

  const deleteCalendar = async (row: HolidayCalendar) => {
    if (
      !window.confirm(
        `Delete holiday calendar "${row.name}"? All holidays in this calendar will be removed.`,
      )
    ) {
      return;
    }
    try {
      await api(`/api/org/holiday-calendars/${row.id}`, { method: "DELETE" });
      showSuccess("Holiday calendar deleted.");
      if (detailId === row.id) closeDetail();
      await load();
    } catch (err) {
      showError(mapError(err, "Could not delete calendar."));
    }
  };

  const openCreateHoliday = () => {
    if (!detail) return;
    setEditingHoliday(null);
    setHolidayForm(emptyHoliday(detail.year));
    setHolidayModal("create");
  };

  const openEditHoliday = (holiday: Holiday) => {
    setEditingHoliday(holiday);
    setHolidayForm({
      name: holiday.name,
      date: holiday.date,
      holidayType: holiday.holidayType,
      description: holiday.description || "",
    });
    setHolidayModal("edit");
  };

  const saveHoliday = async () => {
    if (!detail || !holidayForm.name.trim() || !holidayForm.date.trim()) {
      showError("Holiday name and date are required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: holidayForm.name.trim(),
        date: holidayForm.date,
        holidayType: holidayForm.holidayType,
        description: holidayForm.description.trim() || null,
      };
      if (holidayModal === "edit" && editingHoliday) {
        await api(`/api/org/holiday-calendars/holidays/${editingHoliday.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showSuccess("Holiday updated.");
      } else {
        await api(`/api/org/holiday-calendars/${detail.id}/holidays`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Holiday added.");
      }
      setHolidayModal(null);
      setEditingHoliday(null);
      await openDetail(detail.id);
      await load();
    } catch (err) {
      showError(mapError(err, "Could not save holiday."));
    } finally {
      setSaving(false);
    }
  };

  const removeHoliday = async (holiday: Holiday) => {
    if (!window.confirm(`Remove holiday "${holiday.name}"?`)) return;
    try {
      await api(`/api/org/holiday-calendars/holidays/${holiday.id}`, { method: "DELETE" });
      showSuccess("Holiday removed.");
      if (detailId) await openDetail(detailId);
      await load();
    } catch (err) {
      showError(mapError(err, "Could not remove holiday."));
    }
  };

  const countryChanging =
    calendarModal === "edit" &&
    editingCalendar &&
    calendarForm.country.trim().toUpperCase() !== editingCalendar.country &&
    (editingCalendar.holidayCount > 0 || (editingCalendar.holidays?.length ?? 0) > 0);

  if (loading && !calendars.length) {
    return (
      <section className="card card-compact">
        <LoadingMark label="Loading holiday calendars…" />
      </section>
    );
  }

  return (
    <>
      <section className="card card-compact">
        <div className="section-head">
          <div className="section-head-copy">
            <h2>Holiday calendars</h2>
            <p className="hint">One calendar per organization, country, and year.</p>
          </div>
          {canEdit ? (
            <div className="section-head-actions">
              <Button type="button" variant="ghost" onClick={openCreateCalendar}>
                Add calendar
              </Button>
            </div>
          ) : null}
        </div>

        <div className="policy-holiday-filters">
          <label>
            Search
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or country"
            />
          </label>
          <label>
            Status
            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "inactive", label: "Inactive" },
              ]}
            />
          </label>
          <label>
            Year
            <Select value={yearFilter} onChange={setYearFilter} options={yearOptions()} />
          </label>
          <label>
            Country
            <CountrySelect
              value={countryFilter}
              onChange={setCountryFilter}
              placeholder="All countries"
            />
          </label>
        </div>

        {calendars.length ? (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Country</th>
                  <th>Year</th>
                  <th>Status</th>
                  <th>Holidays</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {calendars.map((row) => (
                  <tr key={row.id} className={detailId === row.id ? "is-selected" : undefined}>
                    <td>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void openDetail(row.id)}
                      >
                        {row.name}
                      </button>
                    </td>
                    <td>{countryLabel(row.country)}</td>
                    <td>{row.year}</td>
                    <td>
                      <span
                        className={`status-pill${row.status !== "active" ? " is-attention" : ""}`}
                      >
                        {row.status === "active" ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>{row.holidayCount}</td>
                    <td>
                      <div className="row-actions inline">
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void openDetail(row.id)}
                        >
                          Open
                        </button>
                        {canEdit ? (
                          <>
                            <button
                              type="button"
                              className="text-btn"
                              onClick={() => openEditCalendar(row)}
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
                              className="text-btn is-danger"
                              onClick={() => void deleteCalendar(row)}
                            >
                              Delete
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="struct-empty-panel">
            <Sun size={28} strokeWidth={1.6} aria-hidden />
            <h3>No holiday calendars yet</h3>
            <p>Create a calendar for each country and year so public holidays are shared.</p>
            {canEdit ? (
              <Button type="button" onClick={openCreateCalendar}>
                Add calendar
              </Button>
            ) : null}
          </div>
        )}
      </section>

      {detailId ? (
        <section className="card card-compact policy-calendar">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>{detail?.name ?? "Calendar"}</h2>
              {detail ? (
                <p className="hint">
                  {countryLabel(detail.country)} · {detail.year} ·{" "}
                  {detail.status === "active" ? "Active" : "Inactive"}
                </p>
              ) : null}
            </div>
            <div className="section-head-actions">
              {canEdit && detail ? (
                <Button type="button" variant="ghost" onClick={openCreateHoliday}>
                  Add holiday
                </Button>
              ) : null}
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={closeDetail}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {detailLoading || !detail ? (
            <LoadingMark label="Loading holidays…" />
          ) : detail.holidays?.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Description</th>
                    {canEdit ? <th /> : null}
                  </tr>
                </thead>
                <tbody>
                  {detail.holidays.map((holiday) => (
                    <tr key={holiday.id}>
                      <td>{holiday.date}</td>
                      <td>{holiday.name}</td>
                      <td>{holiday.holidayTypeLabel}</td>
                      <td>{holiday.description || "—"}</td>
                      {canEdit ? (
                        <td>
                          <div className="row-actions inline">
                            <button
                              type="button"
                              className="text-btn"
                              onClick={() => openEditHoliday(holiday)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="text-btn is-danger"
                              onClick={() => void removeHoliday(holiday)}
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="hint">No holidays in this calendar yet.</p>
          )}
        </section>
      ) : null}

      <FormModal
        open={calendarModal !== null}
        title={calendarModal === "edit" ? "Edit holiday calendar" : "Add holiday calendar"}
        description="Scoped uniquely by organization, country, and year."
        busy={saving}
        submitLabel={calendarModal === "edit" ? "Save calendar" : "Create calendar"}
        onClose={() => {
          if (!saving) {
            setCalendarModal(null);
            setEditingCalendar(null);
          }
        }}
        onSubmit={saveCalendar}
      >
        <label>
          Calendar name
          <input
            value={calendarForm.name}
            onChange={(event) =>
              setCalendarForm((current) => ({ ...current, name: event.target.value }))
            }
            placeholder="India — 2026"
            required
          />
        </label>
        <div className="grid-2">
          <label>
            Year
            <input
              type="number"
              min={2000}
              max={2100}
              value={calendarForm.year}
              onChange={(event) =>
                setCalendarForm((current) => ({ ...current, year: event.target.value }))
              }
              required
            />
          </label>
          <label>
            Country
            <CountrySelect
              value={calendarForm.country}
              onChange={(next) => setCalendarForm((current) => ({ ...current, country: next }))}
              required
            />
          </label>
        </div>
        <label>
          Status
          <Select
            value={calendarForm.status}
            onChange={(next) =>
              setCalendarForm((current) => ({
                ...current,
                status: next === "inactive" ? "inactive" : "active",
              }))
            }
            options={[
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
          />
        </label>
        {countryChanging ? (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={confirmCountryChange}
              onChange={(event) => setConfirmCountryChange(event.target.checked)}
            />
            Confirm country change (this calendar already has holidays)
          </label>
        ) : null}
      </FormModal>

      <FormModal
        open={holidayModal !== null}
        title={
          holidayModal === "edit"
            ? `Edit holiday${detail ? ` · ${detail.name}` : ""}`
            : `Add holiday${detail ? ` · ${detail.name}` : ""}`
        }
        busy={saving}
        submitLabel={holidayModal === "edit" ? "Save holiday" : "Add holiday"}
        onClose={() => {
          if (!saving) {
            setHolidayModal(null);
            setEditingHoliday(null);
          }
        }}
        onSubmit={saveHoliday}
      >
        <label>
          Holiday name
          <input
            value={holidayForm.name}
            onChange={(event) =>
              setHolidayForm((current) => ({ ...current, name: event.target.value }))
            }
            placeholder="Republic Day"
            required
          />
        </label>
        <div className="grid-2">
          <label>
            Date
            <input
              type="date"
              value={holidayForm.date}
              onChange={(event) =>
                setHolidayForm((current) => ({ ...current, date: event.target.value }))
              }
              required
            />
          </label>
          <label>
            Type
            <Select
              value={holidayForm.holidayType}
              onChange={(next) =>
                setHolidayForm((current) => ({
                  ...current,
                  holidayType: (next as HolidayType) || "public",
                }))
              }
              options={HOLIDAY_TYPE_OPTIONS}
            />
          </label>
        </div>
        <label>
          Description
          <textarea
            value={holidayForm.description}
            onChange={(event) =>
              setHolidayForm((current) => ({ ...current, description: event.target.value }))
            }
            rows={3}
            maxLength={500}
            placeholder="Optional notes"
          />
        </label>
      </FormModal>
    </>
  );
}
