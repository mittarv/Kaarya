import { useEffect, useMemo, useState } from "react";
import { usePlatform } from "../admin/PlatformContext";
import { api } from "../../lib/api";
import AdminPageHeader from "../admin/AdminPageHeader";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

type HolidayType = "public" | "company" | "optional";

type Holiday = {
  id: string;
  name: string;
  date: string;
  holidayType: HolidayType;
  holidayTypeLabel?: string;
  description?: string | null;
};

type HolidayCalendar = {
  id: string;
  organizationId: string;
  name: string;
  country: string;
  year: number;
  status: string;
  holidayCount?: number;
  holidays?: Holiday[];
};

type Country = {
  code: string;
  name: string;
};

export default function HolidayCalendarsPage() {
  const { orgs, setNotice, setError } = usePlatform();

  const [calendars, setCalendars] = useState<HolidayCalendar[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [selectedCalendar, setSelectedCalendar] = useState<HolidayCalendar | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [filterOrg, setFilterOrg] = useState("");
  const currentYear = new Date().getFullYear();
  const [filterYear, setFilterYear] = useState("");
  const [filterStatus, setFilterStatus] = useState("");

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Modals state
  const [editingCalendar, setEditingCalendar] = useState<{
    id?: string;
    organizationId?: string;
    name?: string;
    country?: string;
    year?: number;
    status?: string;
  } | null>(null);

  const [editingHoliday, setEditingHoliday] = useState<{
    id?: string;
    name?: string;
    date?: string;
    holidayType?: HolidayType;
    description?: string;
  } | null>(null);

  const countryMap = useMemo(() => {
    return new Map(countries.map((c) => [c.code, c.name]));
  }, [countries]);

  const countryName = (code: string) => countryMap.get(code) || code;

  useEffect(() => {
    loadCountries();
  }, []);

  useEffect(() => {
    if (!selectedCalendar) {
      loadCalendars();
    }
  }, [search, filterOrg, filterYear, filterStatus, selectedCalendar]);

  const loadCountries = async () => {
    try {
      const res = await api<{ data: Country[] }>("/api/catalog/countries");
      setCountries(res.data || []);
    } catch {
      // Catalog fallback if needed
    }
  };

  const loadCalendars = async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (search) query.set("search", search);
      if (filterOrg) query.set("organizationId", filterOrg);
      if (filterYear) query.set("year", filterYear);
      if (filterStatus) query.set("status", filterStatus);

      const res = await api<{ data: HolidayCalendar[] }>(
        `/api/platform/holiday-calendars?${query.toString()}`,
      );
      setCalendars(res.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load holiday calendars");
    } finally {
      setLoading(false);
    }
  };

  const loadCalendarDetails = async (id: string) => {
    setLoading(true);
    try {
      const res = await api<{ data: HolidayCalendar }>(`/api/platform/holiday-calendars/${id}`);
      setSelectedCalendar(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load calendar details");
    } finally {
      setLoading(false);
    }
  };

  const saveCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCalendar) return;
    setBusy(true);
    setError("");
    try {
      if (editingCalendar.id) {
        await api(`/api/platform/holiday-calendars/${editingCalendar.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: editingCalendar.name,
            country: editingCalendar.country,
            year: editingCalendar.year,
            status: editingCalendar.status || "active",
          }),
        });
        setNotice("Calendar updated.");
      } else {
        await api("/api/platform/holiday-calendars", {
          method: "POST",
          body: JSON.stringify({
            organizationId: editingCalendar.organizationId,
            name: editingCalendar.name,
            country: editingCalendar.country,
            year: editingCalendar.year,
            status: editingCalendar.status || "active",
          }),
        });
        setNotice("Calendar created.");
      }
      setEditingCalendar(null);
      loadCalendars();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save calendar");
    } finally {
      setBusy(false);
    }
  };

  const deleteCalendar = async (id: string) => {
    if (!confirm("Are you sure you want to delete this calendar?")) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/platform/holiday-calendars/${id}`, { method: "DELETE" });
      setNotice("Calendar deleted.");
      loadCalendars();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete calendar");
    } finally {
      setBusy(false);
    }
  };

  const saveHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHoliday || !selectedCalendar) return;
    setBusy(true);
    setError("");
    try {
      if (editingHoliday.id) {
        await api(`/api/platform/holiday-calendars/holidays/${editingHoliday.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: editingHoliday.name,
            date: editingHoliday.date,
            holidayType: editingHoliday.holidayType,
            description: editingHoliday.description || null,
          }),
        });
        setNotice("Holiday updated.");
      } else {
        await api(`/api/platform/holiday-calendars/${selectedCalendar.id}/holidays`, {
          method: "POST",
          body: JSON.stringify({
            name: editingHoliday.name,
            date: editingHoliday.date,
            holidayType: editingHoliday.holidayType,
            description: editingHoliday.description || null,
          }),
        });
        setNotice("Holiday added.");
      }
      setEditingHoliday(null);
      loadCalendarDetails(selectedCalendar.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save holiday");
    } finally {
      setBusy(false);
    }
  };

  const deleteHoliday = async (id: string) => {
    if (!confirm("Are you sure you want to delete this holiday?") || !selectedCalendar) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/platform/holiday-calendars/holidays/${id}`, { method: "DELETE" });
      setNotice("Holiday deleted.");
      loadCalendarDetails(selectedCalendar.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete holiday");
    } finally {
      setBusy(false);
    }
  };

  if (selectedCalendar) {
    const orgName =
      orgs.find((o) => o.id === selectedCalendar.organizationId)?.name ||
      selectedCalendar.organizationId;
    return (
      <div className="admin-page">
        <AdminPageHeader
          title={selectedCalendar.name}
          description={`${orgName} · ${countryName(selectedCalendar.country)} · ${selectedCalendar.year}`}
          actions={
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <Button type="button" variant="ghost" onClick={() => setSelectedCalendar(null)}>
                Back
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                onClick={() =>
                  setEditingHoliday({
                    holidayType: "public",
                    date: `${selectedCalendar.year}-01-01`,
                  })
                }
              >
                Add Holiday
              </Button>
            </div>
          }
        />
        <div className="admin-page-body">
          <div className="admin-card">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Description</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {selectedCalendar.holidays?.map((h) => (
                  <tr key={h.id}>
                    <td>{h.date}</td>
                    <td>
                      <strong>{h.name}</strong>
                    </td>
                    <td>
                      <span className="admin-badge is-neutral">
                        {h.holidayTypeLabel || h.holidayType || "Public"}
                      </span>
                    </td>
                    <td>{h.description || "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="admin-link-btn"
                        onClick={() =>
                          setEditingHoliday({
                            id: h.id,
                            name: h.name,
                            date: h.date,
                            holidayType: h.holidayType,
                            description: h.description || "",
                          })
                        }
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="admin-link-btn is-danger"
                        onClick={() => deleteHoliday(h.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
                {(!selectedCalendar.holidays || selectedCalendar.holidays.length === 0) && (
                  <tr>
                    <td colSpan={5}>No holidays added yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {editingHoliday && (
          <AdminModal
            title={editingHoliday.id ? "Edit Holiday" : "Add Holiday"}
            onClose={() => setEditingHoliday(null)}
          >
            <form onSubmit={saveHoliday} className="admin-form">
              <div className="admin-form-row">
                <label>Holiday Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Independence Day"
                  value={editingHoliday.name || ""}
                  onChange={(e) => setEditingHoliday({ ...editingHoliday, name: e.target.value })}
                />
              </div>
              <div className="admin-form-row">
                <label>Date</label>
                <input
                  type="date"
                  required
                  value={editingHoliday.date || ""}
                  onChange={(e) => setEditingHoliday({ ...editingHoliday, date: e.target.value })}
                />
              </div>
              <div className="admin-form-row">
                <label>Holiday Type</label>
                <select
                  required
                  value={editingHoliday.holidayType || "public"}
                  onChange={(e) =>
                    setEditingHoliday({
                      ...editingHoliday,
                      holidayType: e.target.value as HolidayType,
                    })
                  }
                >
                  <option value="public">Public</option>
                  <option value="company">Company</option>
                  <option value="optional">Optional</option>
                </select>
              </div>
              <div className="admin-form-row">
                <label>Description (optional)</label>
                <input
                  type="text"
                  placeholder="Brief note or info"
                  value={editingHoliday.description || ""}
                  onChange={(e) =>
                    setEditingHoliday({ ...editingHoliday, description: e.target.value })
                  }
                />
              </div>
              <div className="admin-form-actions">
                <Button type="button" variant="ghost" onClick={() => setEditingHoliday(null)}>
                  Cancel
                </Button>
                <Button type="submit" className="admin-btn-primary" disabled={busy}>
                  Save Holiday
                </Button>
              </div>
            </form>
          </AdminModal>
        )}
      </div>
    );
  }

  return (
    <div className="admin-page">
      <AdminPageHeader
        title="Holiday Calendars"
        description="Configure holiday calendars at organization & country level."
        actions={
          <Button
            type="button"
            className="admin-btn-primary"
            onClick={() =>
              setEditingCalendar({
                year: currentYear,
                status: "active",
                organizationId: orgs[0]?.id || "",
                country: countries[0]?.code || "IN",
              })
            }
          >
            Create Calendar
          </Button>
        }
      />

      <div className="admin-page-body">
        <div style={{ display: "flex", gap: "1rem", marginBottom: "1rem", flexWrap: "wrap" }}>
          <input
            type="text"
            placeholder="Search calendars..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={filterOrg} onChange={(e) => setFilterOrg(e.target.value)}>
            <option value="">All Entities</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <select value={filterYear} onChange={(e) => setFilterYear(e.target.value)}>
            <option value="">All Years</option>
            {[currentYear - 1, currentYear, currentYear + 1, currentYear + 2].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>

        {loading ? (
          <p>Loading calendars...</p>
        ) : (
          <div className="admin-card">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Entity</th>
                  <th>Name</th>
                  <th>Country</th>
                  <th>Year</th>
                  <th>Holidays</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {calendars.map((cal) => {
                  const orgName =
                    orgs.find((o) => o.id === cal.organizationId)?.name || cal.organizationId;
                  const isActive = (cal.status || "").toLowerCase() === "active";
                  return (
                    <tr key={cal.id}>
                      <td>{orgName}</td>
                      <td>
                        <button
                          type="button"
                          className="admin-link-btn"
                          onClick={() => loadCalendarDetails(cal.id)}
                        >
                          <strong>{cal.name}</strong>
                        </button>
                      </td>
                      <td>{countryName(cal.country)}</td>
                      <td>{cal.year}</td>
                      <td>{cal.holidayCount ?? cal.holidays?.length ?? 0}</td>
                      <td>
                        <span className={`admin-badge ${isActive ? "is-success" : "is-warning"}`}>
                          {isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="admin-link-btn"
                          onClick={() =>
                            setEditingCalendar({
                              id: cal.id,
                              organizationId: cal.organizationId,
                              name: cal.name,
                              country: cal.country,
                              year: cal.year,
                              status: cal.status,
                            })
                          }
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="admin-link-btn is-danger"
                          onClick={() => deleteCalendar(cal.id)}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {calendars.length === 0 && (
                  <tr>
                    <td colSpan={7}>No holiday calendars found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editingCalendar && (
        <AdminModal
          title={editingCalendar.id ? "Edit Calendar" : "Create Calendar"}
          onClose={() => setEditingCalendar(null)}
        >
          <form onSubmit={saveCalendar} className="admin-form">
            <div className="admin-form-row">
              <label>Entity</label>
              <select
                required
                disabled={!!editingCalendar.id}
                value={editingCalendar.organizationId || ""}
                onChange={(e) =>
                  setEditingCalendar({ ...editingCalendar, organizationId: e.target.value })
                }
              >
                <option value="">Select Entity...</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-form-row">
              <label>Calendar Name</label>
              <input
                type="text"
                required
                placeholder="e.g. India Holidays 2026"
                value={editingCalendar.name || ""}
                onChange={(e) => setEditingCalendar({ ...editingCalendar, name: e.target.value })}
              />
            </div>
            <div className="admin-form-row">
              <label>Year</label>
              <select
                required
                value={editingCalendar.year || ""}
                onChange={(e) =>
                  setEditingCalendar({ ...editingCalendar, year: parseInt(e.target.value, 10) })
                }
              >
                <option value="">Select Year...</option>
                {[currentYear - 1, currentYear, currentYear + 1, currentYear + 2].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-form-row">
              <label>Country</label>
              <select
                required
                value={editingCalendar.country || ""}
                onChange={(e) =>
                  setEditingCalendar({ ...editingCalendar, country: e.target.value })
                }
              >
                <option value="">Select Country...</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-form-row">
              <label>Status</label>
              <select
                required
                value={editingCalendar.status || "active"}
                onChange={(e) => setEditingCalendar({ ...editingCalendar, status: e.target.value })}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            <div className="admin-form-actions">
              <Button type="button" variant="ghost" onClick={() => setEditingCalendar(null)}>
                Cancel
              </Button>
              <Button type="submit" className="admin-btn-primary" disabled={busy}>
                {editingCalendar.id ? "Save Changes" : "Create Calendar"}
              </Button>
            </div>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
