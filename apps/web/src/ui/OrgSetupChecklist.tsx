import { Link } from "react-router-dom";
import type { OrgSetupProgress } from "../lib/types";
import { rewriteNavRoute } from "../lib/org-routes";
import Button from "../ui/Button";

type Props = {
  orgSlug: string;
  progress: OrgSetupProgress;
  compact?: boolean;
  onMarkAccessReviewed?: () => void;
  accessReviewBusy?: boolean;
};

export default function OrgSetupChecklist({
  orgSlug,
  progress,
  compact = false,
  onMarkAccessReviewed,
  accessReviewBusy,
}: Props) {
  if (progress.complete || !progress.steps.length) {
    return null;
  }

  const route = (href: string) => rewriteNavRoute(orgSlug, href);
  const accessStep = progress.steps.find((step) => step.id === "access_reviewed");

  return (
    <section
      className={`setup-checklist${compact ? " is-compact" : ""}`}
      aria-label="Setup checklist"
    >
      <div className="setup-checklist-head">
        <div>
          <p className="eyebrow">Getting started</p>
          <h2>{compact ? "Setup steps" : "Finish setting up your organization"}</h2>
          {!compact ? (
            <p className="hint">
              Complete each step in order. When a step is done, it disappears from the checklist.
            </p>
          ) : null}
        </div>
        <p className="setup-checklist-count">
          {progress.completedCount} / {progress.totalCount} done
        </p>
      </div>
      <ol className="setup-checklist-steps">
        {progress.steps.map((step) => {
          const isEntity = step.id === "entity_registered_office";
          const entityMissing = isEntity && !step.complete && step.missingFields?.length;

          return (
            <li
              key={step.id}
              className={`setup-checklist-step${step.complete ? " is-done" : ""}${progress.nextStep?.id === step.id ? " is-next" : ""}${step.locked ? " is-locked" : ""}${entityMissing ? " is-entity-gap" : ""}`}
            >
              <div className="setup-checklist-step-mark" aria-hidden>
                {step.complete ? "✓" : step.locked ? "—" : step.order}
              </div>
              <div className="setup-checklist-step-copy">
                <strong>{step.title}</strong>
                {entityMissing ? (
                  <p className="setup-entity-missing">
                    Some required fields haven&apos;t been entered:{" "}
                    <span className="setup-missing-analytics">
                      {step.missingFields!.join(" · ")}
                    </span>
                    .
                    <Link className="text-btn" to={route(`${step.href}?setup=entity`)}>
                      Enter them on Company
                    </Link>
                  </p>
                ) : !compact && !step.complete ? (
                  <p>{step.description}</p>
                ) : null}
                {!step.complete && !step.locked && !entityMissing ? (
                  <div className="setup-checklist-step-actions">
                    <Link className="text-btn" to={route(step.href)}>
                      {progress.nextStep?.id === step.id ? "Continue" : "Open"}
                    </Link>
                    {step.id === "access_reviewed" &&
                    !step.complete &&
                    onMarkAccessReviewed &&
                    accessStep ? (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={accessReviewBusy}
                        onClick={onMarkAccessReviewed}
                      >
                        {accessReviewBusy ? "Saving…" : "Looks good"}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {step.locked ? (
                  <p className="setup-checklist-locked-hint">Complete the previous step first.</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
