import type { ReactNode } from "react";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { logout } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import Button from "./Button";
import SiteHeader from "./SiteHeader";

type Props = {
  badge?: string;
  userName?: string;
  kicker?: string;
  title: string;
  lede?: string;
  stats?: ReactNode;
  children: ReactNode;
};

export default function AppShell({ badge, userName, kicker, title, lede, stats, children }: Props) {
  const navigate = useNavigate();

  useEffect(() => {
    resetInstanceTheme();
  }, []);

  return (
    <div className="app-shell">
      <SiteHeader
        badge={badge}
        cta={
          <>
            {userName ? <span className="app-user">{userName}</span> : null}
            <Button
              variant="ghost"
              onClick={() => {
                logout();
                navigate("/login", { replace: true });
              }}
            >
              Sign out
            </Button>
          </>
        }
      />
      <main className="app-main">
        <header className="app-hero">
          {kicker ? <p className="eyebrow">{kicker}</p> : null}
          <h1>{title}</h1>
          {lede ? <p className="lede">{lede}</p> : null}
          {stats}
        </header>
        {children}
      </main>
    </div>
  );
}
