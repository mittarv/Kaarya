export type TrackerRosterState<T> =
  { status: "loading" | "error" | "incomplete" } | { status: "ready"; employees: T[] };

/** Only an authoritative complete roster may clear a member when changing tracker views. */
export const shouldClearTrackerEmployee = <T>(args: {
  roster: TrackerRosterState<T>;
  selectedId: string;
  destinationAllows: (employee: T) => boolean;
  getId: (employee: T) => string;
}) =>
  args.roster.status === "ready" &&
  Boolean(args.selectedId) &&
  !args.roster.employees.some(
    (employee) => args.getId(employee) === args.selectedId && args.destinationAllows(employee),
  );

export type TrackerCapability = "attendance" | "leave";

export const trackerEmployeeRosterUrl = (
  endpoint: string,
  tracker: TrackerCapability,
  query: { page?: number; perPage?: number; search?: string; membershipId?: string },
) => {
  const params = query.membershipId
    ? new URLSearchParams({ membershipId: query.membershipId })
    : new URLSearchParams({
        page: String(query.page ?? 1),
        perPage: String(query.perPage ?? 50),
      });
  if (endpoint === "/api/org/tracker/employees") params.set("tracker", tracker);
  if (query.search && !query.membershipId) params.set("search", query.search);
  return `${endpoint}?${params}`;
};

export const trackerEmployeeIsEligible = (
  employee: { canViewAttendance: boolean; canViewLeave: boolean },
  tracker: TrackerCapability,
) => (tracker === "attendance" ? employee.canViewAttendance : employee.canViewLeave);

export const isAuthoritativeTrackerEmployeeUnavailable = (error: {
  status?: number;
  code?: string;
}) => error.status === 404 && error.code === "not_found";

export const isTrackerEmployeeValidatedForContext = (
  validatedFor: string | null | undefined,
  currentContext: string,
) => Boolean(validatedFor && validatedFor === currentContext);

export const trackerEmployeeClickIsOutside = (
  root: { contains: (target: Node) => boolean } | null,
  target: EventTarget | null,
) => !root || !target || !root.contains(target as Node);

export const moveActiveTrackerOption = (
  current: number | null,
  optionCount: number,
  direction: "previous" | "next",
) => {
  if (optionCount <= 0) return null;
  if (current === null) return direction === "next" ? 0 : optionCount - 1;
  return direction === "next"
    ? (current + 1) % optionCount
    : (current - 1 + optionCount) % optionCount;
};

export const visibleTrackerEmployeeOptions = <T extends { membershipId: string }>(
  rows: readonly T[],
  selected: T | null,
  hasSearchResults: boolean,
) => {
  if (
    hasSearchResults ||
    !selected ||
    rows.some((row) => row.membershipId === selected.membershipId)
  ) {
    return [...rows];
  }
  return [selected, ...rows];
};

export const trackerEmployeeAtOptionIndex = <T>(options: readonly T[], index: number) =>
  index <= 0 ? null : (options[index - 1] ?? null);

export const mergeTrackerEmployeePages = <T extends { membershipId: string }>(
  current: T[],
  incoming: T[],
) => {
  const rows = new Map(current.map((row) => [row.membershipId, row]));
  incoming.forEach((row) => rows.set(row.membershipId, row));
  return [...rows.values()];
};
