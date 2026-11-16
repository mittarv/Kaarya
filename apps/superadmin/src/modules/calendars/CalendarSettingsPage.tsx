import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import ConfirmModal from "../../ui/ConfirmModal";
import KebabMenu from "../../ui/KebabMenu";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";
import { IconChevronLeft, IconChevronRight } from "../admin/icons";

type HolidayType = "public" | "company" | "optional" | "mandatory" | "regional";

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
  { value: "mandatory", label: "Mandatory" },
  { value: "regional", label: "Regional" },
];

const currentYear = () => String(new Date().getFullYear());

const formYearOptions = (includeYear?: string) => {
  const now = new Date().getFullYear();
  const years = new Set<string>();
  for (let year = now; year <= now + 5; year += 1) {
    years.add(String(year));
  }
  if (includeYear && /^\d{4}$/.test(includeYear)) years.add(includeYear);
  return [...years].sort((a, b) => Number(a) - Number(b));
};

const formatDisplayDate = (dateStr: string) => {
  if (!dateStr) return "";
  const clean = dateStr.slice(0, 10);
  const parts = clean.split("-");
  if (parts.length === 3) {
    const year = parts[0];
    const monthNum = Number.parseInt(parts[1], 10) - 1;
    const day = parts[2].padStart(2, "0");
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    if (months[monthNum]) {
      return `${day} ${months[monthNum]} ${year}`;
    }
  }
  return dateStr;
};

const holidayTypeLabel = (type: string) => {
  const match = HOLIDAY_TYPE_OPTIONS.find((opt) => opt.value === type.toLowerCase());
  return match ? match.label : type.charAt(0).toUpperCase() + type.slice(1);
};

function IconEye() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconPencil() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </svg>
  );
}

function IconCopy() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="#ef4444"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}

function IconChevronDown() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="#64748b"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="#94a3b8"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

type CountrySelectProps = {
  value: string;
  onChange: (countryCode: string) => void;
  options: CountryOption[];
  hasError?: boolean;
};

