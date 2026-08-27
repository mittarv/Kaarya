import { Link } from "react-router-dom";
import type { MeAccess, Workspace } from "../lib/types";

const SHORT_NAMES: Record<string, string> = {
  access_permissions: "Access",
  people_directory: "People",
  org_structure: "Structure",
  leave_management: "Leave",
  knowledge_base: "Policies",
  team_attendance: "Attendance",
  payroll_admin: "Payroll",
  company_profile: "Company",
  audit_trail: "Audit",
  org_settings: "Settings",
  my_profile: "Profile",
};

export default function OrgMySpacePage({ workspace }: { workspace: Workspace }) {
  const access: MeAccess | undefined = workspace.access;
  const shortcuts =
    access?.navigation.flatMap((item) =>
      item.id === "my_space"
        ? (item.children ?? [])
        : item.children?.length
          ? item.children
          : [{ id: item.id, name: item.name, to: item.to }],
    ) ?? [];
  const roleName = access?.roleDetail.name || workspace.role;
  const staff = (workspace.permissions || []).some(
    (permission) => permission !== "space.view" && !permission.startsWith("space."),
  );

  return (
    <div className="myspace">
      <header className="myspace-head">
        <div>
          <p className="eyebrow">My Space</p>
          <h1>Welcome back</h1>
        </div>
        <p className="myspace-role">
          Role <strong>{roleName}</strong>
        </p>
      </header>

      {staff && workspace.stats ? (
        <section className="myspace-stats" aria-label="Organization snapshot">
          <div>
            <span>People</span>
            <strong>{workspace.stats.people}</strong>
          </div>
          <div>
            <span>Departments</span>
            <strong>{workspace.stats.departments}</strong>
          </div>
          <div>
            <span>Salary levels</span>
            <strong>{workspace.stats.salaryGrades}</strong>
          </div>
        </section>
      ) : null}

      <section className="myspace-access">
        <div className="myspace-access-head">
          <h2>Quick access</h2>
          <p>Open features available to your role.</p>
        </div>
        {shortcuts.length ? (
          <ul className="myspace-grid">
            {shortcuts.map((item) => (
              <li key={item.id}>
                <Link className="myspace-link" to={item.to}>
                  {SHORT_NAMES[item.id] || item.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">Ask an administrator if you need access to more features.</p>
        )}
      </section>
    </div>
  );
}
