import { BookOpen, X } from "lucide-react";
import { useState } from "react";

type Props = {
  variant?: "access" | "job-roles";
};

export default function RoleTypesExplainer({ variant = "job-roles" }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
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
        <div
          className="guide-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setOpen(false);
            }
          }}
        >
          <div
            className="guide-modal role-types-modal"
            role="dialog"
            aria-modal="true"
            aria-label="How roles work in HRMS"
          >
            <div className="guide-modal-head">
              <h2>How access works</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="role-types-grid">
              <article className="role-types-card is-access">
                <p className="role-types-label">Job title</p>
                <strong>Controls what they can open in HRMS</strong>
                <p className="role-types-examples">
                  Examples: Software Engineer, HR Partner, Lead Analyst
                </p>
                <ul>
                  <li>
                    Created under a department in{" "}
                    <strong>Organizational structure → Job titles</strong>
                  </li>
                  <li>
                    Set View / Edit permissions under <strong>Administration → UAM</strong>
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
                job title. Configure each title below, then assign it on invite.
              </p>
            ) : (
              <p className="role-types-foot">
                <strong>Where do permissions live?</strong> On the job title. After creating a title
                under a department, open <strong>Administration → UAM</strong> to configure what
                people with that title can open.
              </p>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
