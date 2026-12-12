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
