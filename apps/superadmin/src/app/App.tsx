import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { SESSION_EXPIRED_EVENT } from "@/lib/api";
import { getToken, loadMe, logout, orgSlugFromUser, readUser, saveSession } from "@/lib/auth";
import { needsOrganizationName } from "@/lib/organization-name";
import { applyColorScheme } from "@/lib/colors";
import { applyPublicBranding } from "@/lib/branding";
import { orgPath } from "@/lib/paths";
import PlatformLayout from "@/modules/admin/PlatformLayout";
import EmailSettingsPage from "@/modules/email/EmailSettingsPage";
import BillablesSettingsPage from "@/pages/BillablesSettingsPage";
import AuthenticationSettingsPage from "@/modules/authentication/AuthenticationSettingsPage";
import CalendarSettingsPage from "@/modules/calendars/CalendarSettingsPage";
import HandbookPoliciesPage from "@/modules/policies/HandbookPoliciesPage";
import BrandingSettingsPage from "@/modules/branding/BrandingSettingsPage";
import EntityStructurePage from "@/modules/structure/EntityStructurePage";
import PlatformOverviewPage from "@/modules/admin/PlatformOverviewPage";
import OrganizationsPage from "@/modules/organizations/OrganizationsPage";
import UamPage from "@/modules/uam/UamPage";
import LoginPage from "@/pages/LoginPage";
import NotFoundPage from "@/pages/NotFoundPage";
import OrganizationNamePage from "@/pages/OrganizationNamePage";
import ServerUnavailablePage from "@/pages/ServerUnavailablePage";
import SetupPage from "@/pages/SetupPage";
import GoogleCallbackPage from "@/pages/GoogleCallbackPage";
import BillablesCallbackPage from "@/pages/BillablesCallbackPage";
import AuthCompletePage from "@/pages/AuthCompletePage";
import TypingLoader from "@/ui/TypingLoader";

const firstPanelPath = () => {
  const user = readUser();
  if (needsOrganizationName(user)) return "/organization";
  return "/platform/overview";
};

