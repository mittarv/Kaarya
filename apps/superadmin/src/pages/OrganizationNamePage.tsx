import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { homePath, readUser, refreshSession } from "../lib/auth";
import { isPlaceholderOrganizationName } from "../lib/organization-name";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import Snackbar from "../ui/Snackbar";

export default function OrganizationNamePage() {
  const navigate = useNavigate();
  const { snackbar, showError, clear } = useSnackbar();
  const [organizationName, setOrganizationName] = useState("");
  const [busy, setBusy] = useState(false);
  const nameReady = organizationName.trim().length >= 2;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!nameReady || busy) return;
    if (isPlaceholderOrganizationName(organizationName)) {
      showError("Enter the name of this organization.");
      return;
    }
    setBusy(true);
    clear();
    try {
      await api("/api/platform/branding", {
        method: "PATCH",
        body: JSON.stringify({ organizationName: organizationName.trim() }),
      });
      const me = await refreshSession();
      const user = me ?? readUser();
      if (!user) {
        navigate("/login", { replace: true });
        return;
      }
      navigate(homePath(user), { replace: true });
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save the organization name.");
      setBusy(false);
    }
  };

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Name your organization"
        subtitle="Google sign-in is complete. This name is shown across Organization Superadmin."
        productLabel="Organization Admin"
      >
        <form className="auth-screen-fields" onSubmit={(event) => void onSubmit(event)}>
          <label className="auth-field">
            <span>Organization name</span>
            <input
              type="text"
              value={organizationName}
              onChange={(event) => setOrganizationName(event.target.value)}
              placeholder="Acme Corp"
              autoComplete="organization"
              required
              minLength={2}
              maxLength={100}
              disabled={busy}
            />
          </label>
          <Button type="submit" disabled={!nameReady || busy}>
            {busy ? "Saving…" : "Continue"}
          </Button>
        </form>
      </AuthScreen>
    </>
  );
}
