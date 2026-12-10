import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { logout, readUser, refreshSession } from "../../lib/auth";
import { applyPublicBranding } from "../../lib/branding";
import type { User } from "../../lib/types";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconSignOut,
} from "./icons";
import { adminNavById, adminNavGroups, type AdminSectionId } from "./nav";

type Props = {
  children: ReactNode;
};

const SIDEBAR_COLLAPSED_KEY = "hrms_superadmin_sidebar_collapsed";

const initialsOf = (value: string) =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "SG";

export default function InstanceAdminShell({ children }: Props) {
  const [user, setUser] = useState<User | null>(readUser());
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1",
  );
  const location = useLocation();

  const organizationName = user?.organizationName?.trim() || "Mighty Morphin";
  const userLabel = user
    ? `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email.split("@")[0]
    : "sindhu gone";
  const userInitials = initialsOf(userLabel);

  const allowed = (id: AdminSectionId) =>
    Boolean(user?.isInstanceOwner || user?.instancePanels?.includes(id));

  // Accordion state: In Figma, Organization is expanded by default
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    Organization: true,
    "Workforce Setup": false,
    "Security & Access": false,
  });

  const toggleGroup = (label: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [label]: !prev[label],
    }));
  };

  useEffect(() => {
    document.documentElement.classList.add("is-instance-admin");
    document.body.classList.add("is-instance-admin");
    void applyPublicBranding(user?.colorScheme);
    void refreshSession().then((next) => {
      if (next) setUser(next);
    });
    return () => {
      document.documentElement.classList.remove("is-instance-admin");
      document.body.classList.remove("is-instance-admin");
    };
  }, []);

  useEffect(() => {
    if (user?.colorScheme) {
      void applyPublicBranding(user.colorScheme);
    }
  }, [user?.colorScheme]);

  useEffect(() => {
    adminNavGroups.forEach((group) => {
      const hasActive = group.ids.some((id) => {
        const item = adminNavById[id];
        if (!item) return false;
        if (item.path === "overview") {
          return location.pathname.endsWith("/overview") || location.pathname === "/superadmin/";
        }
        return location.pathname.includes(item.path);
      });
      if (hasActive) {
        setExpandedGroups((prev) => ({ ...prev, [group.label]: true }));
      }
    });
  }, [location.pathname]);

  const toggleSidebar = () => {
    setSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      return next;
    });
  };

  return (
    <div className={`instance-admin figma-shell${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
      {/* Figma Periwinkle Sidebar */}
      <aside className="instance-admin-sidebar figma-sidebar" aria-label="Main">
        <button
          type="button"
          className="figma-sidebar-collapse-btn"
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}
          onClick={toggleSidebar}
        >
          {sidebarCollapsed ? (
            <IconChevronRight width={16} height={16} aria-hidden />
          ) : (
            <IconChevronLeft width={16} height={16} aria-hidden />
          )}
        </button>
        {/* Top Brand Block */}
        <div className="figma-brand-block">
          <div className="figma-brand-mark" aria-hidden="true">
            <span>{initialsOf(organizationName)}</span>
          </div>
          <div className="figma-brand-meta">
            <strong title={organizationName}>{organizationName}</strong>
            <span>Kaarya</span>
          </div>
        </div>

        {/* Navigation Accordion */}
        <nav className="instance-admin-nav figma-nav" aria-label="Settings">
          {adminNavGroups.map((group) => {
            const items = group.ids
              .map((id) => adminNavById[id])
              .filter((item) => item && allowed(item.id));
            if (!items.length) return null;

            const isExpanded = Boolean(expandedGroups[group.label]);
            const GroupIcon = group.Icon;

            return (
              <div key={group.label} className="figma-nav-group">
                <button
                  type="button"
                  className="figma-group-trigger"
                  onClick={() => toggleGroup(group.label)}
                  aria-expanded={isExpanded}
                  title={group.label}
                >
                  <span className="figma-group-trigger-left">
                    <GroupIcon className="figma-group-icon" width={16} height={16} aria-hidden />
                    <span className="figma-group-title">{group.label}</span>
                  </span>
                  {isExpanded ? (
                    <IconChevronUp className="figma-chevron" width={14} height={14} aria-hidden />
                  ) : (
                    <IconChevronDown className="figma-chevron" width={14} height={14} aria-hidden />
                  )}
                </button>

                {/* Submenu enclosed inside white rounded container per Figma reference */}
                {isExpanded ? (
                  <div className="figma-group-card-container">
                    {items.map(({ id, path, label, Icon }) => (
                      <NavLink
                        key={id}
                        to={path}
                        end={id === "overview"}
                        className={({ isActive }) =>
                          `figma-card-submenu-item${isActive ? " is-active" : ""}`
                        }
                        title={label}
                      >
                        <Icon
                          className="figma-card-submenu-icon"
                          width={16}
                          height={16}
                          aria-hidden
                        />
                        <span>{label}</span>
                      </NavLink>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer: Sign Out Button */}
        <div className="figma-sidebar-foot">
          <button
            type="button"
            className="figma-signout-btn"
            title="Sign out"
            onClick={() => setConfirmSignOut(true)}
          >
            <IconSignOut width={16} height={16} aria-hidden />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="instance-admin-main figma-main">
        {/* Top Navbar matching Figma exact reference (media_1794210933855_88e7e986.png) */}
        <header className="figma-exact-navbar">
          <div className="figma-navbar-right">
            {/* User Profile Pill */}
            <div className="figma-user-profile-wrap">
              <button
                type="button"
                className="figma-user-profile-btn"
                onClick={() => setUserMenuOpen((prev) => !prev)}
                aria-expanded={userMenuOpen}
              >
                <span className="figma-user-avatar">{userInitials}</span>
                <div className="figma-user-details">
                  <span className="figma-user-name">{userLabel}</span>
                  <span className="figma-user-role">Super admin</span>
                </div>
                <IconChevronDown width={14} height={14} className="figma-user-chevron" />
              </button>

              {userMenuOpen ? (
                <div className="figma-user-dropdown">
                  <div className="figma-user-dropdown-meta">
                    <strong>{userLabel}</strong>
                    <small>{user?.email || ""}</small>
                  </div>
                  <hr />
                  <button
                    type="button"
                    className="figma-dropdown-signout"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setConfirmSignOut(true);
                    }}
                  >
                    <IconSignOut width={14} height={14} />
                    Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        {/* Content Canvas */}
        <div className="figma-content-wrap">{children}</div>
      </div>

      {/* Sign Out Modal */}
      {confirmSignOut ? (
        <ConfirmModal
          title="Sign out?"
          description="Do you really want to sign out?"
          confirmLabel="Yes, sign out"
          cancelLabel="No"
          onClose={() => setConfirmSignOut(false)}
          onConfirm={() => {
            logout();
            window.location.assign(`${window.location.origin}/superadmin/login`);
          }}
        />
      ) : null}
    </div>
  );
}
