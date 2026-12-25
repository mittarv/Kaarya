import { Component, useEffect, useState, type ReactNode } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  getToken,
  hasInstanceSession,
  homePath,
  isEntitySignInRequired,
  loadMe,
  logout,
  logoutWithNotice,
  markEntitySignInRequired,
  orgSlugFromUser,
  readUser,
  saveSession,
  saveTabScopedSession,
  userOrgPath,
  workspaceScheme,
} from "@/lib/auth";
import { api, MEMBERSHIP_ENDED_EVENT, SESSION_EXPIRED_EVENT } from "@/lib/api";
import { applyColorScheme } from "@/lib/colors";
import { applyPublicBranding } from "@/lib/branding";
import { AppSnackbarProvider } from "@/lib/app-snackbar";
import { membershipBySlug, needsEntityPicker, SELECT_ENTITY_PATH } from "@/lib/org-routes";
import { godPath, GOD_MODE_LOGIN_PATH } from "@/lib/paths";
import { shouldRedirectFirstVisitToSuperadmin } from "@/lib/first-run";
import { decideOrgSlugRoute } from "@/lib/org-slug-route";
import { initTheme } from "@/lib/theme";
import LoadingMark from "@/ui/LoadingMark";
import GoogleCallbackPage from "@/pages/GoogleCallbackPage";
import InvitePage from "@/pages/InvitePage";
import LoginPage from "@/pages/LoginPage";
import NotFoundPage from "@/pages/NotFoundPage";
import OrgHomePage from "@/pages/OrgHomePage";
import SelectEntityPage from "@/pages/SelectEntityPage";
import ServerUnavailablePage from "@/pages/ServerUnavailablePage";
import TypingLoader from "@/ui/TypingLoader";

class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("AppErrorBoundary caught error:", error, errorInfo);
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
          Platform Superadmin is not reachable. Confirm the superadmin app is running on port 3001.
        </p>
      </div>
    );
  }

  return (
    <div
      className="boot-screen is-loading"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        minHeight: "100svh",
        display: "grid",
        placeItems: "center",
        placeContent: "center",
        textAlign: "center",
        gap: "0.8rem",
        padding: "1.5rem",
        boxSizing: "border-box",
        background: "var(--bg, #f7f8fc)",
      }}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <TypingLoader decorative />
      <p>Opening platform Superadmin…</p>
    </div>
  );
}

function GodRedirect() {
  const path = window.location.pathname.replace(/^\/god(-mode)?/, "/superadmin") || "/superadmin";
  window.location.replace(`${path}${window.location.search}${window.location.hash}`);
  return (
    <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
      <TypingLoader decorative />
      <p>Opening platform Superadmin…</p>
    </div>
  );
}

