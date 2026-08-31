import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { getToken, homePath, loadMe, readUser, saveSession } from "@/lib/auth";
import { applyColorScheme, resetInstanceTheme } from "@/lib/colors";
import { initTheme } from "@/lib/theme";
import GoogleCallbackPage from "@/pages/GoogleCallbackPage";
import InvitePage from "@/pages/InvitePage";
import LoginPage from "@/pages/LoginPage";
import OrgHomePage from "@/pages/OrgHomePage";
import OrgOnboardPage from "@/pages/OrgOnboardPage";
import SignupPage from "@/pages/SignupPage";

const SUPERADMIN_APP_URL = import.meta.env.VITE_SUPERADMIN_APP_URL || "http://localhost:3001";

export default function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    initTheme();
    const onThemeChange = () => {
      const user = readUser();
      const scheme = user?.colorScheme || user?.memberships?.[0]?.organization.colorScheme;
      if (scheme) {
        applyColorScheme(scheme);
      } else {
        resetInstanceTheme();
      }
    };
    window.addEventListener("hrms-theme-change", onThemeChange);
    const boot = async () => {
      try {
        const token = getToken();
        if (token) {
          const me = await loadMe();
          if (me) {
            saveSession(token, me);
            applyColorScheme(me.colorScheme || me.memberships?.[0]?.organization.colorScheme);
          } else {
            resetInstanceTheme();
          }
        }
      } finally {
        setReady(true);
      }
    };
    void boot();
    return () => window.removeEventListener("hrms-theme-change", onThemeChange);
  }, []);

  if (!ready) {
    return (
      <div className="boot-screen is-loading">
        <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
        <p>Loading</p>
      </div>
    );
  }

  const sessionUser = readUser();

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            sessionUser ? (
              sessionUser.isPlatformSuperadmin ? (
                <RedirectToSuperadmin />
              ) : (
                <Navigate to={homePath(sessionUser)} replace />
              )
            ) : (
              <Navigate to="/signup" replace />
            )
          }
        />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/login/google/callback" element={<GoogleCallbackPage />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route
          path="/app/onboard"
          element={
            <Guard onboard>
              <OrgOnboardPage />
            </Guard>
          }
        />
        <Route
          path="/app/*"
          element={
            <Guard>
              <OrgHomePage />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/signup" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

function RedirectToSuperadmin() {
  window.location.href = SUPERADMIN_APP_URL;
  return <p className="hint">Instance superadmin lives on the superadmin app…</p>;
}

function Guard({ children, onboard = false }: { children: ReactNode; onboard?: boolean }) {
  const user = readUser();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.isPlatformSuperadmin) {
    return <RedirectToSuperadmin />;
  }
  const membership = user.memberships?.[0];
  const needsOnboard =
    membership?.roleSlug === "org_admin" && !membership.organization.onboardingComplete;
  if (needsOnboard && !onboard) {
    return <Navigate to="/app/onboard" replace />;
  }
  if (!needsOnboard && onboard) {
    return <Navigate to="/app" replace />;
  }
  return children;
}
