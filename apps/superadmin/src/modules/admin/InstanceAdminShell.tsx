import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { logout, readUser } from "../../lib/auth";
import { resetInstanceTheme } from "../../lib/colors";
import BrandMark from "../../ui/BrandMark";
import { IconChevronsLeft, IconChevronsRight, IconSignOut } from "./icons";
import { adminNav } from "./nav";

type Props = {
  children: ReactNode;
};

export default function InstanceAdminShell({ children }: Props) {
  const navigate = useNavigate();
  const user = readUser();
  const userLabel = user ? `${user.firstName} ${user.lastName}` : "Organization admin";
  const userInitials = userLabel
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("hrms_admin_sidebar_collapsed") === "1",
  );

  useEffect(() => {
    resetInstanceTheme();
    document.body.classList.add("is-instance-admin");
    return () => document.body.classList.remove("is-instance-admin");
  }, []);

  return (
    <div className={`instance-admin${collapsed ? " is-sidebar-collapsed" : ""}`}>
      <aside className="instance-admin-sidebar" aria-label="Organization admin">
        <div className="instance-admin-sidebar-top">
          <div className="instance-admin-brand">
            <BrandMark size="sm" />
            <div className="instance-admin-brand-copy">
              <strong>Organization admin</strong>
              <span>Mitt Arv HRMS</span>
            </div>
          </div>
          <button
            type="button"
            className="instance-admin-collapse"
            aria-pressed={collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => {
              setCollapsed((current) => {
                const next = !current;
                localStorage.setItem("hrms_admin_sidebar_collapsed", next ? "1" : "0");
                return next;
              });
            }}
          >
            {collapsed ? (
              <IconChevronsRight width={14} height={14} strokeWidth={2.4} />
            ) : (
              <IconChevronsLeft width={14} height={14} strokeWidth={2.25} />
            )}
          </button>
        </div>

        <nav className="instance-admin-nav" aria-label="Settings">
          {adminNav
            .filter((item) => user?.isInstanceOwner || user?.instancePanels?.includes(item.id))
            .map(({ id, path, label, description, Icon }) => (
              <NavLink
                key={id}
                to={path}
                end={id === "overview"}
                title={label}
                className={({ isActive }) =>
                  `instance-admin-nav-item${isActive ? " is-active" : ""}`
                }
              >
                <span className="instance-admin-nav-icon">
                  <Icon />
                </span>
                <span className="instance-admin-nav-copy">
                  <strong>{label}</strong>
                  <small>{description}</small>
                </span>
              </NavLink>
            ))}
        </nav>

        <div className="instance-admin-sidebar-foot">
          <div className="instance-admin-user" title={user?.email}>
            <span className="instance-admin-avatar" aria-hidden="true">
              {userInitials}
            </span>
            <div className="instance-admin-user-copy">
              <strong>{userLabel}</strong>
              <span>{user?.email}</span>
            </div>
          </div>
          <button
            type="button"
            className="instance-admin-signout"
            onClick={() => {
              logout();
              navigate("/");
            }}
          >
            <IconSignOut />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="instance-admin-main">{children}</div>
    </div>
  );
}
