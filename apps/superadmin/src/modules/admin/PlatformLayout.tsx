import { useEffect } from "react";
import { Outlet } from "react-router-dom";
import { useSnackbar } from "../../lib/useSnackbar";
import Snackbar from "../../ui/Snackbar";
import TypingLoader from "../../ui/TypingLoader";
import InstanceAdminShell from "./InstanceAdminShell";
import { PlatformProvider, usePlatform } from "./PlatformContext";

function PlatformOutlet() {
  const { notice, error, setNotice, setError, loading } = usePlatform();
  const { snackbar, showSuccess, showError } = useSnackbar();

  useEffect(() => {
    if (!notice) return;
    showSuccess(notice);
    setNotice("");
  }, [notice, showSuccess, setNotice]);

  useEffect(() => {
    if (!error) return;
    showError(error);
    setError("");
  }, [error, showError, setError]);

  if (loading) {
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Loading organization settings…</p>
      </div>
    );
  }

  return (
    <InstanceAdminShell>
      <Outlet />
      <Snackbar message={snackbar} />
    </InstanceAdminShell>
  );
}

export default function PlatformLayout() {
  return (
    <PlatformProvider>
      <PlatformOutlet />
    </PlatformProvider>
  );
}
