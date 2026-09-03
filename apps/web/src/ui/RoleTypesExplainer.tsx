type Props = {
  variant?: "access" | "job-roles";
};

export default function RoleTypesExplainer({ variant = "job-roles" }: Props) {
  return (
    <section className="role-types-explainer" aria-label="How roles work in HRMS">
      <h3>How access works</h3>
      <div className="role-types-grid">
        <article className="role-types-card is-access">
          <p className="role-types-label">Job title</p>
          <strong>Controls what they can open in HRMS</strong>
          <p className="role-types-examples">
            Examples: Software Engineer, HR Partner, Lead Analyst
          </p>
          <ul>
            <li>
              Created under a department in <strong>Structure → Job titles</strong>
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
          <strong>No separate Employee login role.</strong> Team members get access from their job
          title. Configure each title below, then assign it on invite.
        </p>
      ) : (
        <p className="role-types-foot">
          <strong>Where do permissions live?</strong> On the job title. After creating a title under
          a department, open <strong>Administration → Access</strong> to configure what people with
          that title can open.
        </p>
      )}
    </section>
  );
}
