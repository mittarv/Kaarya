import { AlertCircle, ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  acceptSession,
  clearGoogleRelayContext,
  completeGoogleLogin,
  completeRelayAuth,
  googleSignInFailureMessage,
  readGoogleRelayContext,
  readStoredOrganizationId,
  stashInstanceSession,
} from "../lib/auth";
import { godPath } from "../lib/paths";
import AuthScreen from "../ui/AuthScreen";
import TypingLoader from "../ui/TypingLoader";

export default function GoogleCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const exchanging = useRef(false);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);

  useEffect(() => {
    const googleError = params.get("error");
    const token = params.get("token");
    const code = params.get("code");
    const state = params.get("state");
    if (googleError) {
      setFailedMessage(googleSignInFailureMessage(googleError.replace(/_/g, " ")));
      return;
    }
    if (!token && (!code || !state)) {
      setFailedMessage(
        googleSignInFailureMessage("Google sign-in did not return a valid session code or token."),
      );
      return;
    }
    if (exchanging.current) {
      return;
    }
    exchanging.current = true;
    const relayContext = token ? (readGoogleRelayContext() ?? undefined) : undefined;
    if (token) clearGoogleRelayContext();
    const exchange = token
      ? completeRelayAuth(token, relayContext)
      : completeGoogleLogin(code!, state!);
    void exchange
      .then((body) => {
        const memberships = body.data.user.memberships ?? [];
        if (body.data.user.isPlatformSuperadmin && memberships.length === 0) {
          stashInstanceSession(body.data.token, body.data.user);
          window.location.assign(godPath("platform/overview"));
          return;
        }
        const preferredOrganizationId =
          body.data.organizationId || readStoredOrganizationId() || undefined;
        const dest = acceptSession(body.data.token, body.data.user, {
          preferredOrganizationId,
        });
        if (dest.startsWith("http://") || dest.startsWith("https://")) {
          window.location.assign(dest);
        } else {
          navigate(dest, { replace: true });
        }
      })
      .catch((err: unknown) => {
        exchanging.current = false;
        setFailedMessage(
          googleSignInFailureMessage(err instanceof Error ? err.message : "Google sign-in failed."),
        );
      });
  }, [navigate, params]);

  if (failedMessage) {
    return (
      <AuthScreen
        title={
          <>
            <span className="auth-hero-welcome">Welcome back to</span>
            <span className="auth-hero-brand">Kaarya</span>
          </>
        }
        subtitle={
          <>
            <span>Your people, processes, and productivity</span>
            <span>in one place.</span>
          </>
        }
      >
        <div className="google-failure-card-body" role="alert">
          <div className="google-failure-badge" aria-hidden="true">
            <AlertCircle size={20} strokeWidth={2} />
          </div>
          <h2 className="google-failure-title">Google sign-in failed</h2>
          <p className="google-failure-message">{failedMessage}</p>
          <button type="button" className="google-failure-back" onClick={() => navigate("/")}>
            <ArrowLeft size={16} strokeWidth={2} aria-hidden="true" />
            <span>Back to sign in</span>
          </button>
        </div>
      </AuthScreen>
    );
  }

  return (
    <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
      <TypingLoader decorative />
      <p>Finishing Google sign-in</p>
    </div>
  );
}
