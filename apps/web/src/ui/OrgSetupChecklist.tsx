import { Link } from "react-router-dom";
import { X } from "lucide-react";
import type { OrgSetupProgress, OrgSetupProgressStep } from "../lib/types";
import { rewriteNavRoute } from "../lib/org-routes";

type Props = {
  orgSlug: string;
  progress: OrgSetupProgress;
  /** Incomplete steps after client-side dismiss filters. */
  visibleSteps: OrgSetupProgressStep[];
  onDismissStep: (stepId: string) => void;
};

export default function OrgSetupChecklist({ orgSlug, visibleSteps, onDismissStep }: Props) {
  if (!visibleSteps.length) {
    return null;
  }

  const route = (href: string) => rewriteNavRoute(orgSlug, href);

  return (
    <section className="setup-checklist setup-reminders" aria-label="Entity setup reminders">
      <ul className="setup-checklist-steps">
        {visibleSteps.map((step) => {
          const missing = step.missingFields?.filter(Boolean) ?? [];

          return (
            <li key={step.id} className="setup-checklist-step">
              <div className="setup-checklist-step-copy">
                <div className="setup-reminder-title-row">
                  <strong>{step.title}</strong>
                  <button
                    type="button"
                    className="overview-icon-btn"
                    aria-label={`Dismiss ${step.title}`}
                    onClick={() => onDismissStep(step.id)}
                  >
                    <X size={14} aria-hidden />
                  </button>
                </div>
                <p>{step.description}</p>
                {missing.length ? (
                  <p className="setup-entity-missing">Still needed: {missing.join(", ")}.</p>
                ) : null}
                {step.href ? (
                  <div className="setup-checklist-step-actions">
                    <Link className="text-btn" to={route(step.href)}>
                      Open
                    </Link>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
