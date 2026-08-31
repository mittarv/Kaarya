import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import {
  getToken,
  homePath,
  loadMe,
  orgSlugFromUser,
  readUser,
  saveSession,
  userOrgPath,
} from "@/lib/auth";
import { applyColorScheme, resetInstanceTheme } from "@/lib/colors";
import { godPath, GOD_MODE_LOGIN_PATH, isReservedOrgSlug } from "@/lib/paths";
import { initTheme } from "@/lib/theme";
import GoogleCallbackPage from "@/pages/GoogleCallbackPage";
import InvitePage from "@/pages/InvitePage";
import LoginPage from "@/pages/LoginPage";
import OrgHomePage from "@/pages/OrgHomePage";
import OrgOnboardPage from "@/pages/OrgOnboardPage";
import SignupPage from "@/pages/SignupPage";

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
                <Navigate to={godPath("platform")} replace />
              ) : (
                <Navigate to={homePath(sessionUser)} replace />
              )
            ) : (
              <LoginPage />
            )
          }
        />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path={GOD_MODE_LOGIN_PATH} element={<Navigate to={godPath("login")} replace />} />
        <Route path="/login/google/callback" element={<GoogleCallbackPage />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route
          path="/:orgSlug/onboard"
          element={
            <OrgSlugGuard>
              <Guard onboard>
                <OrgOnboardPage />
              </Guard>
            </OrgSlugGuard>
          }
        />
        <Route
          path="/:orgSlug/*"
          element={
            <OrgSlugGuard>
              <Guard>
                <OrgHomePage />
              </Guard>
            </OrgSlugGuard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

function OrgSlugGuard({ children }: { children: ReactNode }) {
  const { orgSlug } = useParams();
  if (!orgSlug || isReservedOrgSlug(orgSlug)) {
    return <Navigate to="/" replace />;
  }
  return children;
}

function Guard({ children, onboard = false }: { children: ReactNode; onboard?: boolean }) {
  const user = readUser();
  if (!user) {
    return <Navigate to="/" replace />;
  }
  if (user.isPlatformSuperadmin) {
    return <Navigate to={godPath("platform")} replace />;
  }
  const slug = orgSlugFromUser(user);
  if (!slug) {
    return <Navigate to="/" replace />;
  }
  const membership = user.memberships?.[0];
  const needsOnboard =
    membership?.roleSlug === "org_admin" && !membership.organization.onboardingComplete;
  if (needsOnboard && !onboard) {
    return <Navigate to={userOrgPath(user, "onboard")} replace />;
  }
  if (!needsOnboard && onboard) {
    return <Navigate to={userOrgPath(user)} replace />;
  }
  return children;
}
