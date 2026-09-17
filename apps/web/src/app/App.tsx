import { Component, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import {
  getToken,
  homePath,
  loadMe,
  logout,
  orgSlugFromUser,
  readUser,
  saveSession,
  userOrgPath,
  workspaceScheme,
} from "@/lib/auth";
import { applyColorScheme, resetInstanceTheme } from "@/lib/colors";
import { AppSnackbarProvider } from "@/lib/app-snackbar";
import { godPath, GOD_MODE_LOGIN_PATH } from "@/lib/paths";
import { decideOrgSlugRoute } from "@/lib/org-slug-route";
import { initTheme } from "@/lib/theme";
import GoogleCallbackPage from "@/pages/GoogleCallbackPage";
import InvitePage from "@/pages/InvitePage";
import LoginPage from "@/pages/LoginPage";
import NotFoundPage from "@/pages/NotFoundPage";
import OrgHomePage from "@/pages/OrgHomePage";
import OrgOnboardPage from "@/pages/OrgOnboardPage";
import TypingLoader from "@/ui/TypingLoader";

class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <div className="boot-screen">
          <p>The workspace could not load. Refresh the page to try again.</p>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Refresh
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function SuperadminHandoff() {
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const key = "hrms-superadmin-handoff-at";
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last < 2500) {
      setStuck(true);
      return;
    }
    sessionStorage.setItem(key, String(Date.now()));
    window.location.replace(
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    );
  }, []);

  if (stuck) {
    return (
      <div className="boot-screen">
        <p>
          Organization admin is not reachable. Confirm the superadmin app is running on port 3001.
        </p>
      </div>
    );
  }

  return (
    <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
      <TypingLoader decorative />
      <p>Opening organization admin…</p>
    </div>
  );
}

function GodRedirect() {
  const path = window.location.pathname.replace(/^\/god(-mode)?/, "/superadmin") || "/superadmin";
  window.location.replace(`${path}${window.location.search}${window.location.hash}`);
  return (
    <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
      <TypingLoader decorative />
      <p>Opening organization admin…</p>
    </div>
  );
}

function RootRoute() {
  const user = readUser();
  if (!user) {
    return <LoginPage />;
  }
  if (user.isPlatformSuperadmin && !user.memberships?.length) {
    return <Navigate to={godPath("platform/overview")} replace />;
  }
  return <Navigate to={homePath(user)} replace />;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [setupDone, setSetupDone] = useState(true);
  const [, setAuthTick] = useState(0);

  useEffect(() => {
    initTheme();
    const onAuthChange = () => setAuthTick((value) => value + 1);
    window.addEventListener("hrms-auth-change", onAuthChange);
    const boot = async () => {
      try {
        const status = await fetch("/api/setup/status")
          .then((res) => res.json())
          .catch(() => null);
        if (status?.data) {
          setSetupDone(Boolean(status.data.completed));
        }
        const token = getToken();
        if (token) {
          const me = await loadMe();
          if (me) {
            saveSession(token, me);
            applyColorScheme(workspaceScheme(me));
          } else {
            resetInstanceTheme();
          }
        }
      } finally {
        setReady(true);
      }
    };
    void boot();
    return () => {
      window.removeEventListener("hrms-auth-change", onAuthChange);
    };
  }, []);

  if (!ready) {
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Loading Karya…</p>
      </div>
    );
  }

  const sessionUser = readUser();
  const firstRunPath = window.location.pathname === "/" || window.location.pathname === "/login";
  if (!setupDone && !sessionUser && firstRunPath) {
    window.location.replace("/superadmin/");
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Opening organization setup…</p>
      </div>
    );
  }

  return (
    <AppErrorBoundary>
      <AppSnackbarProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRoute />} />
            <Route path="/superadmin/*" element={<SuperadminHandoff />} />
            <Route path="/god/*" element={<GodRedirect />} />
            <Route path="/god-mode/*" element={<GodRedirect />} />
            <Route path="/signup" element={<Navigate to="/login" replace />} />
            <Route path="/login/google/callback" element={<GoogleCallbackPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<Navigate to="/login" replace />} />
            <Route path="/reset-password/:token" element={<Navigate to="/login" replace />} />
            <Route path={GOD_MODE_LOGIN_PATH} element={<Navigate to={godPath()} replace />} />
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
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </BrowserRouter>
      </AppSnackbarProvider>
    </AppErrorBoundary>
  );
}

function OrgSlugGuard({ children }: { children: ReactNode }) {
  const { orgSlug } = useParams();
  const user = readUser();
  const decision = decideOrgSlugRoute({
    orgSlug,
    userSlug: orgSlugFromUser(user),
    isAuthenticated: Boolean(user),
    isPlatformSuperadmin: Boolean(user?.isPlatformSuperadmin),
  });

  if (decision === "not_found") {
    return <NotFoundPage homeTo={user && !user.isPlatformSuperadmin ? userOrgPath(user) : "/"} />;
  }
  if (decision === "login") {
    // Shared browser storage: leaving /god for an entity means ending the instance session.
    if (user?.isPlatformSuperadmin) {
      return <PlatformSessionHandoffToOrgLogin orgSlug={orgSlug} />;
    }
    return <LoginPage />;
  }
  return children;
}

/**
 * Drop the instance-admin session, then show entity sign-in on this org URL.
 * One account per browser — returning to /god requires signing in again.
 */
function PlatformSessionHandoffToOrgLogin({ orgSlug }: { orgSlug?: string }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    logout();
    setReady(true);
  }, []);

  if (!ready) {
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Opening {orgSlug || "entity"} sign-in…</p>
      </div>
    );
  }

  return <LoginPage />;
}

function Guard({ children, onboard = false }: { children: ReactNode; onboard?: boolean }) {
  const user = readUser();
  if (!user) {
    return <Navigate to="/" replace />;
  }
  const slug = orgSlugFromUser(user);
  if (user.isPlatformSuperadmin && !slug) {
    return <Navigate to={godPath("platform/overview")} replace />;
  }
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
    return <Navigate to={homePath(user)} replace />;
  }
  return children;
}
