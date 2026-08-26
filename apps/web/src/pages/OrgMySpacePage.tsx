import { Link } from "react-router-dom";
import type { MeAccess, Workspace } from "../lib/types";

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
    <>
      <header className="app-hero">
        <p className="eyebrow">My Space</p>
        <h1>Welcome back</h1>
        <p className="lede">
          This is your employee workspace. Your system access role is {roleName}. Extra modules
          appear in navigation only when this role is allowed to use them.
        </p>
      </header>
      {staff && workspace.stats ? (
        <section className="card">
          <h2>Organization snapshot</h2>
          <dl className="god-stats">
            <div>
              <dt>People</dt>
              <dd>{workspace.stats.people}</dd>
            </div>
            <div>
              <dt>Departments</dt>
              <dd>{workspace.stats.departments}</dd>
            </div>
            <div>
              <dt>Salary levels</dt>
              <dd>{workspace.stats.salaryGrades}</dd>
            </div>
          </dl>
        </section>
      ) : null}
      <section className="card">
        <h2>Your access</h2>
        {shortcuts.length ? (
          <ul className="org-tool-grid access-shortcut-grid">
            {shortcuts.map((item) => (
              <li key={item.id}>
                <Link className="org-tool-card" to={item.to}>
                  <h3>{item.name}</h3>
                  <p>Open this feature</p>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            You have My Space. Ask an administrator if you need access to more HRMS features.
          </p>
        )}
      </section>
    </>
  );
}
