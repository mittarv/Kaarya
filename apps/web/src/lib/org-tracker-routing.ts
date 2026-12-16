export type OrgTrackerView = "attendance" | "leave";

export const withOrgTrackerView = (current: URLSearchParams, view: OrgTrackerView) => {
  const params = new URLSearchParams(current);
  params.set("tab", "unified-tracker");
  params.set("tracker", view);
  return params;
};

export const resolveOrgTrackerRoute = (
  requestedTab: string | null,
  requestedTracker: string | null,
  access: { attendance: boolean; leave: boolean },
) => {
  const legacyView: OrgTrackerView | null =
    requestedTab === "attendance-tracker"
      ? "attendance"
      : requestedTab === "leave-tracker"
        ? "leave"
        : null;
  const tab = legacyView ? "unified-tracker" : requestedTab;
  const preferred: OrgTrackerView | null =
    legacyView ??
    (requestedTracker === "attendance" || requestedTracker === "leave" ? requestedTracker : null);
  const fallback: OrgTrackerView | null = access.attendance
    ? "attendance"
    : access.leave
      ? "leave"
      : null;
  const tracker = preferred && access[preferred] ? preferred : fallback;
  return { tab, tracker, legacyView };
};
