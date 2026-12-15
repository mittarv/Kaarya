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
  visibleTrackerEmployeeOptions,
} from "../lib/tracker-selection";

export type TrackerEmployeeOption = {
  membershipId: string;
  firstName: string | null;
  lastName: string | null;
  employeeNumber: string | null;
  canViewAttendance: boolean;
  canViewLeave: boolean;
};

type RosterResponse = {
  success: true;
  data: {
    members: TrackerEmployeeOption[];
    pagination: { page: number; perPage: number; total: number; totalPages: number };
  };
};

const labelFor = (person: TrackerEmployeeOption) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
  const label = name || person.employeeNumber || "Employee";
  return name && person.employeeNumber ? `${label} (${person.employeeNumber})` : label;
};

export default function TrackerEmployeeSelect({
  value,
  selected,
  tracker,
  contextKey,
  onChange,
}: {
  value: string;
  selected: TrackerEmployeeOption | null;
  tracker: "attendance" | "leave";
  contextKey: string;
  onChange: (membershipId: string, employee: TrackerEmployeeOption | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [rows, setRows] = useState<TrackerEmployeeOption[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const seq = useRef(0);
  const firstPageCache = useRef(new Map<string, RosterResponse>());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const requestSeq = ++seq.current;
    let cancelled = false;
    const requestedPage = 1;
    const cacheKey = `${contextKey}|${tracker}|${debouncedQuery}`;
    const cached = firstPageCache.current.get(cacheKey);
    if (cached) {
      setRows(cached.data.members);
      setPage(1);
      setTotalPages(cached.data.pagination.totalPages);
      setLoading(false);
      setError(false);
      return () => {
        cancelled = true;
      };
    }
    setLoading(true);
    setError(false);
    const params = new URLSearchParams({ tracker, page: "1", perPage: "50" });
    if (debouncedQuery) params.set("search", debouncedQuery);
    void api<RosterResponse>(`/api/org/tracker/employees?${params}`)
      .then((body) => {
        if (cancelled || requestSeq !== seq.current) return;
        firstPageCache.current.set(cacheKey, body);
        if (firstPageCache.current.size > 20) {
          const firstKey = firstPageCache.current.keys().next().value;
          if (firstKey) firstPageCache.current.delete(firstKey);
        }
        setRows(body.data.members);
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
    };
  }, [open, debouncedQuery, tracker, contextKey]);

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
    firstPageCache.current.clear();
    setRows([]);
    setPage(1);
    setTotalPages(1);
    setQuery("");
    setDebouncedQuery("");
  }, [contextKey, tracker]);

  const loadMore = async () => {
    if (loading || page >= totalPages) return;
    const nextPage = page + 1;
    const requestSeq = seq.current;
    setLoading(true);
    setError(false);
    const params = new URLSearchParams({ tracker, page: String(nextPage), perPage: "50" });
    if (debouncedQuery) params.set("search", debouncedQuery);
    try {
      const body = await api<RosterResponse>(`/api/org/tracker/employees?${params}`);
      if (requestSeq !== seq.current) return;
      setRows((current) => mergeTrackerEmployeePages(current, body.data.members));
      setPage(nextPage);
      setTotalPages(body.data.pagination.totalPages);
    } catch {
      if (requestSeq === seq.current) setError(true);
    } finally {
      if (requestSeq === seq.current) setLoading(false);
    }
  };

  const options = visibleTrackerEmployeeOptions(rows, selected, Boolean(debouncedQuery));
  const optionCount = options.length + 1;
  const optionIdsKey = options.map((row) => row.membershipId).join("\u001f");
  const activeOptionIndex = activeIndex === null ? null : Math.min(activeIndex, options.length);
  const activeOptionId =
    activeOptionIndex === null ? undefined : `${listboxId}-option-${activeOptionIndex}`;
  useEffect(() => {
    setActiveIndex(null);
  }, [debouncedQuery, optionIdsKey]);
  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setActiveIndex(null);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const chooseOption = (index: number) => {
    if (index === 0) {
      onChange("", null);
    } else {
      const employee = trackerEmployeeAtOptionIndex(options, index);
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
      className="tracker-employee-select"
      ref={rootRef}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) closeMenu();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="tracker-employee-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu();
            return;
          }
          const selectedIndex = options.findIndex((row) => row.membershipId === value);
          setActiveIndex(value && selectedIndex >= 0 ? selectedIndex + 1 : 0);
          setOpen(true);
        }}
      >
        <span>
          {value ? (selected ? labelFor(selected) : "Checking employee access…") : "All Employees"}
        </span>
        <ChevronDown size={18} aria-hidden />
      </button>
      {open ? (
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
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKeyDown}
          />
          <div id={listboxId} role="listbox" aria-label="Employees" aria-busy={loading}>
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
            {options.map((row, index) => (
              <button
                key={row.membershipId}
                id={`${listboxId}-option-${index + 1}`}
                type="button"
                role="option"
                aria-selected={value === row.membershipId}
                data-active={activeOptionIndex === index + 1 || undefined}
                onMouseEnter={() => setActiveIndex(index + 1)}
                onClick={() => chooseOption(index + 1)}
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
          {!loading && !error && !rows.length ? (
            <span className="muted">No employees found.</span>
          ) : null}
          {page < totalPages ? (
            <button type="button" disabled={loading} onClick={() => void loadMore()}>
              Load more
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
