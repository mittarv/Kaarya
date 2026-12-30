import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ChevronDown } from "lucide-react";
import { api } from "../lib/api";
import {
  mergeTrackerEmployeePages,
  moveActiveTrackerOption,
  trackerEmployeeAtOptionIndex,
  trackerEmployeeClickIsOutside,
  trackerEmployeeRosterUrl,
  visibleTrackerEmployeeOptions,
} from "../lib/tracker-selection";

export type TrackerEmployeeOption = {
  membershipId: string;
  firstName: string | null;
  lastName: string | null;
  employeeNumber: string | null;
  canViewAttendance: boolean;
  canViewLeave: boolean;
  canRecordLeave?: boolean;
};

type ApiTrackerEmployeeOption = Omit<
  TrackerEmployeeOption,
  "canViewAttendance" | "canViewLeave"
> & {
  canViewAttendance?: boolean;
  canViewLeave?: boolean;
};

type RosterResponse = {
  success: true;
  data: {
    members: ApiTrackerEmployeeOption[];
    pagination: { page: number; perPage: number; total: number; totalPages: number };
  };
};

const labelFor = (person: TrackerEmployeeOption) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
  const label = name || person.employeeNumber || "Employee";
  return name && person.employeeNumber ? `${label} (${person.employeeNumber})` : label;
};

const normalizeEmployee = (employee: ApiTrackerEmployeeOption): TrackerEmployeeOption => ({
  ...employee,
  canViewAttendance: employee.canViewAttendance ?? false,
  canViewLeave: employee.canViewLeave ?? false,
});

