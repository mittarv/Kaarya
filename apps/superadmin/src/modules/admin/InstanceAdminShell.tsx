import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import billablesLogo from "../../assets/billables.jpg";
import { logout, readUser, refreshSession } from "../../lib/auth";
import { applyPublicBranding } from "../../lib/branding";
import type { User } from "../../lib/types";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconMenu,
  IconSignOut,
  IconX,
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1",
  );
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavOpener = useRef<HTMLButtonElement>(null);
  const mobileNavClose = useRef<HTMLButtonElement>(null);
  const signOutButton = useRef<HTMLButtonElement>(null);
  const sidebarCollapseButton = useRef<HTMLButtonElement>(null);
  const railCollapsed = sidebarCollapsed && !mobileNavOpen;
  const [flyout, setFlyout] = useState<{ label: string; top: number; left: number } | null>(null);
  const hoverCloseTimer = useRef<number | undefined>(undefined);

  const organizationName = user?.organizationName?.trim() || "Mighty Morphin";
  const userLabel = user
    ? `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email.split("@")[0]
    : "sindhu gone";
  const userInitials = initialsOf(userLabel);

  const allowed = (id: AdminSectionId) =>
    Boolean(
      user?.isInstanceOwner ||
      user?.instancePanels?.includes(id === "billables" ? "organizations" : id),
    );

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

  const activeGroup = adminNavGroups.find(({ ids }) =>
    ids.some((id) => {
      const path = "/platform/" + adminNavById[id].path;
      return location.pathname === path || location.pathname.startsWith(path + "/");
    }),
  )?.label;

  useEffect(() => {
    if (activeGroup) setExpandedGroups((prev) => ({ ...prev, [activeGroup]: true }));
    setFlyout(null);
    setMobileNavOpen(false);
  }, [activeGroup, location.pathname]);

  useEffect(() => {
    if (!flyout) return;
    const dismiss = () => setFlyout(null);
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest(".figma-nav-group")) dismiss();
    };
    window.addEventListener("resize", dismiss);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [flyout]);

  useEffect(() => () => window.clearTimeout(hoverCloseTimer.current), []);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const desktop = window.matchMedia("(min-width: 1025px)");
    const opener = mobileNavOpener.current;
    const first = mobileNavClose.current;
    const last = signOutButton.current;
    const focusDrawer = () => {
      if (!first) return;
      if (window.getComputedStyle(first).visibility === "visible") {
        first.focus({ preventScroll: true });
      } else {
        focusFrame = window.requestAnimationFrame(focusDrawer);
      }
    };
    let focusFrame = window.requestAnimationFrame(focusDrawer);

    const close = () => setMobileNavOpen(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "Tab") {
        const boundary = event.shiftKey ? first : last;
        const target = event.shiftKey ? last : first;
        if (document.activeElement === boundary && target) {
          event.preventDefault();
          target.focus();
        }
      }
    };
    desktop.addEventListener("change", close);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      desktop.removeEventListener("change", close);
      document.removeEventListener("keydown", onKeyDown);
      const restoreTarget = desktop.matches ? sidebarCollapseButton.current : opener;
      window.requestAnimationFrame(() => restoreTarget?.focus({ preventScroll: true }));
    };
  }, [mobileNavOpen]);

  const openFlyout = (label: string, trigger: HTMLElement) => {
    window.clearTimeout(hoverCloseTimer.current);
    const rect = trigger.getBoundingClientRect();
    const railRight = trigger.closest("aside")?.getBoundingClientRect().right ?? rect.right;
    setFlyout({ label, top: rect.top, left: railRight + 6 });
  };
  const toggleSidebar = () => {
    setFlyout(null);
    setSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      return next;
    });
  };

  return (
    <div className={`instance-admin figma-shell${railCollapsed ? " is-sidebar-collapsed" : ""}`}>
      {/* Figma Periwinkle Sidebar */}
      {mobileNavOpen ? (
        <div className="figma-sidebar-backdrop" onClick={() => setMobileNavOpen(false)} />
      ) : null}
      <aside
        id="superadmin-sidebar"
        className={
          "instance-admin-sidebar figma-sidebar" + (mobileNavOpen ? " is-mobile-open" : "")
        }
        role={mobileNavOpen ? "dialog" : undefined}
        aria-modal={mobileNavOpen || undefined}
        aria-label={mobileNavOpen ? "Super Admin navigation" : "Main"}
      >
        <button
          type="button"
          ref={mobileNavClose}
          className="figma-sidebar-close-btn"
          aria-label="Close sidebar"
          onClick={() => setMobileNavOpen(false)}
        >
          <IconX width={18} height={18} aria-hidden />
        </button>
        <button
          type="button"
          ref={sidebarCollapseButton}
          className="figma-sidebar-collapse-btn"
          aria-label={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!railCollapsed}
          onClick={toggleSidebar}
        >
          {railCollapsed ? (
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
        <nav
          className="instance-admin-nav figma-nav"
          aria-label="Settings"
          onScroll={() => setFlyout(null)}
        >
          {adminNavGroups.map((group) => {
            const items = group.ids
              .map((id) => adminNavById[id])
              .filter((item) => item && allowed(item.id));
            if (!items.length) return null;

            const isFlyout = railCollapsed && flyout?.label === group.label;
            const isExpanded = railCollapsed ? isFlyout : Boolean(expandedGroups[group.label]);
            const groupId = "superadmin-nav-" + group.ids[0];
            const GroupIcon = group.Icon;

            return (
              <div
                key={group.label}
                className="figma-nav-group"
                onMouseEnter={(event) => {
                  if (
                    !railCollapsed ||
                    !window.matchMedia("(hover: hover) and (pointer: fine)").matches
                  )
                    return;
                  const trigger = event.currentTarget.querySelector("button");
                  if (trigger) openFlyout(group.label, trigger);
                }}
                onMouseLeave={(event) => {
                  if (!isFlyout || !window.matchMedia("(hover: hover) and (pointer: fine)").matches)
                    return;
                  if (
                    event.currentTarget.contains(document.activeElement) &&
                    document.activeElement?.matches(":focus-visible")
                  )
                    return;
                  window.clearTimeout(hoverCloseTimer.current);
                  hoverCloseTimer.current = window.setTimeout(
                    () => setFlyout((current) => (current?.label === group.label ? null : current)),
                    180,
                  );
                }}
                onBlur={(event) => {
                  if (isFlyout && !event.currentTarget.contains(event.relatedTarget))
                    setFlyout(null);
                }}
                onKeyDown={(event) => {
                  if (!isFlyout || event.key !== "Escape") return;
                  event.stopPropagation();
                  event.currentTarget.querySelector("button")?.focus();
                  setFlyout(null);
                }}
              >
                <button
                  type="button"
                  className={
                    group.label === activeGroup
                      ? "figma-group-trigger is-current"
                      : "figma-group-trigger"
                  }
                  onClick={(event) => {
                    if (railCollapsed) openFlyout(group.label, event.currentTarget);
                    else toggleGroup(group.label);
                  }}
                  aria-label={group.label}
                  aria-controls={isExpanded ? groupId : undefined}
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
                  <div
                    id={groupId}
                    className={
                      isFlyout
                        ? "figma-group-card-container figma-nav-flyout"
                        : "figma-group-card-container"
                    }
                    style={
                      isFlyout && flyout
                        ? {
                            top: "clamp(8px, " + flyout.top + "px, calc(100dvh - 9.5rem))",
                            left: flyout.left,
                          }
                        : undefined
                    }
                  >
                    {items.map(({ id, path, label, Icon }) => (
                      <NavLink
                        key={id}
                        to={path}
                        end={id === "overview"}
                        className={({ isActive }) =>
                          `figma-card-submenu-item${isActive ? " is-active" : ""}`
                        }
                        title={label}
                        onClick={() => {
                          setFlyout(null);
                          setMobileNavOpen(false);
                        }}
                      >
                        {id === "billables" ? (
                          <img
                            src={billablesLogo}
                            alt=""
                            className="figma-card-submenu-icon rounded-full"
                            width={16}
                            height={16}
                          />
                        ) : (
                          <Icon
                            className="figma-card-submenu-icon"
                            width={16}
                            height={16}
                            aria-hidden
                          />
                        )}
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
            ref={signOutButton}
            className="figma-signout-btn"
            aria-label="Sign out"
            onClick={() => {
              setMobileNavOpen(false);
              setConfirmSignOut(true);
            }}
          >
            <IconSignOut width={16} height={16} aria-hidden />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="instance-admin-main figma-main" inert={mobileNavOpen}>
        {/* Top Navbar matching Figma exact reference (media_1794210933855_88e7e986.png) */}
        <header className="figma-exact-navbar">
          <button
            type="button"
            ref={mobileNavOpener}
            className="figma-sidebar-toggle-btn"
            aria-label="Open sidebar"
            aria-expanded={mobileNavOpen}
            aria-controls="superadmin-sidebar"
            onClick={() => setMobileNavOpen(true)}
          >
            <IconMenu width={20} height={20} aria-hidden />
          </button>
          <div className="figma-navbar-right">
            <div className="figma-user-profile" title={user?.email}>
              <span className="figma-user-avatar" aria-hidden>
                {userInitials}
              </span>
              <div className="figma-user-details">
                <span className="figma-user-name">{userLabel}</span>
                <span className="figma-user-role">Super admin</span>
              </div>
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
          className="figma-signout-modal"
          subtitle="You’ll return to the sign-in page."
          mark={<IconSignOut width={20} height={20} aria-hidden />}
          confirmLabel="Sign out"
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
