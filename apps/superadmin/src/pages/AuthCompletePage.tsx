import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  acceptSession,
  completeInstanceGoogleLogin,
  completeRelayAuth,
  startInstanceGoogleLogin,
} from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import TypingLoader from "../ui/TypingLoader";

const exchangeGateKey = (parts: string[]) => `hrms.orgAdminAuth:${parts.join(":")}`;

const friendlyFailure = (raw: string) => {
  const message = raw.trim() || "Google sign-in failed.";
  const lower = message.toLowerCase();
  if (
    lower.includes("isn't a recognized admin") ||
    lower.includes("not a recognized admin") ||
    lower.includes("not allowed to manage")
  ) {
    return {
      title: "This Google account can’t access Superadmin",
      subtitle:
        "You’re signed in with Google, but this account isn’t an organization administrator for this install. Ask an existing admin to invite you, or use the Google account that was set up for this platform.",
      detail: message,
    };
  }
  if (
    lower.includes("already been used") ||
    lower.includes("expired") ||
    lower.includes("relay token")
  ) {
    return {
      title: "Sign-in link expired",
      subtitle:
        "That Google sign-in token is no longer valid. Start again from the sign-in page — links only work once and expire quickly.",
      detail: message,
    };
  }
  if (
    lower.includes("did not return a token") ||
    lower.includes("token is required") ||
    lower.includes("did not return a code")
  ) {
    return {
      title: "Google sign-in didn’t finish",
      subtitle:
        "No sign-in token came back from Google. Go back and try Sign in with Google again.",
      detail: message,
    };
  }
  return {
    title: "Google sign-in failed",
    subtitle:
      "We couldn’t complete organization admin sign-in with that Google account. You can try again, or contact whoever runs this install.",
    detail: message,
  };
};

export default function AuthCompletePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [failedMessage, setFailedMessage] = useState<string | null>(null);

  useEffect(() => {
    void applyPublicBranding();
  }, []);

  useEffect(() => {
    const googleError = params.get("error");
    const token = params.get("token");
    const code = params.get("code");
    const state = params.get("state");

    if (googleError) {
      setFailedMessage(googleError.replace(/_/g, " "));
      return;
    }

    const run = async () => {
      if (token) {
        const gate = exchangeGateKey(["relay", token]);
        if (sessionStorage.getItem(gate)) {
          return;
        }
        sessionStorage.setItem(gate, "pending");
        try {
          const body = await completeRelayAuth(token);
          sessionStorage.setItem(gate, "done");
          navigate(acceptSession(body.data.token, body.data.user), { replace: true });
        } catch (err: unknown) {
          sessionStorage.removeItem(gate);
          setFailedMessage(err instanceof Error ? err.message : "Google sign-in failed.");
        }
        return;
      }

      if (code && state) {
        const gate = exchangeGateKey(["own", code, state]);
        if (sessionStorage.getItem(gate)) {
          return;
        }
        sessionStorage.setItem(gate, "pending");
        try {
          const body = await completeInstanceGoogleLogin(code, state);
          sessionStorage.setItem(gate, "done");
          navigate(acceptSession(body.data.token, body.data.user), { replace: true });
        } catch (err: unknown) {
          sessionStorage.removeItem(gate);
          setFailedMessage(err instanceof Error ? err.message : "Google sign-in failed.");
        }
        return;
      }

      setFailedMessage("Google sign-in did not return a token.");
    };

    void run();
  }, [navigate, params]);

  const onRetryRelay = async () => {
    try {
      const url = await startInstanceGoogleLogin({ fallbackRelay: true });
      window.location.assign(url);
    } catch {
      navigate("/login", { replace: true });
    }
  };

  if (failedMessage) {
    const copy = friendlyFailure(failedMessage);
    return (
      <AuthScreen title={copy.title} subtitle={copy.subtitle} productLabel="Organization Admin">
        <div className="auth-screen-fields auth-complete-failure">
          <p className="auth-screen-hint auth-complete-detail" role="status">
            {copy.detail}
          </p>
          <div
            style={{
              display: "flex",
              gap: "8px",
              justifyContent: "center",
              flexWrap: "wrap",
              marginTop: "12px",
            }}
          >
            <Button type="button" onClick={() => void onRetryRelay()}>
              Sign in with Shared Relay
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => navigate("/login", { replace: true })}
            >
              Back to sign in
            </Button>
          </div>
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