export default function TrackerEmployeeSelect({
  value,
  selected,
  tracker,
  contextKey,
  onChange,
  endpoint = "/api/org/tracker/employees",
  showAllEmployees = true,
  resolveSelection = false,
  lookupEnabled = true,
  initialLabel = "",
  locked = false,
  placeholder = "Select employee",
  disabled = false,
  compact = false,
  onSelectionValidation,
  mergePages = mergeTrackerEmployeePages,
}: {
  value: string;
  selected: TrackerEmployeeOption | null;
  tracker: "attendance" | "leave";
  contextKey: string;
  onChange: (membershipId: string, employee: TrackerEmployeeOption | null) => void;
  endpoint?: string;
  showAllEmployees?: boolean;
  resolveSelection?: boolean;
  lookupEnabled?: boolean;
  initialLabel?: string;
  locked?: boolean;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  onSelectionValidation?: (result: {
    membershipId: string;
    employee: TrackerEmployeeOption | null;
    loading: boolean;
    error: boolean;
  }) => void;
  mergePages?: (
    current: TrackerEmployeeOption[],
    incoming: TrackerEmployeeOption[],
  ) => TrackerEmployeeOption[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [rows, setRows] = useState<TrackerEmployeeOption[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [resolvedSelection, setResolvedSelection] = useState<TrackerEmployeeOption | null>(null);
  const [resolvedSelectionId, setResolvedSelectionId] = useState("");
  const [selectionLoading, setSelectionLoading] = useState(false);
  const [selectionError, setSelectionError] = useState(false);
  const [selectionRetry, setSelectionRetry] = useState(0);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const seq = useRef(0);
  const selectionSeq = useRef(0);
  const validationCallback = useRef(onSelectionValidation);
  const firstPageCache = useRef(new Map<string, RosterResponse>());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  useEffect(() => {
    validationCallback.current = onSelectionValidation;
  }, [onSelectionValidation]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!open || locked) return;
    const requestSeq = ++seq.current;
    let cancelled = false;
    const requestedPage = 1;
    const cacheKey = `${contextKey}|${endpoint}|${tracker}|${debouncedQuery}`;
    const cached =
      endpoint === "/api/org/tracker/employees" ? firstPageCache.current.get(cacheKey) : undefined;
    if (cached) {
      setRows(cached.data.members.map(normalizeEmployee));
      setPage(1);
      setTotalPages(cached.data.pagination.totalPages);
      setLoading(false);
      setError(false);
      setMoreError(false);
      return () => {
        cancelled = true;
        if (requestSeq === seq.current) seq.current += 1;
      };
    }
    setLoading(true);
    setError(false);
    setMoreError(false);
    if (endpoint !== "/api/org/tracker/employees") setRows([]);
    const requestUrl = trackerEmployeeRosterUrl(endpoint, tracker, {
      page: 1,
      perPage: 50,
      search: debouncedQuery,
    });
    void api<RosterResponse>(requestUrl)
      .then((body) => {
        if (cancelled || requestSeq !== seq.current) return;
        if (endpoint === "/api/org/tracker/employees") firstPageCache.current.set(cacheKey, body);
        if (firstPageCache.current.size > 20) {
          const firstKey = firstPageCache.current.keys().next().value;
          if (firstKey) firstPageCache.current.delete(firstKey);
        }
        setRows(body.data.members.map(normalizeEmployee));
        setPage(requestedPage);
        setTotalPages(body.data.pagination.totalPages);
      })
      .catch(() => {
        if (!cancelled && requestSeq === seq.current) setError(true);
      })
      .finally(() => {
        if (!cancelled && requestSeq === seq.current) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (requestSeq === seq.current) seq.current += 1;
    };
  }, [open, locked, debouncedQuery, tracker, contextKey, endpoint]);

  useEffect(() => {
    const requestSeq = ++selectionSeq.current;
    let cancelled = false;
    if (!resolveSelection || !lookupEnabled || !value) {
      setResolvedSelection(null);
      setResolvedSelectionId("");
      setSelectionLoading(false);
      setSelectionError(false);
      validationCallback.current?.({
        membershipId: value,
        employee: null,
        loading: false,
        error: false,
      });
      return;
    }
    setResolvedSelection(null);
    setResolvedSelectionId(value);
    setSelectionLoading(true);
    setSelectionError(false);
    validationCallback.current?.({
      membershipId: value,
      employee: null,
      loading: true,
      error: false,
    });
    const requestUrl = trackerEmployeeRosterUrl(endpoint, tracker, { membershipId: value });
    void api<RosterResponse>(requestUrl)
      .then((body) => {
        if (cancelled || requestSeq !== selectionSeq.current) return;
        const employee = body.data.members[0] ? normalizeEmployee(body.data.members[0]) : null;
        setResolvedSelection(employee);
        setSelectionError(!employee);
        validationCallback.current?.({
          membershipId: value,
          employee,
          loading: false,
          error: !employee,
        });
      })
      .catch(() => {
        if (cancelled || requestSeq !== selectionSeq.current) return;
        setResolvedSelection(null);
        setSelectionError(true);
        validationCallback.current?.({
          membershipId: value,
          employee: null,
          loading: false,
          error: true,
        });
      })
      .finally(() => {
        if (!cancelled && requestSeq === selectionSeq.current) setSelectionLoading(false);
      });
    return () => {
      cancelled = true;
      if (requestSeq === selectionSeq.current) selectionSeq.current += 1;
    };
  }, [resolveSelection, lookupEnabled, value, endpoint, contextKey, selectionRetry]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (trackerEmployeeClickIsOutside(rootRef.current, event.target)) {
        setOpen(false);
        setActiveIndex(null);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open]);

  useEffect(() => {
    if (!open) setActiveIndex(null);
  }, [contextKey, tracker, open]);

  useEffect(() => {
    setOpen(false);
    setActiveIndex(null);
    seq.current += 1;
    firstPageCache.current.clear();
    setRows([]);
    setPage(1);
    setTotalPages(1);
    setQuery("");
    setDebouncedQuery("");
    setError(false);
    setMoreError(false);
  }, [contextKey, tracker, endpoint]);

  const loadMore = async () => {
    if (loading || page >= totalPages) return;
    const nextPage = page + 1;
    const requestSeq = seq.current;
    setLoading(true);
    setMoreError(false);
    const requestUrl = trackerEmployeeRosterUrl(endpoint, tracker, {
      page: nextPage,
      perPage: 50,
      search: debouncedQuery,
    });
    try {
      const body = await api<RosterResponse>(requestUrl);
      if (requestSeq !== seq.current) return;
      setRows((current) => mergePages(current, body.data.members.map(normalizeEmployee)));
      setPage(nextPage);
      setTotalPages(body.data.pagination.totalPages);
    } catch {
      if (requestSeq === seq.current) {
        if (endpoint === "/api/org/tracker/employees") setError(true);
        else setMoreError(true);
      }
    } finally {
      if (requestSeq === seq.current) setLoading(false);
    }
  };

  const effectiveSelected = resolveSelection
    ? resolvedSelectionId === value
      ? resolvedSelection
      : null
    : selected;
  const includeAll = showAllEmployees && !resolveSelection;
  const options = includeAll
    ? visibleTrackerEmployeeOptions(rows, effectiveSelected, Boolean(debouncedQuery))
    : mergePages(
        [],
        [
          ...(effectiveSelected &&
          !rows.some((row) => row.membershipId === effectiveSelected.membershipId) &&
          !debouncedQuery
            ? [effectiveSelected]
            : []),
          ...rows,
        ],
      );
  const optionOffset = includeAll ? 1 : 0;
  const optionCount = options.length + optionOffset;
  const optionIdsKey = options.map((row) => row.membershipId).join("\u001f");
  const activeOptionIndex =
    activeIndex === null ? null : Math.min(activeIndex, Math.max(0, optionCount - 1));
  const activeOptionId =
    activeOptionIndex === null ? undefined : `${listboxId}-option-${activeOptionIndex}`;
  useEffect(() => {
    setActiveIndex(null);
  }, [debouncedQuery, optionIdsKey]);
  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setActiveIndex(null);
    seq.current += 1;
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const chooseOption = (index: number) => {
    if (includeAll && index === 0) {
      onChange("", null);
    } else {
      const employee = includeAll
        ? trackerEmployeeAtOptionIndex(options, index)
        : options[index - optionOffset];
      if (!employee) return;
      onChange(employee.membershipId, employee);
    }
    closeMenu(true);
  };
  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        moveActiveTrackerOption(
          activeOptionIndex,
          optionCount,
          event.key === "ArrowDown" ? "next" : "previous",
        ),
      );
    } else if (event.key === "Enter" && activeOptionIndex !== null) {
      event.preventDefault();
      chooseOption(activeOptionIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu();
    }
  };

  return (
    <div
      className={
        compact ? "tracker-employee-select custom-select is-compact" : "tracker-employee-select"
      }
      ref={rootRef}
      aria-busy={selectionLoading}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) closeMenu();
      }}
    >
      {locked ? (
        <input
          type="text"
          className="input"
          value={initialLabel || (effectiveSelected ? labelFor(effectiveSelected) : value)}
          readOnly
          disabled
          required
          aria-label="Employee"
        />
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className={compact ? "custom-select-trigger" : "tracker-employee-trigger"}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => {
            if (open) {
              closeMenu();
              return;
            }
            const selectedIndex = options.findIndex((row) => row.membershipId === value);
            setActiveIndex(
              value && selectedIndex >= 0 ? selectedIndex + optionOffset : includeAll ? 0 : null,
            );
            setOpen(true);
          }}
        >
          <span>
            {value
              ? effectiveSelected
                ? labelFor(effectiveSelected)
                : selectionError
                  ? initialLabel || "Employee unavailable"
                  : initialLabel || "Checking employee access…"
              : includeAll
                ? "All Employees"
                : placeholder}
          </span>
          {compact ? (
            <span className="custom-select-chevron" aria-hidden>
              <ChevronDown size={16} />
            </span>
          ) : (
            <ChevronDown size={18} aria-hidden />
          )}
        </button>
      )}
      {open && !locked ? (
        <div
          className="tracker-employee-menu"
          onKeyDown={(event) => {
            if (event.key === "Escape") closeMenu(true);
          }}
        >
          <input
            ref={searchRef}
            autoFocus
            aria-label="Search employees"
            placeholder={compact ? "Search employees" : undefined}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(event) => {
              seq.current += 1;
              setQuery(event.target.value);
            }}
            onKeyDown={onSearchKeyDown}
          />
          <div id={listboxId} role="listbox" aria-label="Employees" aria-busy={loading}>
            {includeAll ? (
              <button
                id={`${listboxId}-option-0`}
                type="button"
                role="option"
                aria-selected={!value}
                data-active={activeIndex === 0 || undefined}
                onMouseEnter={() => setActiveIndex(0)}
                onClick={() => chooseOption(0)}
              >
                All Employees
              </button>
            ) : null}
            {options.map((row, index) => (
              <button
                key={row.membershipId}
                id={`${listboxId}-option-${index + optionOffset}`}
                type="button"
                role="option"
                aria-selected={value === row.membershipId}
                data-active={activeOptionIndex === index + optionOffset || undefined}
                onMouseEnter={() => setActiveIndex(index + optionOffset)}
                onClick={() => chooseOption(index + optionOffset)}
              >
                {labelFor(row)}
              </button>
            ))}
          </div>
          {loading ? (
            <span className="muted" role="status">
              Loading employees…
            </span>
          ) : null}
          {error ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                requestAnimationFrame(() => setOpen(true));
              }}
            >
              Could not load employees. Retry
            </button>
          ) : null}
          {moreError ? (
            <button type="button" disabled={loading} onClick={() => void loadMore()}>
              Could not load more employees. Retry
            </button>
          ) : null}
          {resolveSelection && value && selectionError ? (
            <button type="button" onClick={() => setSelectionRetry((current) => current + 1)}>
              Could not verify this employee. Retry
            </button>
          ) : null}
          {!loading && !error && !rows.length ? (
            <span className="muted">No employees found.</span>
          ) : null}
          {page < totalPages && !moreError ? (
            <button type="button" disabled={loading} onClick={() => void loadMore()}>
              Load more
            </button>
          ) : null}
        </div>
      ) : null}
      {locked && resolveSelection && value && selectionError ? (
        <button
          type="button"
          className="field-help"
          onClick={() => setSelectionRetry((current) => current + 1)}
        >
          Retry employee lookup
        </button>
      ) : null}
    </div>
  );
}