function CountrySelect({ value, onChange, options, hasError }: CountrySelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const selectedCountry = useMemo(
    () => options.find((opt) => opt.code.toUpperCase() === value.toUpperCase()),
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.name.toLowerCase().includes(q));
  }, [options, search]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      className={`calendar-custom-select-wrap${hasError ? " is-invalid" : ""}`}
      ref={containerRef}
    >
      <button
        type="button"
        className={`calendar-custom-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span
          className={selectedCountry ? "calendar-trigger-value" : "calendar-trigger-placeholder"}
        >
          {selectedCountry ? selectedCountry.name : "Select"}
        </span>
        <IconChevronDown />
      </button>

      {open ? (
        <div className="calendar-dropdown-popover" id={listboxId} role="listbox">
          <div className="calendar-dropdown-search-wrap">
            <IconSearch />
            <input
              ref={searchInputRef}
              type="text"
              className="calendar-dropdown-search-input"
              placeholder="Search Country"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search Country"
            />
          </div>

          <div className="calendar-dropdown-list">
            {filteredOptions.length === 0 ? (
              <div className="calendar-dropdown-empty">No countries match your search.</div>
            ) : (
              filteredOptions.map((opt) => {
                const isSelected = opt.code.toUpperCase() === value.toUpperCase();
                return (
                  <button
                    key={opt.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`calendar-dropdown-item${isSelected ? " is-selected" : ""}`}
                    onClick={() => {
                      onChange(opt.code);
                      setOpen(false);
                      setSearch("");
                    }}
                  >
                    {opt.name}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type YearSelectProps = {
  value: string;
  onChange: (year: string) => void;
  options: string[];
};

function YearSelect({ value, onChange, options }: YearSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="calendar-custom-select-wrap" ref={containerRef}>
      <button
        type="button"
        className={`calendar-custom-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="calendar-trigger-value">{value || "Select"}</span>
        <IconChevronDown />
      </button>

      {open ? (
        <div className="calendar-dropdown-popover" id={listboxId} role="listbox">
          <div className="calendar-dropdown-list">
            {options.map((year) => {
              const isSelected = year === value;
              return (
                <button
                  key={year}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`calendar-dropdown-item${isSelected ? " is-selected" : ""}`}
                  onClick={() => {
                    onChange(year);
                    setOpen(false);
                  }}
                >
                  {year}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type HolidayTypeSelectProps = {
  value: string;
  onChange: (type: HolidayType) => void;
  options: Array<{ value: HolidayType; label: string }>;
  hasError?: boolean;
};

function HolidayTypeSelect({ value, onChange, options, hasError }: HolidayTypeSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value.toLowerCase()),
    [options, value],
  );

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      className={`calendar-custom-select-wrap${hasError ? " is-invalid" : ""}`}
      ref={containerRef}
    >
      <button
        type="button"
        className={`calendar-custom-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span
          className={selectedOption ? "calendar-trigger-value" : "calendar-trigger-placeholder"}
        >
          {selectedOption ? selectedOption.label : "Select"}
        </span>
        <IconChevronDown />
      </button>

      {open ? (
        <div className="calendar-dropdown-popover" id={listboxId} role="listbox">
          <div className="calendar-dropdown-list">
            {options.map((opt) => {
              const isSelected = opt.value === value.toLowerCase();
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`calendar-dropdown-item${isSelected ? " is-selected" : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function CalendarSettingsPage() {
  const { setNotice, setError } = usePlatform();
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [calendars, setCalendars] = useState<HolidayCalendar[]>([]);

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

  const [holidayModal, setHolidayModal] = useState<"create" | "edit" | null>(null);
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [holidayForm, setHolidayForm] = useState({
    name: "",
    date: "",
    holidayType: "public" as HolidayType,
  });
  const [holidayAttempted, setHolidayAttempted] = useState(false);

  const [saving, setSaving] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<HolidayCalendar | null>(null);
  const [pendingDeleteCalendar, setPendingDeleteCalendar] = useState<HolidayCalendar | null>(null);
  const [pendingDeleteHoliday, setPendingDeleteHoliday] = useState<Holiday | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [calendarAttempted, setCalendarAttempted] = useState(false);

  const [calendarPage, setCalendarPage] = useState(1);
  const CALENDARS_PER_PAGE = 6;
  const totalCalendarPages = Math.max(1, Math.ceil(calendars.length / CALENDARS_PER_PAGE));
  const safeCalendarPage = Math.min(Math.max(1, calendarPage), totalCalendarPages);
  const pagedCalendars = calendars.slice(
    (safeCalendarPage - 1) * CALENDARS_PER_PAGE,
    safeCalendarPage * CALENDARS_PER_PAGE,
  );

  const [holidayPage, setHolidayPage] = useState(1);
  const HOLIDAYS_PER_PAGE = 6;
  const holidaysList = detail?.holidays ?? [];
  const totalHolidayPages = Math.max(1, Math.ceil(holidaysList.length / HOLIDAYS_PER_PAGE));
  const safeHolidayPage = Math.min(Math.max(1, holidayPage), totalHolidayPages);
  const pagedHolidays = holidaysList.slice(
    (safeHolidayPage - 1) * HOLIDAYS_PER_PAGE,
    safeHolidayPage * HOLIDAYS_PER_PAGE,
  );

  const countryLabel = (code: string) =>
    countries.find((row) => row.code.toUpperCase() === code.toUpperCase())?.name ?? code;

  const calendarLabel = (row: { name?: string; country: string; year: number }) =>
    row.name?.trim() || `${countryLabel(row.country)} ${row.year}`;

  const load = async () => {
    const body = await api<{ success: true; data: HolidayCalendar[] }>(
      "/api/platform/holiday-calendars",
    );
    setCalendars(body.data);
  };

  useEffect(() => {
    void api<{ success: true; data: CountryOption[] }>("/api/catalog/countries")
      .then((body) => setCountries(body.data ?? []))
      .catch(() => setCountries([]));
  }, []);

  const calendarsBooted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    if (!calendarsBooted.current) setLoading(true);
    void api<{ success: true; data: HolidayCalendar[] }>("/api/platform/holiday-calendars")
      .then((body) => {
        if (!cancelled) setCalendars(body.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load calendars.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          calendarsBooted.current = true;
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [setError]);

  const openCreateCalendar = () => {
    setDetail(null);
    setDetailLoading(false);
    setEditingHoliday(null);
    setHolidayModal(null);
    setEditingCalendar(null);
    setCalendarForm({
      name: "",
      year: currentYear(),
      country: "",
    });
    setConfirmCountryChange(false);
    setCalendarAttempted(false);
    setCalendarModal("create");
  };

  const blankHolidayForm = (year?: number) => ({
    name: "",
    date: year ? `${year}-01-26` : "",
    holidayType: "public" as HolidayType,
  });

  const openDetail = async (id: string) => {
    setCalendarModal(null);
    setEditingCalendar(null);
    if (detail?.id !== id) {
      setDetailLoading(true);
      setHolidayPage(1);
    }
    setEditingHoliday(null);
    setHolidayModal(null);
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

  const openCreateHoliday = () => {
    setEditingHoliday(null);
    setHolidayAttempted(false);
    const year = detail?.year ?? new Date().getFullYear();
    setHolidayForm({
      name: "",
      date: `${year}-01-26`,
      holidayType: "" as HolidayType,
    });
    setHolidayModal("create");
  };

  const openEditHoliday = (holiday: Holiday) => {
    setEditingHoliday(holiday);
    setHolidayAttempted(false);
    setHolidayForm({
      name: holiday.name,
      date: holiday.date.slice(0, 10),
      holidayType: holiday.holidayType,
    });
    setHolidayModal("edit");
  };

  const saveCalendar = async () => {
    setCalendarAttempted(true);
    const country = calendarForm.country.trim().toUpperCase();
    const year = Number.parseInt(calendarForm.year, 10);
    if (!country || !year) {
      setError("Country is required.");
      return;
    }
    const countryName = countryLabel(country);
    const name = calendarForm.name.trim() || `${countryName} ${year}`;

    setSaving(true);
    try {
      const payload = {
        name,
        year,
        country,
        ...(calendarModal === "edit" &&
        editingCalendar &&
        country !== editingCalendar.country.toUpperCase()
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

  const confirmStatus = async () => {
    if (!pendingStatus || deleting) return;
    const row = pendingStatus;
    const status = row.status === "active" ? "inactive" : "active";
    setDeleting(true);
    try {
      await api(`/api/platform/holiday-calendars/${row.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice(status === "active" ? "Calendar activated." : "Calendar deactivated.");
      setPendingStatus(null);
      await load();
      if (detail?.id === row.id) await openDetail(row.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status.");
    } finally {
      setDeleting(false);
    }
  };

  const copyCalendar = async (row: HolidayCalendar) => {
    const targetYear = row.year + 1;
    if (copyingId || targetYear > 2100) return;
    setCopyingId(row.id);
    try {
      const body = await api<{ success: true; message?: string }>(
        `/api/platform/holiday-calendars/${row.id}/copy`,
        { method: "POST" },
      );
      setNotice(
        body.message ||
          `Copied ${calendarLabel(row)} to ${targetYear} as inactive. Check movable holidays before activating.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not copy this calendar.");
    } finally {
      setCopyingId(null);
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
    setHolidayAttempted(true);
    if (
      !detail ||
      !holidayForm.name.trim() ||
      !holidayForm.date.trim() ||
      !holidayForm.holidayType
    ) {
      setError("Holiday name, date, and type are required.");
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
      setHolidayModal(null);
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
    calendarForm.country.trim().toUpperCase() !== editingCalendar.country.toUpperCase() &&
    (editingCalendar.holidayCount > 0 || (editingCalendar.holidays?.length ?? 0) > 0);

  const isCalendarFormDirty =
    calendarModal === "create"
      ? Boolean(calendarForm.country.trim())
      : calendarModal === "edit" && editingCalendar
        ? calendarForm.country.trim().toUpperCase() !== editingCalendar.country.toUpperCase() ||
          calendarForm.year.trim() !== String(editingCalendar.year)
        : false;

  const canSubmitCalendar =
    Boolean(calendarForm.country.trim() && calendarForm.year.trim()) &&
    isCalendarFormDirty &&
    (!countryChanging || confirmCountryChange);

  const canSubmitHoliday = Boolean(
    holidayForm.name.trim() && holidayForm.date.trim() && holidayForm.holidayType,
  );

  return (
    <div className="sa-page">
      {!detail && !detailLoading ? (
        <AdminPageHeader
          title="Holiday calendars"
          description="One calendar per country and year. Attach calendars to entities from each entity's settings."
          actions={
            <Button type="button" className="admin-btn-primary" onClick={openCreateCalendar}>
              Add calendar
            </Button>
          }
        />
      ) : null}

      {detail || detailLoading ? null : (
        <div className="admin-page-body">
          {loading ? <p className="admin-loading">Loading holiday calendars…</p> : null}

          {!loading && calendars.length === 0 ? (
            <div className="admin-card admin-empty">
              <h3>No holiday calendars yet</h3>
              <p>Add a calendar for a country and year, then attach it to entities.</p>
              <Button type="button" className="admin-btn-primary" onClick={openCreateCalendar}>
                Add calendar
              </Button>
            </div>
          ) : null}

          {!loading && calendars.length > 0 ? (
            <div className="admin-card calendar-table-card">
              <table className="calendar-table">
                <thead>
                  <tr>
                    <th>Country</th>
                    <th>Holidays</th>
                    <th>Year</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedCalendars.map((row) => (
                    <tr key={row.id}>
                      <td className="calendar-country-cell">
                        <span className="calendar-country-name">{calendarLabel(row)}</span>
                      </td>
                      <td className="calendar-holidays-cell">
                        <span className="calendar-holidays-count">{row.holidayCount}</span>
                      </td>
                      <td className="calendar-year-cell">{row.year}</td>
                      <td className="calendar-actions-cell">
                        <KebabMenu
                          label={`${calendarLabel(row)} actions`}
                          items={[
                            {
                              label: "View",
                              icon: <IconEye />,
                              onClick: () => void openDetail(row.id),
                            },
                            {
                              label: "Edit",
                              icon: <IconPencil />,
                              onClick: () => {
                                setDetail(null);
                                setDetailLoading(false);
                                setEditingHoliday(null);
                                setHolidayModal(null);
                                setEditingCalendar(row);
                                setCalendarForm({
                                  name: row.name,
                                  year: String(row.year),
                                  country: row.country,
                                });
                                setConfirmCountryChange(false);
                                setCalendarAttempted(false);
                                setCalendarModal("edit");
                              },
                            },
                            {
                              label: `Copy to ${row.year + 1}`,
                              icon: <IconCopy />,
                              disabled: copyingId === row.id || row.year >= 2100,
                              title:
                                row.year >= 2100
                                  ? "There is no later year this calendar can be copied into."
                                  : undefined,
                              onClick: () => void copyCalendar(row),
                            },
                            {
                              label: "Delete",
                              icon: <IconTrash />,
                              danger: true,
                              onClick: () => askDeleteCalendar(row),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {calendars.length > 6 ? (
                <div className="orgs-table-footer">
                  <div
                    className="orgs-pagination"
                    role="navigation"
                    aria-label="Holiday calendars pagination"
                  >
                    <button
                      type="button"
                      className="orgs-page-btn"
                      disabled={safeCalendarPage <= 1}
                      onClick={() => setCalendarPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                      title="Previous page"
                    >
                      <IconChevronLeft width={16} height={16} />
                    </button>

                    <button
                      type="button"
                      className="orgs-page-btn is-active"
                      aria-label={`Page ${safeCalendarPage}`}
                      aria-current="page"
                    >
                      {safeCalendarPage}
                    </button>

                    <button
                      type="button"
                      className="orgs-page-btn"
                      disabled={safeCalendarPage >= totalCalendarPages}
                      onClick={() => setCalendarPage((p) => Math.min(totalCalendarPages, p + 1))}
                      aria-label="Next page"
                      title="Next page"
                    >
                      <IconChevronRight width={16} height={16} />
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {detail || detailLoading ? (
        <div className="admin-page-body">
          <div className="calendar-detail-header-row">
            <div className="calendar-detail-header-copy">
              <div className="calendar-detail-title-row">
                <button
                  type="button"
                  className="calendar-back-btn"
                  aria-label="Back to holiday calendars"
                  onClick={() => {
                    if (saving) return;
                    setEditingHoliday(null);
                    setHolidayModal(null);
                    setDetail(null);
                    setDetailLoading(false);
                  }}
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="19" y1="12" x2="5" y2="12" />
                    <polyline points="12 19 5 12 12 5" />
                  </svg>
                </button>
                <h2>{detail ? calendarLabel(detail) : "Holiday calendar"}</h2>
              </div>
              <p className="calendar-detail-subtitle">
                {detail
                  ? `${detail.entityCount && detail.entityCount > 0 ? `Used by ${detail.entityCount} ${detail.entityCount === 1 ? "entity" : "entities"}` : "Not used by any entity"}. ${detail.holidayCount} ${detail.holidayCount === 1 ? "holiday" : "holidays"}.`
                  : "Loading…"}
              </p>
            </div>
            {detail ? (
              <Button type="button" className="admin-btn-primary" onClick={openCreateHoliday}>
                Add Holiday
              </Button>
            ) : null}
          </div>

          <div className="admin-card calendar-table-card">
            {detailLoading || !detail ? (
              <p className="admin-loading" style={{ padding: "1.5rem" }}>
                Loading calendar…
              </p>
            ) : (detail.holidays ?? []).length === 0 ? (
              <div className="admin-card admin-empty" style={{ border: "none" }}>
                <h3>No holidays yet</h3>
                <p>Add holidays to this calendar.</p>
                <Button type="button" className="admin-btn-primary" onClick={openCreateHoliday}>
                  Add Holiday
                </Button>
              </div>
            ) : (
              <>
                <table className="calendar-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Holidays</th>
                      <th>Holidays Type</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedHolidays.map((holiday) => (
                      <tr key={holiday.id}>
                        <td className="calendar-date-cell">{formatDisplayDate(holiday.date)}</td>
                        <td className="calendar-holiday-name-cell">
                          <span className="calendar-holiday-name">{holiday.name}</span>
                        </td>
                        <td className="calendar-holiday-type-cell">
                          {holiday.holidayTypeLabel || holidayTypeLabel(holiday.holidayType)}
                        </td>
                        <td className="calendar-actions-cell">
                          <KebabMenu
                            label={`${holiday.name} actions`}
                            items={[
                              {
                                label: "Edit",
                                icon: <IconPencil />,
                                onClick: () => openEditHoliday(holiday),
                              },
                              {
                                label: "Delete",
                                icon: <IconTrash />,
                                danger: true,
                                onClick: () => askRemoveHoliday(holiday),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {holidaysList.length > 6 ? (
                  <div className="orgs-table-footer">
                    <div
                      className="orgs-pagination"
                      role="navigation"
                      aria-label="Holidays pagination"
                    >
                      <button
                        type="button"
                        className="orgs-page-btn"
                        disabled={safeHolidayPage <= 1}
                        onClick={() => setHolidayPage((p) => Math.max(1, p - 1))}
                        aria-label="Previous page"
                        title="Previous page"
                      >
                        <IconChevronLeft width={16} height={16} />
                      </button>

                      <button
                        type="button"
                        className="orgs-page-btn is-active"
                        aria-label={`Page ${safeHolidayPage}`}
                        aria-current="page"
                      >
                        {safeHolidayPage}
                      </button>

                      <button
                        type="button"
                        className="orgs-page-btn"
                        disabled={safeHolidayPage >= totalHolidayPages}
                        onClick={() => setHolidayPage((p) => Math.min(totalHolidayPages, p + 1))}
                        aria-label="Next page"
                        title="Next page"
                      >
                        <IconChevronRight width={16} height={16} />
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}

      {calendarModal ? (
        <AdminModal
          title={calendarModal === "create" ? "Add Calendar" : "Edit Calendar"}
          subtitle={
            calendarModal === "create"
              ? "Set up a holiday calendar for your organization."
              : "Update the holiday calendar details for the selected country and year."
          }
          size="md"
          onClose={() => !saving && setCalendarModal(null)}
          footer={
            <div className="calendar-modal-footer-actions">
              <button
                type="button"
                className="calendar-modal-btn-cancel"
                disabled={saving}
                onClick={() => setCalendarModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`calendar-modal-btn-add${!canSubmitCalendar ? " is-disabled" : ""}`}
                disabled={!canSubmitCalendar || saving}
                onClick={() => void saveCalendar()}
              >
                {saving ? "Saving…" : "Add"}
              </button>
            </div>
          }
        >
          <div className="calendar-modal-form">
            <div className="calendar-modal-field">
              <label className="calendar-modal-label">Country</label>
              <CountrySelect
                value={calendarForm.country}
                onChange={(code) =>
                  setCalendarForm((current) => ({
                    ...current,
                    country: code,
                    name: `${countryLabel(code)} ${current.year}`,
                  }))
                }
                options={countries}
                hasError={calendarAttempted && !calendarForm.country.trim()}
              />
              {calendarAttempted && !calendarForm.country.trim() ? (
                <small className="field-error">Country is required.</small>
              ) : null}
            </div>

            <div className="calendar-modal-field">
              <label className="calendar-modal-label">Year</label>
              <YearSelect
                value={calendarForm.year}
                onChange={(year) =>
                  setCalendarForm((current) => ({
                    ...current,
                    year,
                    name: current.country ? `${countryLabel(current.country)} ${year}` : "",
                  }))
                }
                options={formYearOptions(calendarForm.year)}
              />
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

      {holidayModal ? (
        <AdminModal
          title={holidayModal === "create" ? "Add Holiday" : "Edit Holiday"}
          subtitle={
            holidayModal === "create"
              ? "Enter the holiday details to add it to the holiday calendar."
              : "Make changes to the holiday details below."
          }
          size="md"
          onClose={() => !saving && setHolidayModal(null)}
          footer={
            <div className="calendar-modal-footer-actions">
              <button
                type="button"
                className="calendar-modal-btn-cancel"
                disabled={saving}
                onClick={() => setHolidayModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`calendar-modal-btn-add${!canSubmitHoliday ? " is-disabled" : ""}`}
                disabled={!canSubmitHoliday || saving}
                onClick={() => void saveHoliday()}
              >
                {saving ? "Saving…" : holidayModal === "create" ? "Add" : "Save changes"}
              </button>
            </div>
          }
        >
          <div className="calendar-modal-form">
            <div className="calendar-modal-field">
              <label className="calendar-modal-label">Holiday Name</label>
              <input
                type="text"
                className={`calendar-modal-input${holidayAttempted && !holidayForm.name.trim() ? " is-invalid" : ""}`}
                placeholder="eg. Republic Day"
                maxLength={120}
                value={holidayForm.name}
                onChange={(e) => setHolidayForm((prev) => ({ ...prev, name: e.target.value }))}
                required
              />
              {holidayAttempted && !holidayForm.name.trim() ? (
                <small className="field-error">Holiday name is required.</small>
              ) : null}
            </div>

            <div className="calendar-modal-field">
              <label className="calendar-modal-label">Date</label>
              <input
                type="date"
                className={`calendar-modal-input${holidayAttempted && !holidayForm.date.trim() ? " is-invalid" : ""}`}
                value={holidayForm.date}
                onChange={(e) => setHolidayForm((prev) => ({ ...prev, date: e.target.value }))}
                required
              />
              {holidayAttempted && !holidayForm.date.trim() ? (
                <small className="field-error">Date is required.</small>
              ) : null}
            </div>

            <div className="calendar-modal-field">
              <label className="calendar-modal-label">Type</label>
              <HolidayTypeSelect
                value={holidayForm.holidayType}
                onChange={(type) => setHolidayForm((prev) => ({ ...prev, holidayType: type }))}
                options={HOLIDAY_TYPE_OPTIONS}
                hasError={holidayAttempted && !holidayForm.holidayType}
              />
              {holidayAttempted && !holidayForm.holidayType ? (
                <small className="field-error">Holiday type is required.</small>
              ) : null}
            </div>
          </div>
        </AdminModal>
      ) : null}

      {pendingStatus ? (
        <ConfirmModal
          title={
            pendingStatus.status === "active"
              ? `Deactivate ${calendarLabel(pendingStatus)}?`
              : `Activate ${calendarLabel(pendingStatus)}?`
          }
          description={
            pendingStatus.status === "active"
              ? "Entities will no longer be able to attach this calendar. Existing attachments stay until you remove them."
              : "Entities will be able to use this calendar again."
          }
          confirmLabel={pendingStatus.status === "active" ? "Deactivate" : "Activate"}
          danger={pendingStatus.status === "active"}
          busy={deleting}
          onClose={() => !deleting && setPendingStatus(null)}
          onConfirm={() => void confirmStatus()}
        />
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
    </div>
  );
}
