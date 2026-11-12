import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { logout, readUser, refreshSession } from "../../lib/auth";
import { applyPublicBranding } from "../../lib/branding";
import type { User } from "../../lib/types";
import ConfirmModal from "../../ui/ConfirmModal";
import { IconBell, IconChevronDown, IconChevronUp, IconMenu, IconSignOut, IconX } from "./icons";
import { adminNavById, adminNavGroups, type AdminSectionId } from "./nav";

type Props = {
  children: ReactNode;
};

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
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();

  const organizationName = user?.organizationName?.trim() || "SCAMBUSTERrrrrrr";
  const userLabel = user
    ? `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email.split("@")[0]
    : "sindhu gone";
  const userInitials = initialsOf(userLabel);

  const allowed = (id: AdminSectionId) =>
    Boolean(user?.isInstanceOwner || user?.instancePanels?.includes(id));

  // Accordion state: expand the active group based on current URL
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {
      Organization: false,
      "Workforce Setup": false,
      "Security & Access": false,
    };
    adminNavGroups.forEach((group) => {
      const hasActive = group.ids.some((id) => {
        const item = adminNavById[id];
        if (!item) return false;
        return typeof window !== "undefined" && window.location.pathname.includes(item.path);
      });
      if (hasActive) {
        initial[group.label] = true;
      }
    });
    if (!Object.values(initial).some(Boolean)) {
      initial["Organization"] = true;
    }
    return initial;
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
    void applyPublicBranding(user?.colorScheme as any);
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
      void applyPublicBranding(user.colorScheme as any);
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
        setExpandedGroups({
          Organization: group.label === "Organization",
          "Workforce Setup": group.label === "Workforce Setup",
          "Security & Access": group.label === "Security & Access",
        });
      }
    });
  }, [location.pathname]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  return (
    <div className={`instance-admin figma-shell${sidebarOpen ? " is-sidebar-open" : ""}`}>
      {/* Mobile Backdrop Overlay */}
      {sidebarOpen ? (
        <div
          className="figma-sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      {/* Figma Periwinkle Sidebar */}
      <aside
        className={`instance-admin-sidebar figma-sidebar${sidebarOpen ? " is-mobile-open" : ""}`}
        aria-label="Main"
      >
        {/* Top Brand Block */}
        <div className="figma-brand-block">
          <div className="figma-brand-mark" aria-hidden="true">
            <img
              src="/superadmin/brand/karya-logo.png"
              alt="Kaarya"
              className="figma-brand-logo-img"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          </div>
          <div className="figma-brand-meta">
            <strong title={organizationName}>{organizationName}</strong>
            <span>Kaarya</span>
          </div>
          <button
            type="button"
            className="figma-sidebar-close-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        {/* Navigation Accordion */}
        <nav className="figma-nav" aria-label="Settings">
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
                    {items.map(({ id, path, label, Icon }) => {
                      let displayLabel = label;
                      if (id === "authentication") displayLabel = "Google Sign in";
                      if (id === "email") displayLabel = "Email & Notifications";
                      if (id === "uam") displayLabel = "Access & Permissions";
                      const isUam = id === "uam";
                      return (
                        <NavLink
                          key={id}
                          to={path}
                          end={id === "overview"}
                          onClick={() => setSidebarOpen(false)}
                          className={({ isActive }) =>
                            `figma-card-submenu-item${isActive ? " is-active" : ""}`
                          }
                        >
                          <Icon
                            className={`figma-card-submenu-icon${isUam ? " figma-card-submenu-icon-uam" : ""}`}
                            width={isUam ? 12 : 16}
                            height={isUam ? 13 : 16}
                            aria-hidden
                          />
                          <span>{displayLabel}</span>
                        </NavLink>
                      );
                    })}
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
          <div className="figma-navbar-left">
            <button
              type="button"
              className="figma-sidebar-toggle-btn"
              onClick={() => setSidebarOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
            >
              <IconMenu width={20} height={20} />
            </button>
          </div>

          <div className="figma-navbar-right">
            {/* Bell Icon */}
            <div className="figma-navbar-bell-wrap" title="Notifications">
              <button type="button" className="figma-navbar-bell-btn" aria-label="Notifications">
                <IconBell width={20} height={20} className="figma-bell-icon" />
              </button>
            </div>

            {/* Vertical Divider Line */}
            <div className="figma-navbar-divider" aria-hidden="true" />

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
