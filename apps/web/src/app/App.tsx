import { Component, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import {
  getToken,
  homePath,
  loadMe,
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
import ForgotPasswordPage from "@/pages/ForgotPasswordPage";
import GoogleCallbackPage from "@/pages/GoogleCallbackPage";
import InvitePage from "@/pages/InvitePage";
import LoginPage from "@/pages/LoginPage";
import NotFoundPage from "@/pages/NotFoundPage";
import OrgHomePage from "@/pages/OrgHomePage";
import OrgOnboardPage from "@/pages/OrgOnboardPage";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import SignupPage from "@/pages/SignupPage";

class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <div className="boot-screen">
          <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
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

function GodModeHandoff() {
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const key = "hrms-god-handoff-at";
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
        <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
        <p>
          Organization admin is not reachable. Confirm the superadmin app is running on port 3001.
        </p>
      </div>
    );
  }

  return (
    <div className="boot-screen is-loading">
      <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
      <p>Opening instance admin…</p>
    </div>
  );
}

function RootRoute() {
  const user = readUser();
  if (!user) {
    return <LoginPage />;
  }
  if (user.isPlatformSuperadmin) {
    return <Navigate to={godPath("platform/overview")} replace />;
  }
  return <Navigate to={homePath(user)} replace />;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [, setAuthTick] = useState(0);

  useEffect(() => {
    initTheme();
    const onAuthChange = () => setAuthTick((value) => value + 1);
    window.addEventListener("hrms-auth-change", onAuthChange);
    const boot = async () => {
      try {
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
      <div className="boot-screen is-loading">
        <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
        <p>Loading Mitt Arv…</p>
      </div>
    );
  }

  return (
    <AppErrorBoundary>
      <AppSnackbarProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRoute />} />
            <Route path="/god/*" element={<GodModeHandoff />} />
            <Route path="/god-mode/*" element={<GodModeHandoff />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/login/google/callback" element={<GoogleCallbackPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
            <Route
              path={GOD_MODE_LOGIN_PATH}
              element={<Navigate to={godPath("login")} replace />}
            />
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
    return (
      <NotFoundPage
        homeTo={user && !user.isPlatformSuperadmin ? userOrgPath(user) : "/"}
        homeLabel={user && !user.isPlatformSuperadmin ? "Back to My Space" : "Back to sign in"}
      />
    );
  }
  if (decision === "login") {
    const to = orgSlug ? `/login?org=${encodeURIComponent(orgSlug)}` : "/login";
    return <Navigate to={to} replace />;
  }
  if (decision === "god") {
    return <Navigate to={godPath("platform/overview")} replace />;
  }
  return children;
}

function Guard({ children, onboard = false }: { children: ReactNode; onboard?: boolean }) {
  const user = readUser();
  if (!user) {
    return <Navigate to="/" replace />;
  }
  if (user.isPlatformSuperadmin) {
    return <Navigate to={godPath("platform/overview")} replace />;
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
    return <Navigate to={homePath(user)} replace />;
  }
  return children;
}
