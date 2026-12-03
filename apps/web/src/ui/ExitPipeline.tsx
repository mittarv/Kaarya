import { CheckCircle2, Clock } from "lucide-react";
import { EXIT_STAGES, exitStageState, normalizeExitStage } from "../lib/exit-pipeline";
import type { ExitCase, ExitCaseStatus } from "../lib/types";

export default function ExitPipeline({
  exitCase,
  compact = false,
  selectedStage,
  onSelectStage,
}: {
  exitCase: ExitCase;
  compact?: boolean;
  selectedStage?: ExitCaseStatus;
  onSelectStage?: (stage: ExitCaseStatus) => void;
}) {
  const activeStage = normalizeExitStage(exitCase.status);
  const activeIndex = EXIT_STAGES.findIndex(({ key }) => key === activeStage);
  const Tile = onSelectStage ? "button" : "div";
  return (
    <div
      className="exit-pipeline-stepper"
      style={{
        display: "flex",
        gap: compact ? "0.5rem" : "1rem",
        flexWrap: "wrap",
      }}
    >
      {EXIT_STAGES.map(({ key, label }, index) => {
        const state = exitStageState(exitCase, key);
        const current = state === "In Progress";
        const completed = state === "Completed";
        const iconSize = compact ? 14 : 18;
        const selected = key === selectedStage;
        const reached = current || completed || (state === "Skipped" && index < activeIndex);
        return (
          <Tile
            key={key}
            {...(onSelectStage
              ? {
                  type: "button",
                  className: "exit-pipeline-stage",
                  disabled: !reached,
                  "aria-pressed": selected,
                  onClick: () => onSelectStage(key),
                }
              : {})}
            style={{
              flex: compact ? "1 1 120px" : "1 1 140px",
              padding: compact ? "0.5rem 0.75rem" : "0.75rem",
              borderRadius: "8px",
              border: (selectedStage ? selected : current)
                ? "2px solid var(--primary)"
                : "1px solid var(--line)",
              backgroundColor: current
                ? "color-mix(in srgb, var(--primary) 8%, var(--surface))"
                : completed
                  ? "var(--success-surface)"
                  : "transparent",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                fontSize: compact ? "0.8rem" : "0.875rem",
                fontWeight: current ? 600 : 500,
              }}
            >
              {completed ? (
                <CheckCircle2 size={iconSize} color="var(--success)" aria-hidden />
              ) : current ? (
                <Clock size={iconSize} color="var(--primary)" aria-hidden />
              ) : null}
              <span>{compact && key === "draft" ? "Draft" : label}</span>
            </span>
            <span style={{ display: "block", fontSize: "0.75rem", color: "var(--muted)" }}>
              {state}
            </span>
          </Tile>
        );
      })}
    </div>
  );
}
