import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { logout, readUser, refreshSession } from "../../lib/auth";
import { applyPublicBranding } from "../../lib/branding";
import type { User } from "../../lib/types";
import ConfirmModal from "../../ui/ConfirmModal";
import { IconSignOut } from "./icons";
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
    .toUpperCase() || "OA";

export default function InstanceAdminShell({ children }: Props) {
  const [user, setUser] = useState<User | null>(readUser());
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const organizationName = user?.organizationName?.trim() || "Organization";
  const userLabel = user ? `${user.firstName} ${user.lastName}`.trim() : "Organization admin";
  const allowed = (id: AdminSectionId) =>
    Boolean(user?.isInstanceOwner || user?.instancePanels?.includes(id));

  useEffect(() => {
    document.body.classList.add("is-instance-admin");
    void applyPublicBranding();
    void refreshSession().then((next) => {
      if (next) setUser(next);
    });
    return () => document.body.classList.remove("is-instance-admin");
  }, []);

  return (
    <div className="instance-admin">
      <aside className="instance-admin-sidebar" aria-label="Main">
        <div className="instance-admin-brand">
          <span className="instance-admin-mark" aria-hidden="true">
            {initialsOf(organizationName)}
          </span>
          <div className="instance-admin-brand-copy">
            <strong>{organizationName}</strong>
            <span>Organization admin</span>
          </div>
        </div>

        <nav className="instance-admin-nav" aria-label="Settings">
          {adminNavGroups.map((group) => {
            const items = group.ids
              .map((id) => adminNavById[id])
              .filter((item) => allowed(item.id));
            if (!items.length) return null;
            return (
              <div key={group.label} className="instance-admin-group">
                <div className="instance-admin-group-label">{group.label}</div>
                {items.map(({ id, path, label, Icon }) => (
                  <NavLink
                    key={id}
                    to={path}
                    end={id === "overview"}
                    className={({ isActive }) =>
                      `instance-admin-nav-item${isActive ? " is-active" : ""}`
                    }
                  >
                    <Icon className="instance-admin-nav-icon" width={16} height={16} aria-hidden />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="instance-admin-sidebar-foot">
          <div className="instance-admin-user" title={user?.email}>
            <span className="instance-admin-avatar" aria-hidden="true">
              {user?.avatarUrl && !avatarBroken ? (
                <img
                  src={user.avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarBroken(true)}
                />
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none">
                  <circle cx="12" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.7" />
                  <path
                    d="M5.5 19.2c1.4-2.6 3.6-3.9 6.5-3.9s5.1 1.3 6.5 3.9"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </span>
            <div className="instance-admin-user-copy">
              <strong>{userLabel}</strong>
              <span>{user?.email}</span>
            </div>
          </div>
          <button
            type="button"
            className="btn sa-btn-sm instance-admin-signout"
            onClick={() => setConfirmSignOut(true)}
          >
            <IconSignOut width={15} height={15} />
            Sign out
          </button>
        </div>
      </aside>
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

      <div className="instance-admin-main">{children}</div>
    </div>
  );
}
