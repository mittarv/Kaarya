import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { logout } from "../lib/auth";
import Button from "./Button";
import SiteHeader from "./SiteHeader";

export type OrgNavItem = { to: string; label: string; end?: boolean };

type Props = {
  orgName: string;
  logoUrl?: string | null;
  userName?: string;
  nav?: OrgNavItem[];
  children: ReactNode;
};

export default function OrgShell({ orgName, logoUrl, userName, nav = [], children }: Props) {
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
        {nav.length ? (
          <nav className="org-nav" aria-label="Organization">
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
