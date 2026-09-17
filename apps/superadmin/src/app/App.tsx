import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { getToken, loadMe, orgSlugFromUser, readUser, saveSession } from "@/lib/auth";
import { applyColorScheme, resetInstanceTheme } from "@/lib/colors";
import { orgPath } from "@/lib/paths";
import PlatformLayout from "@/modules/admin/PlatformLayout";
import EmailSettingsPage from "@/modules/email/EmailSettingsPage";
import AuthenticationSettingsPage from "@/modules/authentication/AuthenticationSettingsPage";
import CalendarSettingsPage from "@/modules/calendars/CalendarSettingsPage";
import DepartmentsSettingsPage from "@/modules/departments/DepartmentsSettingsPage";
import GeneralSettingsPage from "@/modules/general/GeneralSettingsPage";
import OrganizationsPage from "@/modules/organizations/OrganizationsPage";
import IntroPage from "@/pages/IntroPage";
import LoginPage from "@/pages/LoginPage";
import NotFoundPage from "@/pages/NotFoundPage";
import SetupPage from "@/pages/SetupPage";
import TypingLoader from "@/ui/TypingLoader";

// Reset before the first React paint as this host can also serve a themed
// organization workspace during local development.
resetInstanceTheme();

const PLATFORM_HOME = "/platform/overview";

export default function App() {
  const [ready, setReady] = useState(false);
  const [setupDone, setSetupDone] = useState(true);

  useEffect(() => {
    const boot = async () => {
      // The instance app must never briefly inherit an organization colour scheme
      // left on the shared domain by the workspace app.
      resetInstanceTheme();
      try {
        const status = await fetch("/api/setup/status").then((res) => res.json());
        setSetupDone(Boolean(status.data?.completed));
        const token = getToken();
        if (token) {
          const me = await loadMe();
          if (me) {
            saveSession(token, me);
            if (me.isPlatformSuperadmin) {
              resetInstanceTheme();
            } else {
              applyColorScheme(me.colorScheme);
            }
          }
        }
      } catch {
        setSetupDone(false);
      } finally {
        setReady(true);
      }
    };
    void boot();
  }, []);

  if (!ready) {
    return (
      <div className="boot-screen" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Loading Mitt Arv Superadmin…</p>
      </div>
    );
  }

  const sessionUser = readUser();
  const isSuperadmin = Boolean(sessionUser?.isPlatformSuperadmin);

  return (
    <BrowserRouter basename="/god">
      <Routes>
        {/* Public landing — always the intro marketing screen */}
        <Route path="/" element={<IntroPage setupDone={setupDone} isSuperadmin={isSuperadmin} />} />
        <Route
          path="/setup"
          element={
            isSuperadmin ? (
              <Navigate to={PLATFORM_HOME} replace />
            ) : setupDone ? (
              <Navigate to="/login" replace />
            ) : (
              <SetupPage setupComplete={setupDone} />
            )
          }
        />
        <Route
          path="/login"
          element={isSuperadmin ? <Navigate to={PLATFORM_HOME} replace /> : <LoginPage />}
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
          <Route path="overview" element={<GeneralSettingsPage />} />
          <Route path="general" element={<Navigate to="overview" replace />} />
          <Route path="email" element={<EmailSettingsPage />} />
          <Route path="authentication" element={<AuthenticationSettingsPage />} />
          <Route path="calendars" element={<CalendarSettingsPage />} />
          <Route path="departments" element={<DepartmentsSettingsPage />} />
          <Route path="organizations" element={<OrganizationsPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage homeTo="/" />} />
      </Routes>
    </BrowserRouter>
  );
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
  return children;
}
