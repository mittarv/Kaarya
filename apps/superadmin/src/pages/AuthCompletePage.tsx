import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  acceptSession,
  completeInstanceGoogleLogin,
  completeRelayAuth,
  getToken,
  readUser,
  superadminGoogleFailureMessage,
  type User,
} from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import AuthScreen from "../ui/AuthScreen";
import TypingLoader from "../ui/TypingLoader";

const exchangeGateKey = (parts: string[]) => `hrms.orgAdminAuth:${parts.join(":")}`;

type ExchangedSession = { token: string; user: User };

const exchangeInflight = new Map<string, Promise<ExchangedSession>>();

/**
 * Google returns once, and React may run this effect twice. Share one exchange
 * so the second run still continues to the organization-name step.
 */
const exchangeOnce = (key: string, run: () => Promise<ExchangedSession>) => {
  const existing = exchangeInflight.get(key);
  if (existing) return existing;
  if (sessionStorage.getItem(key) === "done") {
    const token = getToken();
    const user = readUser();
    if (token && user) return Promise.resolve({ token, user });
  }
  const promise = run()
    .then((session) => {
      sessionStorage.setItem(key, "done");
      return session;
    })
    .catch((err: unknown) => {
      exchangeInflight.delete(key);
      sessionStorage.removeItem(key);
      throw err;
    });
  exchangeInflight.set(key, promise);
  return promise;
};

export default function AuthCompletePage({ setupDone = true }: { setupDone?: boolean }) {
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

    let active = true;
    const run = async () => {
      try {
        const session = token
          ? await exchangeOnce(exchangeGateKey(["relay", token]), async () => {
              const body = await completeRelayAuth(token);
              return body.data;
            })
          : code && state
            ? await exchangeOnce(exchangeGateKey(["own", code, state]), async () => {
                const body = await completeInstanceGoogleLogin(code, state);
                return body.data;
              })
            : null;
        if (!session) {
          if (active) setFailedMessage("Google sign-in did not return a token.");
          return;
        }
        const dest = acceptSession(session.token, session.user);
        if (
          dest.startsWith("http://") ||
          dest.startsWith("https://") ||
          !session.user.isPlatformSuperadmin
        ) {
          window.location.assign(dest);
        } else {
          navigate(dest, { replace: true });
        }
      } catch (err: unknown) {
        if (!active) return;
        setFailedMessage(err instanceof Error ? err.message : "Google sign-in failed.");
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [navigate, params]);

  if (failedMessage) {
    const errorCopy = superadminGoogleFailureMessage(failedMessage, setupDone);
    return (
      <AuthScreen
        title={
          <>
            <span className="auth-hero-welcome">Manage your</span>
            <span className="auth-hero-brand">Kaarya platform</span>
          </>
        }
      >
        <div className="google-failure-card-body" role="alert">
          <div className="google-failure-badge" aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h2 className="google-failure-title">Google sign-in failed</h2>
          <p className="google-failure-message">{errorCopy}</p>
          <button
            type="button"
            className="google-failure-back"
            onClick={() => navigate("/login", { replace: true })}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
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
