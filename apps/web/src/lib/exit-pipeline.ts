import type { ExitCase, ExitCaseStatus, ExitType } from "./types";

export const EXIT_TYPE_LABELS: Record<ExitType, string> = {
  voluntary: "Voluntary Exit",
  offboarding: "Offboarding",
};

export const REQUEST_VOLUNTARY_EXIT_LABEL = "Request Voluntary Exit";

export const EXIT_STAGES = [
  { key: "draft", label: "Draft / Submitted" },
  { key: "acknowledged", label: "Acknowledged" },
  { key: "notice", label: "Notice Period" },
  { key: "clearance", label: "Clearance" },
  { key: "settlement", label: "Settlement" },
  { key: "closed", label: "Closed" },
] as const;

export function normalizeExitStage<T extends string>(status: T): T | "notice" {
  return status.toLowerCase() === "notice_period" ? "notice" : status;
}

export function normalizeExitCase(exitCase: ExitCase): ExitCase {
  const status = normalizeExitStage(exitCase.status);
  return status === exitCase.status ? exitCase : { ...exitCase, status };
}

export function exitStageState(
  exitCase: Pick<ExitCase, "bypassedStages" | "noticeApplicable"> & { status: string },
  stage: ExitCaseStatus,
) {
  const status = normalizeExitStage(exitCase.status);
  if (exitCase.bypassedStages?.includes(stage)) return "Skipped";
  if (stage === status) return status === "closed" ? "Completed" : "In Progress";
  if (stage === "notice" && !exitCase.noticeApplicable) return "Not Applicable";
  if (status === "closed") return "Completed";
  const stageIndex = EXIT_STAGES.findIndex(({ key }) => key === stage);
  const currentIndex = EXIT_STAGES.findIndex(({ key }) => key === status);
  return stageIndex < currentIndex ? "Completed" : "Upcoming";
}

export type ExitProgress = "open" | "closed" | "all";

export function matchesExitFilters(
  exitCase: { status: string; exitType: string; department: string },
  filters: { progress: ExitProgress; stage: string; exitType: string; department: string },
) {
  const closed = exitCase.status === "closed";
  return (
    (filters.progress === "all" || closed === (filters.progress === "closed")) &&
    (filters.stage === "all" || exitCase.status === filters.stage) &&
    (filters.exitType === "all" || exitCase.exitType === filters.exitType) &&
    (filters.department === "all" || exitCase.department === filters.department)
  );
}