function RootRoute() {
  const user = readUser();
  if (!user) {
    return <LoginPage />;
  }
  return <Navigate to={homePath(user)} replace />;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [setupDone, setSetupDone] = useState(true);
  const [serverReady, setServerReady] = useState(true);
  const [, setAuthTick] = useState(0);

  useEffect(() => {
    initTheme();
    const onAuthChange = () => setAuthTick((value) => value + 1);
    const signOutWithNotice = (event: Event) => {
      logoutWithNotice(String((event as CustomEvent<string>).detail || ""));
    };
    window.addEventListener("hrms-auth-change", onAuthChange);
    window.addEventListener(MEMBERSHIP_ENDED_EVENT, signOutWithNotice);
    window.addEventListener(SESSION_EXPIRED_EVENT, signOutWithNotice);
    const boot = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const isPlatformEnter = Boolean(params.get("platform_enter"));
        if (!isPlatformEnter && params.get("signin") === "1") {
          const slug = window.location.pathname.split("/").find(Boolean);
          if (slug) {
            markEntitySignInRequired(slug);
          }
          logout();
          return;
        }
        if (!isPlatformEnter && isEntitySignInRequired()) {
          logout();
          return;
        }
        const statusPromise = fetch("/api/setup/status", { signal: AbortSignal.timeout(8_000) })
          .then((res) => res.json())
          .catch(() => null);
        const token = isPlatformEnter ? null : getToken();
        const mePromise = token ? loadMe() : Promise.resolve(null);
        const status = await statusPromise;
        setServerReady(Boolean(status?.data));
        if (status?.data) {
          setSetupDone(Boolean(status.data.completed));
          await applyPublicBranding(status.data.colorScheme ?? null);
        }
        const me = await mePromise;
        if (token && me) {
          saveSession(token, me);
          applyColorScheme(workspaceScheme(me));
        }
      } finally {
        setReady(true);
      }
    };
    void boot();
    return () => {
      window.removeEventListener("hrms-auth-change", onAuthChange);
      window.removeEventListener(MEMBERSHIP_ENDED_EVENT, signOutWithNotice);
      window.removeEventListener(SESSION_EXPIRED_EVENT, signOutWithNotice);
    };
  }, []);

  if (!ready) {
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Loading Kaarya…</p>
      </div>
    );
  }

  const sessionUser = readUser();
  if (
    shouldRedirectFirstVisitToSuperadmin({
      pathname: window.location.pathname,
      setupCompleted: setupDone && serverReady,
      hasSession: Boolean(sessionUser),
      hasOwnerSession: hasInstanceSession(),
    })
  ) {
    if (!serverReady) return <ServerUnavailablePage />;
    window.location.replace("/superadmin/");
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Opening Superadmin…</p>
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
            <Route
              path={SELECT_ENTITY_PATH}
              element={
                <Guard allowEntityPicker>
                  <SelectEntityPage />
                </Guard>
              }
            />
            <Route path="/forgot-password" element={<Navigate to="/login" replace />} />
            <Route path="/reset-password/:token" element={<Navigate to="/login" replace />} />
            <Route path={GOD_MODE_LOGIN_PATH} element={<Navigate to={godPath()} replace />} />
            <Route path="/invite/:token" element={<InvitePage />} />
            <Route
              path="/:orgSlug/onboard"
              element={
                <OrgSlugGuard>
                  <Guard>
                    <LegacyOnboardRedirect />
                  </Guard>
                </OrgSlugGuard>
              }
            />
            <Route path="/app/*" element={<LegacyAppRedirect />} />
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

function LegacyAppRedirect() {
  const user = readUser();
  const slug = user ? orgSlugFromUser(user) : null;
  const location = useLocation();
  const rest = location.pathname.replace(/^\/app\/?/, "");
  if (!slug) {
    return <Navigate to="/login" replace />;
  }
  const destination = rest ? `/${slug}/${rest}` : `/${slug}/overview`;
  return <Navigate to={`${destination}${location.search}${location.hash}`} replace />;
}

function LegacyOnboardRedirect() {
  const { orgSlug } = useParams();
  return <Navigate to={orgSlug ? `/${orgSlug}/overview` : "/login"} replace />;
}

function OrgSlugGuard({ children }: { children: ReactNode }) {
  const { orgSlug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const forceSignInParam = searchParams.get("signin") === "1";
  const platformEnterToken = searchParams.get("platform_enter");
  const [platformEnterState, setPlatformEnterState] = useState<"idle" | "exchanging" | "failed">(
    () => (platformEnterToken ? "exchanging" : "idle"),
  );
  const [platformEnterError, setPlatformEnterError] = useState<string | null>(null);
  const [, setGateTick] = useState(0);

  useEffect(() => {
    if (!forceSignInParam || platformEnterToken || !orgSlug) {
      return;
    }
    markEntitySignInRequired(orgSlug);
    logout();
    const next = new URLSearchParams(searchParams);
    next.delete("signin");
    setSearchParams(next, { replace: true });
    setGateTick((value) => value + 1);
  }, [forceSignInParam, orgSlug, platformEnterToken, searchParams, setSearchParams]);

  useEffect(() => {
    if (!platformEnterToken || !orgSlug) {
      return;
    }
    let cancelled = false;
    setPlatformEnterState("exchanging");
    setPlatformEnterError(null);
    void (async () => {
      try {
        const body = await api<{
          success: true;
          data: { token: string; user: NonNullable<ReturnType<typeof readUser>> };
        }>("/api/auth/exchange-platform-enter", {
          method: "POST",
          body: JSON.stringify({ enterToken: platformEnterToken }),
        });
        if (cancelled) return;
        const membership = membershipBySlug(body.data.user, orgSlug);
        if (membership?.accessMode !== "organization_superadmin") {
          throw new Error("This link does not match the entity. Open it again from the platform.");
        }
        saveTabScopedSession(body.data.token, body.data.user);
        const next = new URLSearchParams(searchParams);
        next.delete("platform_enter");
        next.delete("signin");
        setSearchParams(next, { replace: true });
        setPlatformEnterState("idle");
        setGateTick((value) => value + 1);
      } catch (err) {
        if (cancelled) return;
        setPlatformEnterState("failed");
        setPlatformEnterError(
          err instanceof Error
            ? err.message
            : "Could not open this entity as Organization Superadmin.",
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [platformEnterToken, orgSlug, searchParams, setSearchParams]);

  if (platformEnterState === "exchanging") {
    return <LoadingMark label="Opening entity as Organization Superadmin…" fullPage showText />;
  }
  if (platformEnterState === "failed") {
    return (
      <NotFoundPage
        homeTo="/login"
        title="Could not open entity"
        message={platformEnterError || "Open the entity again from the platform."}
      />
    );
  }

  const requireSignIn = forceSignInParam || isEntitySignInRequired(orgSlug);
  const user = requireSignIn ? null : readUser();
  const membership = membershipBySlug(user, orgSlug);
  const decision = decideOrgSlugRoute({
    orgSlug,
    // Match any of the user's memberships, not only the active/stored org.
    userSlug: membership?.organization.slug ?? (user ? "__no_access__" : null),
    isAuthenticated: Boolean(user),
  });

  if (decision === "not_found") {
    return (
      <NotFoundPage
        homeTo={
          user ? (needsEntityPicker(user) ? SELECT_ENTITY_PATH : userOrgPath(user)) : "/login"
        }
      />
    );
  }
  if (decision === "login" || requireSignIn) {
    return <LoginPage />;
  }
  return children;
}

function Guard({
  children,
  allowEntityPicker = false,
}: {
  children: ReactNode;
  allowEntityPicker?: boolean;
}) {
  const user = readUser();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (needsEntityPicker(user)) {
    if (allowEntityPicker) {
      return children;
    }
    return <Navigate to={SELECT_ENTITY_PATH} replace />;
  }
  const slug = orgSlugFromUser(user);
  if (!slug) {
    return <Navigate to="/login" replace />;
  }
  return children;
}
