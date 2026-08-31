type Props = {
  variant: "access" | "job-roles";
};

export default function RoleTypesExplainer({ variant }: Props) {
  return (
    <section className="role-types-explainer" aria-label="How roles work in HRMS">
      <h3>How access works</h3>
      <div className="role-types-grid">
        <article className="role-types-card">
          <p className="role-types-label">Job position</p>
          <strong>Controls what they can open in HRMS</strong>
          <p className="role-types-examples">Examples: Software Engineer, HR Partner, Accountant</p>
          <ul>
            <li>
              You create these under <strong>Structure → Job positions</strong>
            </li>
            <li>
              Set View / Edit permissions under <strong>Administration → Access</strong>
            </li>
            <li>Assigned when you invite someone or edit their profile</li>
            <li>Same position can have many people</li>
          </ul>
        </article>
        <article className="role-types-card is-access">
          <p className="role-types-label">Job role (title)</p>
          <strong>What they do at work</strong>
          <p className="role-types-examples">Examples: Senior Engineer, Lead Analyst</p>
          <ul>
            <li>
              Optional titles under <strong>Structure → Job roles</strong>
            </li>
            <li>Does not control menus or permissions</li>
            <li>
              <strong>Admin</strong> is separate — org owner with full access
            </li>
          </ul>
        </article>
      </div>
      {variant === "access" ? (
        <p className="role-types-foot">
          <strong>No separate Employee login role.</strong> Team members get access from their job
          position. Configure each position below, then assign it on invite.
        </p>
      ) : (
        <p className="role-types-foot">
          <strong>Where do permissions live?</strong> On the job position, not the job role title.
          Open <strong>Administration → Access</strong> and expand the position to configure what
          people in that slot can open.
        </p>
      )}
    </section>
  );
}
