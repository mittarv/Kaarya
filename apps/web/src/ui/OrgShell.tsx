import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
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
  children: ReactNode;
};

export default function OrgShell({
  orgName,
  logoUrl,
  userName,
  nav = [],
  mySpace,
  children,
}: Props) {
  const navigate = useNavigate();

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
              onClick={() => {
                logout();
                navigate("/login");
              }}
            >
              Sign out
            </Button>
          </div>
        }
      />
      <div className="org-body">
        {nav.length || mySpace ? (
          <nav className="org-nav" aria-label="Organization">
            {mySpace ? <MySpaceNav item={mySpace} /> : null}
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => (isActive ? "is-on" : "")}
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

function MySpaceNav({ item }: { item: NavigationItem }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number>(0);
  const closeTimer = useRef<number>(0);
  const flyoutItems = [{ id: item.id, name: item.name, to: item.to }, ...(item.children ?? [])];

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
        to={item.to}
        end
        className={({ isActive }) => (isActive ? "is-on" : "")}
        aria-haspopup="menu"
        aria-expanded={open}
        onFocus={scheduleOpen}
        onBlur={(event) => {
          if (!wrapRef.current?.contains(event.relatedTarget as Node)) {
            scheduleClose();
          }
        }}
      >
        {item.name}
      </NavLink>
      <div className="org-nav-panel" role="menu" hidden={!open}>
        {flyoutItems.map((child) => (
          <NavLink
            key={child.id}
            to={child.to}
            end={child.to === "/app"}
            role="menuitem"
            onClick={() => setOpen(false)}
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
        ))}
      </div>
    </div>
  );
}
