import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { logout } from "../lib/auth";
import type { NavigationItem } from "../lib/types";
import Button from "./Button";
import SiteHeader from "./SiteHeader";

export type OrgNavItem = { to: string; label: string; end?: boolean };

type Props = {
  orgName: string;
  logoUrl?: string | null;
  userName?: string;
  nav?: OrgNavItem[];
  mySpace?: NavigationItem | null;
  onNavigate?: (to: string) => boolean;
  children: ReactNode;
};

export default function OrgShell({
  orgName,
  logoUrl,
  userName,
  nav = [],
  mySpace,
  onNavigate,
  children,
}: Props) {
  const navigate = useNavigate();
  const go = (to: string, action: () => void) => {
    if (onNavigate && !onNavigate(to)) {
      return;
    }
    action();
  };

  return (
    <div className="app-shell org-workspace">
      <SiteHeader
        badge={orgName}
        cta={
          <div className="org-header-user">
            {logoUrl ? <img className="org-nav-logo" src={logoUrl} alt="" /> : null}
            {userName ? <span className="app-user">{userName}</span> : null}
            <Button
              variant="ghost"
              onClick={() =>
                go("/login", () => {
                  logout();
                  navigate("/login");
                })
              }
            >
              Sign out
            </Button>
          </div>
        }
      />
      <div className="org-body">
        {nav.length || mySpace ? (
          <nav className="org-nav" aria-label="Organization">
            {mySpace ? <MySpaceNav item={mySpace} onNavigate={onNavigate} /> : null}
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => (isActive ? "is-on" : "")}
                onClick={(event) => {
                  if (onNavigate && !onNavigate(item.to)) {
                    event.preventDefault();
                  }
                }}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        ) : null}
        <main className="org-main">{children}</main>
      </div>
    </div>
  );
}

const pathMatches = (pathname: string, to: string, end = false) => {
  if (end || to === "/app") {
    return pathname === to || pathname === `${to}/`;
  }
  return pathname === to || pathname.startsWith(`${to}/`);
};

function MySpaceNav({
  item,
  onNavigate,
}: {
  item: NavigationItem;
  onNavigate?: (to: string) => boolean;
}) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number>(0);
  const closeTimer = useRef<number>(0);
  const flyoutItems = [{ id: item.id, name: item.name, to: item.to }, ...(item.children ?? [])];

  const activeItem =
    [...flyoutItems]
      .sort((a, b) => b.to.length - a.to.length)
      .find((child) => pathMatches(location.pathname, child.to, child.to === item.to)) ?? null;
  const pillLabel = activeItem?.name || item.name;
  const sectionActive = Boolean(activeItem);

  const clearTimers = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
  };

  const scheduleOpen = () => {
    window.clearTimeout(closeTimer.current);
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => setOpen(true), 150);
  };

  const scheduleClose = () => {
    window.clearTimeout(openTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimers();
    };
  }, []);

  return (
    <div
      className={`org-nav-flyout ${open ? "is-open" : ""}`}
      ref={wrapRef}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
    >
      <NavLink
        to={activeItem?.to || item.to}
        end={!(activeItem && activeItem.id !== item.id)}
        className={() => (sectionActive ? "is-on" : "")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-current={sectionActive ? "page" : undefined}
        onClick={(event) => {
          const target = activeItem?.to || item.to;
          if (onNavigate && !onNavigate(target)) {
            event.preventDefault();
          }
        }}
        onFocus={scheduleOpen}
        onBlur={(event) => {
          if (!wrapRef.current?.contains(event.relatedTarget as Node)) {
            scheduleClose();
          }
        }}
      >
        {pillLabel}
      </NavLink>
      <div className="org-nav-panel" role="menu" hidden={!open}>
        {flyoutItems.map((child) => {
          const isOn = activeItem?.id === child.id;
          return (
            <NavLink
              key={child.id}
              to={child.to}
              end={child.to === "/app"}
              role="menuitem"
              className={isOn ? "is-on" : undefined}
              aria-current={isOn ? "page" : undefined}
              onClick={(event) => {
                if (onNavigate && !onNavigate(child.to)) {
                  event.preventDefault();
                  return;
                }
                setOpen(false);
              }}
              onFocus={() => {
                window.clearTimeout(closeTimer.current);
                setOpen(true);
              }}
              onBlur={(event) => {
                if (!wrapRef.current?.contains(event.relatedTarget as Node)) {
                  scheduleClose();
                }
              }}
            >
              {child.name}
            </NavLink>
          );
        })}
      </div>
    </div>
  );
}
