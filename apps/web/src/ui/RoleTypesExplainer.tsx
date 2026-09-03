import { BookOpen } from "lucide-react";
import { useState } from "react";

type Props = {
  variant: "access" | "job-roles";
};

export default function RoleTypesExplainer({ variant }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <section
      className={`role-types-explainer${open ? " is-open" : ""}`}
      aria-label="How roles work in HRMS"
    >
      <button
        type="button"
        className="role-types-icon-btn"
        aria-expanded={open}
        aria-label={open ? "Hide how access works" : "Show how access works"}
        title="How access works"
        onClick={() => setOpen((current) => !current)}
      >
        <BookOpen size={18} aria-hidden />
      </button>
      {open ? (
        <>
          <div className="role-types-grid">
            <article className="role-types-card">
              <p className="role-types-label">Job position</p>
              <strong>Structural slot under a department</strong>
              <p className="role-types-examples">
                Examples: Software Engineer, HR Partner, Accountant
              </p>
              <ul>
                <li>
                  You create these under <strong>Structure → Job positions</strong>
                </li>
                <li>Groups job roles — does not control permissions by itself</li>
                <li>Create positions first, then add roles under each position</li>
              </ul>
            </article>
            <article className="role-types-card is-access">
              <p className="role-types-label">Job role</p>
              <strong>Controls what they can open in HRMS</strong>
              <p className="role-types-examples">Examples: Senior Engineer, Lead Analyst</p>
              <ul>
                <li>
                  Created under a job position in <strong>Structure → Job roles</strong>
                </li>
                <li>
                  Set View / Edit permissions under <strong>Administration → Access</strong>
                </li>
                <li>Assigned when you invite someone or edit their profile</li>
                <li>
                  <strong>Admin</strong> is separate — org owner with full access
                </li>
              </ul>
            </article>
          </div>
          {variant === "access" ? (
            <p className="role-types-foot">
              <strong>No separate Employee login role.</strong> Team members get access from their
              job role. Configure each role below, then assign it on invite.
            </p>
          ) : (
            <p className="role-types-foot">
              <strong>Where do permissions live?</strong> On the job role, not the job position
              slot. After creating a role under a position, open{" "}
              <strong>Administration → Access</strong> to configure what people in that role can
              open.
            </p>
          )}
        </>
      ) : null}
    </section>
  );
}
