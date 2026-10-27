import { useEffect, useState, type FormEvent } from "react";
import { Outlet } from "react-router-dom";
import { api } from "../../lib/api";
import { readUser, refreshSession } from "../../lib/auth";
import { isPlaceholderOrganizationName, needsOrganizationName } from "../../lib/organization-name";
import { useSnackbar } from "../../lib/useSnackbar";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";
import Snackbar from "../../ui/Snackbar";
import TypingLoader from "../../ui/TypingLoader";
import InstanceAdminShell from "./InstanceAdminShell";
import { PlatformProvider, usePlatform } from "./PlatformContext";

function PlatformOutlet() {
  const { notice, error, setNotice, setError, loading } = usePlatform();
  const { snackbar, showSuccess, showError } = useSnackbar();

  const [orgNameModalOpen, setOrgNameModalOpen] = useState(() => needsOrganizationName(readUser()));
  const [newOrgName, setNewOrgName] = useState("");
  const [savingOrgName, setSavingOrgName] = useState(false);
  const [orgNameError, setOrgNameError] = useState("");

  useEffect(() => {
    if (needsOrganizationName(readUser())) {
      setOrgNameModalOpen(true);
    }
  }, []);

  const handleSaveOrgName = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newOrgName.trim();
    if (trimmed.length < 2 || isPlaceholderOrganizationName(trimmed)) {
      setOrgNameError("Please enter a valid organization name (at least 2 characters).");
      return;
    }
    setSavingOrgName(true);
    setOrgNameError("");
    try {
      await api("/api/platform/branding", {
        method: "PATCH",
        body: JSON.stringify({ organizationName: trimmed }),
      });
      await refreshSession();
      setOrgNameModalOpen(false);
      showSuccess("Organization name updated.");
    } catch (err) {
      setOrgNameError(err instanceof Error ? err.message : "Could not save organization name.");
    } finally {
      setSavingOrgName(false);
    }
  };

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
        <p>Loading organization settings…</p>
      </div>
    );
  }

  return (
    <InstanceAdminShell>
      <Outlet />
      {orgNameModalOpen ? (
        <AdminModal
          title="Name your organization"
          subtitle="Google sign-in is complete. Please provide your organization name to configure your workspace."
          size="md"
          onClose={() => {
            // Organization name is required after Google login
          }}
        >
          <form onSubmit={handleSaveOrgName} className="admin-modal-form">
            <label className="admin-field">
              <span>Organization name</span>
              <input
                type="text"
                required
                minLength={2}
                value={newOrgName}
                onChange={(e) => {
                  setNewOrgName(e.target.value);
                  setOrgNameError("");
                }}
                placeholder="e.g. Acme Corp"
                autoFocus
              />
            </label>
            {orgNameError ? (
              <p
                className="form-error"
                style={{ color: "var(--danger-text, #ef4444)", margin: "0.25rem 0 0" }}
              >
                {orgNameError}
              </p>
            ) : null}
            <div className="admin-form-actions">
              <Button
                type="submit"
                className="admin-btn-primary"
                disabled={savingOrgName || newOrgName.trim().length < 2}
              >
                {savingOrgName ? "Saving…" : "Save Organization Name"}
              </Button>
            </div>
          </form>
        </AdminModal>
      ) : null}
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