export default function App() {
  const [ready, setReady] = useState(false);
  const [setupDone, setSetupDone] = useState(true);
  const [serverReady, setServerReady] = useState(true);
  const [, setAuthTick] = useState(0);

  useEffect(() => {
    const onAuthChange = () => setAuthTick((value) => value + 1);
    window.addEventListener("hrms-auth-change", onAuthChange);
    window.addEventListener(SESSION_EXPIRED_EVENT, logout);
    const boot = async () => {
      try {
        const statusPromise = fetch("/api/setup/status", {
          signal: AbortSignal.timeout(8_000),
        })
          .then((res) => res.json())
          .catch(() => null);
        const token = getToken();
        const mePromise = token ? loadMe() : Promise.resolve(null);
        const status = await statusPromise;
        setServerReady(Boolean(status?.data));
        /* A failed status call is not first-run, so keep the last known setup state. */
        if (status?.data) setSetupDone(Boolean(status.data.completed));
        await applyPublicBranding(status?.data?.colorScheme ?? null);
        const me = await mePromise;
        if (token && me) {
          saveSession(token, me);
          applyColorScheme(status?.data?.colorScheme ?? me.colorScheme);
        }
      } catch {
        /* A failed session check leaves the visitor signed out. */
      } finally {
        setReady(true);
      }
    };
    void boot();
    return () => {
      window.removeEventListener("hrms-auth-change", onAuthChange);
      window.removeEventListener(SESSION_EXPIRED_EVENT, logout);
    };
  }, []);

  if (!ready) {
    return (
      <div
        className="boot-screen"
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
        <p>Loading Kaarya Superadmin…</p>
      </div>
    );
  }
  // test comment
  const sessionUser = readUser();
  const isSuperadmin = Boolean(sessionUser?.isPlatformSuperadmin);

  if (!serverReady && !sessionUser) return <ServerUnavailablePage />;

  return (
    <BrowserRouter basename="/superadmin">
      <Routes>
        <Route path="/integrations/billables/callback" element={<BillablesCallbackPage />} />
        <Route
          path="/"
          element={
            isSuperadmin ? (
              <Navigate to={firstPanelPath()} replace />
            ) : setupDone ? (
              <Navigate to="/login" replace />
            ) : (
              <SetupPage />
            )
          }
        />
        <Route
          path="/setup"
          element={
            isSuperadmin ? (
              <Navigate to={firstPanelPath()} replace />
            ) : setupDone ? (
              <Navigate to="/login" replace />
            ) : (
              <SetupPage />
            )
          }
        />
        <Route
          path="/login"
          element={
            isSuperadmin ? (
              <Navigate to={firstPanelPath()} replace />
            ) : setupDone ? (
              <LoginPage />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route path="/login/google/callback" element={<GoogleCallbackPage />} />
        <Route path="/auth/complete" element={<AuthCompletePage setupDone={setupDone} />} />
        <Route
          path="/organization"
          element={
            !sessionUser ? (
              <Navigate to={setupDone ? "/login" : "/"} replace />
            ) : needsOrganizationName(sessionUser) ? (
              <OrganizationNamePage />
            ) : (
              <Navigate to={firstPanelPath()} replace />
            )
          }
        />
        <Route
          path="/platform"
          element={
            <Guard setupDone={setupDone}>
              <PlatformLayout />
            </Guard>
          }
        >
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<PanelRoute panel="overview" />} />
          <Route path="general" element={<Navigate to="overview" replace />} />
          <Route path="email" element={<PanelRoute panel="email" />} />
          <Route path="billables" element={<PanelRoute panel="billables" />} />
          <Route path="authentication" element={<PanelRoute panel="authentication" />} />
          <Route path="branding" element={<PanelRoute panel="branding" />} />
          <Route path="calendars" element={<PanelRoute panel="calendars" />} />
          <Route path="policies" element={<PanelRoute panel="policies" />} />
          <Route path="departments" element={<PanelRoute panel="departments" />} />
          <Route path="organizations" element={<PanelRoute panel="organizations" />} />
          <Route path="uam" element={<PanelRoute panel="uam" />} />
        </Route>
        <Route path="*" element={<NotFoundPage homeTo="/" />} />
      </Routes>
    </BrowserRouter>
  );
}

function PanelRoute({
  panel,
}: {
  panel:
    | "overview"
    | "email"
    | "authentication"
    | "billables"
    | "branding"
    | "calendars"
    | "policies"
    | "departments"
    | "organizations"
    | "uam";
}) {
  const user = readUser();
  const allowed =
    user?.isInstanceOwner ||
    user?.instancePanels?.includes(panel === "billables" ? "organizations" : panel);
  if (!allowed) {
    const fallback = firstPanelPath();
    const current = `/platform/${panel}`;
    if (fallback === current) {
      return <p className="hint">You do not have access to this panel.</p>;
    }
    return <Navigate to={fallback} replace />;
  }
  if (panel === "overview") return <PlatformOverviewPage />;
  if (panel === "email") return <EmailSettingsPage />;
  if (panel === "billables") return <BillablesSettingsPage />;
  if (panel === "authentication") return <AuthenticationSettingsPage />;
  if (panel === "branding") return <BrandingSettingsPage />;
  if (panel === "calendars") return <CalendarSettingsPage />;
  if (panel === "policies") return <HandbookPoliciesPage />;
  if (panel === "departments") return <EntityStructurePage />;
  if (panel === "organizations") return <OrganizationsPage />;
  return <UamPage />;
}

function Guard({ children, setupDone }: { children: ReactNode; setupDone: boolean }) {
  const user = readUser();
  if (!user) {
    return <Navigate to={setupDone ? "/login" : "/"} replace />;
  }
  if (!user.isPlatformSuperadmin) {
    const slug = orgSlugFromUser(user);
    window.location.href = slug ? orgPath(slug) : "/";
    return <p className="hint">Entity workspaces live under your entity URL…</p>;
  }
  if (needsOrganizationName(user)) {
    return <Navigate to="/organization" replace />;
  }
  return children;
}
