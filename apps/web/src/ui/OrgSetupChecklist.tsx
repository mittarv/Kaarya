import { Link } from "react-router-dom";
import { X } from "lucide-react";
import type { OrgSetupProgress, OrgSetupProgressStep } from "../lib/types";
import { rewriteNavRoute } from "../lib/org-routes";
import Callout from "./Callout";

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
          const isEntity = step.id === "entity_registered_office";
          const entityMissing = isEntity && !step.complete && step.missingFields?.length;

          return (
            <li
              key={step.id}
              className={`setup-checklist-step${entityMissing ? " is-entity-gap" : ""}`}
            >
              <div className="setup-checklist-step-mark" aria-hidden>
                !
              </div>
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
                {entityMissing ? (
                  <Callout
                    items={step.missingFields}
                    action={{
                      label: "Enter them on Company",
                      to: route(`${step.href}?setup=entity`),
                    }}
                  >
                    A few required entity fields are still empty.
                  </Callout>
                ) : (
                  <p>{step.description}</p>
                )}
                {!entityMissing && step.href ? (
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
