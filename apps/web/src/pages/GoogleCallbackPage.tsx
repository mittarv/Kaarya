import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  acceptSession,
  completeGoogleLogin,
  readStoredOrganizationId,
  stashInstanceSession,
} from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { godPath } from "../lib/paths";
import TypingLoader from "../ui/TypingLoader";

export default function GoogleCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { showError } = useAppSnackbar();
  const exchanging = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const googleError = params.get("error");
    const code = params.get("code");
    const state = params.get("state");
    if (googleError) {
      setFailed(true);
      showError(googleError.replace(/_/g, " "));
      return;
    }
    if (!code || !state) {
      setFailed(true);
      showError("Google sign-in did not return a code.");
      return;
    }
    if (exchanging.current) {
      return;
    }
    exchanging.current = true;
    void completeGoogleLogin(code, state)
      .then((body) => {
        const memberships = body.data.user.memberships ?? [];
        if (body.data.user.isPlatformSuperadmin && memberships.length === 0) {
          stashInstanceSession(body.data.token, body.data.user);
          window.location.assign(godPath("platform/overview"));
          return;
        }
        const preferredOrganizationId =
          body.data.organizationId || readStoredOrganizationId() || undefined;
        navigate(
          acceptSession(body.data.token, body.data.user, {
            preferredOrganizationId,
          }),
          { replace: true },
        );
      })
      .catch((err: unknown) => {
        exchanging.current = false;
        setFailed(true);
        showError(err instanceof Error ? err.message : "Google sign-in failed.");
      });
  }, [navigate, params, showError]);

  return (
    <div
      className={`boot-screen ${failed ? "" : "is-loading"}`.trim()}
      {...(failed ? {} : { role: "status", "aria-live": "polite", "aria-busy": true })}
    >
      {failed ? null : <TypingLoader decorative />}
      <p>{failed ? "Google sign-in failed" : "Finishing Google sign-in"}</p>
      {failed ? (
        <button type="button" className="text-btn" onClick={() => navigate("/")}>
          Back to sign in
        </button>
      ) : null}
    </div>
  );
}
