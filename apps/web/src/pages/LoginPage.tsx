import { useCallback, useEffect, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  acceptSession,
  lookupAuthMethods,
  requestLoginOtp,
  startGoogleLogin,
  stashInstanceSession,
  verifyLoginOtp,
} from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { isPlausibleOrgSlug } from "../lib/org-slug-route";
import { godLoginPath, godPath, isReservedOrgSlug } from "../lib/paths";
import AuthMethodsLoading from "../ui/AuthMethodsLoading";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import { GoogleButton } from "../ui/AuthMethodFields";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_RE = /^\d{6}$/;

type Methods = {
  role: "instance" | "member";
  otp: boolean;
  password: boolean;
  organizationId?: string;
  google: boolean;
};

const handoffToGod = (email?: string) => {
  window.location.assign(godLoginPath(email));
};

const handoffToGodSession = (token: string, user: Parameters<typeof stashInstanceSession>[1]) => {
  stashInstanceSession(token, user);
  window.location.assign(godPath("platform/overview"));
};

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const orgFromQuery = searchParams.get("org")?.trim() ?? "";
  const { showError } = useAppSnackbar();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [methods, setMethods] = useState<Methods | null>(null);
  const [otpMeta, setOtpMeta] = useState<{ email: string; resendAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [now, setNow] = useState(Date.now());

  const reportError = useCallback(
    (message: string) => {
      setAuthError(message);
      showError(message);
    },
    [showError],
  );

  useEffect(() => {
    void applyPublicBranding();
  }, []);

  useEffect(() => {
    if (!otpMeta) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [otpMeta]);

  const sendOtp = useCallback(async (address: string) => {
    const result = await requestLoginOtp(address);
    setOtpMeta({
      email: result.data.email,
      resendAt: result.data.resendAt,
    });
    setCode("");
    setNow(Date.now());
    return true;
  }, []);

  const resolveMethods = useCallback(
    async (address: string) => {
      if (!EMAIL_RE.test(address.trim())) {
        reportError("Enter a valid email address.");
        return false;
      }
      setLookupBusy(true);
      setMethods(null);
      setOtpMeta(null);
      setCode("");
      const started = Date.now();
      try {
        const result = await lookupAuthMethods(address);
        if (result.data.role === "instance") {
          handoffToGod(address);
          return false;
        }
        setMethods(result.data);
        if (result.data.otp) {
          await sendOtp(address);
        }
        return true;
      } catch (err) {
        reportError(err instanceof Error ? err.message : "Could not look up sign-in methods.");
        return false;
      } finally {
        const minMs = 400;
        const wait = minMs - (Date.now() - started);
        if (wait > 0) {
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
        setLookupBusy(false);
      }
    },
    [reportError, sendOtp],
  );

  const onLookup = submitHandler(async () => {
    await resolveMethods(email);
  }, reportError);

  const onVerify = submitHandler(async () => {
    const result = await verifyLoginOtp(email, code);
    if (result.data.user.isPlatformSuperadmin) {
      handoffToGodSession(result.data.token, result.data.user);
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, reportError);

  const onResend = async () => {
    setBusy(true);
    setAuthError("");
    try {
      await sendOtp(email);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not send another code.");
    } finally {
      setBusy(false);
    }
  };

  const onGoogle = async () => {
    let organizationId = methods?.organizationId;
    if (!organizationId && EMAIL_RE.test(email.trim())) {
      setBusy(true);
      try {
        const result = await lookupAuthMethods(email);
        if (result.data.role === "instance") {
          handoffToGod(email);
          return;
        }
        setMethods(result.data);
        organizationId = result.data.organizationId;
      } catch (err) {
        reportError(err instanceof Error ? err.message : "Google sign-in could not start.");
        return;
      } finally {
        setBusy(false);
      }
    }
    if (!organizationId) {
      reportError("Enter your email and continue first.");
      return;
    }
    setBusy(true);
    try {
      const url = await startGoogleLogin(organizationId);
      window.location.href = url;
    } catch (err) {
      setBusy(false);
      reportError(err instanceof Error ? err.message : "Google sign-in could not start.");
    }
  };

  const methodsReady = Boolean(methods) && !lookupBusy;
  const showOtp = methodsReady && Boolean(methods?.otp);
  const showGoogle = methodsReady && Boolean(methods?.google);
  const resendAtMs = otpMeta ? new Date(otpMeta.resendAt).getTime() : 0;
  const resendWait = Math.max(0, Math.ceil((resendAtMs - now) / 1000));
  const canResend = showOtp && resendWait <= 0 && !busy && !lookupBusy;

  if (orgFromQuery && isPlausibleOrgSlug(orgFromQuery) && !isReservedOrgSlug(orgFromQuery)) {
    return <Navigate to={`/${orgFromQuery}`} replace />;
  }

  return (
    <AuthScreen title="Sign in" subtitle="Welcome back to Karya.">
      <form
        className="auth-screen-fields"
        onSubmit={
          showOtp ? onVerify : methods?.google ? (event) => event.preventDefault() : onLookup
        }
      >
        <label>
          <FieldLabel required>Email</FieldLabel>
          <input
            id="org-login-email"
            name="org-login-email"
            type="email"
            placeholder="name@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setMethods(null);
              setOtpMeta(null);
              setCode("");
              setAuthError("");
            }}
            required
            autoComplete="section-org username"
            disabled={lookupBusy}
          />
          {authError && !showOtp ? (
            <span className="field-error" role="alert">
              {authError}
            </span>
          ) : null}
        </label>

        {lookupBusy ? <AuthMethodsLoading label="Sending a sign-in code…" /> : null}

        {methodsReady ? (
          <div className="auth-methods-reveal">
            {showOtp ? (
              <label>
                <FieldLabel required>One-time code</FieldLabel>
                <input
                  id="org-login-otp"
                  name="org-login-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  className="otp-input"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setAuthError("");
                  }}
                  required
                  autoFocus
                  placeholder="6-digit code"
                />
                {authError ? (
                  <span className="field-error" role="alert">
                    {authError}
                  </span>
                ) : null}
                <span className="auth-inline-help">
                  {otpMeta
                    ? `We sent a code to ${otpMeta.email}. It expires in 10 minutes.`
                    : "Enter the 6-digit code from your email."}{" "}
                  <button
                    type="button"
                    className="auth-screen-link"
                    onClick={() => void onResend()}
                    disabled={!canResend}
                  >
                    {canResend
                      ? "Resend code"
                      : resendWait > 0
                        ? `Resend in ${resendWait}s`
                        : "Resend code"}
                  </button>
                </span>
              </label>
            ) : null}

            {methods?.google && !methods.otp ? (
              <p className="hint">This entity uses Google sign-in only.</p>
            ) : null}

            {showOtp ? (
              <Button type="submit" disabled={!OTP_RE.test(code) || busy}>
                Sign in
              </Button>
            ) : null}

            {showGoogle ? (
              <div className="auth-alt-methods">
                {showOtp ? (
                  <p className="auth-alt-methods-label">
                    <span>Other sign-in methods</span>
                  </p>
                ) : null}
                <GoogleButton onClick={() => void onGoogle()} busy={busy} />
              </div>
            ) : null}
          </div>
        ) : null}

        {!methodsReady && !lookupBusy ? (
          <Button type="submit" disabled={!email.trim()}>
            Continue
          </Button>
        ) : null}
      </form>
    </AuthScreen>
  );
}
