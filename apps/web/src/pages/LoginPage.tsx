import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  acceptSession,
  lookupAuthMethods,
  requestLoginOtp,
  startGoogleLogin,
  stashInstanceSession,
  takeSignInNotice,
  verifyLoginOtp,
  type AuthMethodsOrganization,
} from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { isPlausibleOrgSlug } from "../lib/org-slug-route";
import { godLoginPath, godPath, isReservedOrgSlug } from "../lib/paths";
import AuthMethodsLoading from "../ui/AuthMethodsLoading";
import AuthScreen from "../ui/AuthScreen";
import { Mail, ArrowLeft } from "lucide-react";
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
  organizationName?: string;
  googleClientId?: string | null;
  google: boolean;
  multiEntity?: boolean;
  organizations?: AuthMethodsOrganization[];
};

const handoffToGod = (email?: string) => {
  window.location.assign(godLoginPath(email));
};

const handoffToGodSession = (token: string, user: Parameters<typeof stashInstanceSession>[1]) => {
  stashInstanceSession(token, user);
  window.location.assign(godPath("platform/overview"));
};

const roleLabel = (roleSlug: string) => (roleSlug === "org_admin" ? "Administrator" : "Employee");

const organizationsFromMethods = (data: Methods): AuthMethodsOrganization[] => {
  if (data.organizations?.length) {
    return data.organizations;
  }
  if (data.organizationId) {
    return [
      {
        id: data.organizationId,
        name: data.organizationName || "Entity",
        slug: "",
        roleSlug: "member",
        googleLoginEnabled: data.google,
        googleClientId: data.googleClientId ?? null,
      },
    ];
  }
  return [];
};

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const orgFromQuery = searchParams.get("org")?.trim() ?? "";
  const { showError } = useAppSnackbar();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([null, null, null, null, null, null]);
  const [methods, setMethods] = useState<Methods | null>(null);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState<string | null>(null);
  const [otpMeta, setOtpMeta] = useState<{ email: string; resendAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [authError, setAuthError] = useState("");
  const [now, setNow] = useState(Date.now());
  const autoSubmittedCode = useRef<string | null>(null);

  const reportError = useCallback(
    (message: string) => {
      setAuthError(message);
      showError(message);
    },
    [showError],
  );

  useEffect(() => {
    void applyPublicBranding();
    const notice = takeSignInNotice();
    if (notice) setAuthError(notice);
  }, []);

  useEffect(() => {
    if (!otpMeta) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [otpMeta]);
  const organizations = useMemo(
    () => (methods ? organizationsFromMethods(methods) : []),
    [methods],
  );
  const sortedOrganizations = useMemo(
    () =>
      [...organizations].toSorted((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      ),
    [organizations],
  );
  const googleOrganizations = useMemo(
    () => organizations.filter((row) => row.googleLoginEnabled),
    [organizations],
  );
  // When Google SSO is available for multiple entities, pick the employer first.
  // OTP-only multi-entity still picks after verify (SelectEntityPage).
  const needsEntityPick =
    Boolean(methods?.google) && googleOrganizations.length > 1 && !selectedOrganizationId;
  const selectedOrganization =
    organizations.find((row) => row.id === selectedOrganizationId) ??
    (organizations.length === 1 ? organizations[0] : null);

  const sendOtp = useCallback(async (address: string) => {
    setSendingOtp(true);
    try {
      const result = await requestLoginOtp(address);
      setOtpMeta({
        email: result.data.email,
        resendAt: result.data.resendAt,
      });
      setCode("");
      setNow(Date.now());
      return true;
    } finally {
      setSendingOtp(false);
    }
  }, []);

  const onBack = useCallback(() => {
    if (otpMeta && Boolean(methods?.google)) {
      setOtpMeta(null);
      setCode("");
      setAuthError("");
      return;
    }
    if (selectedOrganizationId && googleOrganizations.length > 1) {
      setSelectedOrganizationId(null);
      setOtpMeta(null);
      setCode("");
      setAuthError("");
      return;
    }
    setOtpMeta(null);
    setMethods(null);
    setSelectedOrganizationId(null);
    setCode("");
    setAuthError("");
  }, [googleOrganizations.length, methods?.google, otpMeta, selectedOrganizationId]);

  const onLookup = submitHandler(async () => {
    const trimmed = email.trim();
    if (!EMAIL_RE.test(trimmed)) {
      reportError("Enter a valid email address.");
      return;
    }
    setLookupBusy(true);
    setAuthError("");
    setMethods(null);
    setSelectedOrganizationId(null);
    setOtpMeta(null);
    setCode("");
    try {
      const result = await lookupAuthMethods(trimmed);
      if (result.data.role === "instance") {
        handoffToGod(trimmed);
        return;
      }
      setMethods(result.data);
      const orgs = organizationsFromMethods(result.data);
      const googleOrgs = orgs.filter((row) => row.googleLoginEnabled);

      // When account has Google SSO, land on choose-method view
      if (result.data.google && googleOrgs.length >= 1) {
        if (orgs.length === 1 && orgs[0]) {
          setSelectedOrganizationId(orgs[0].id);
        }
        return;
      }

      // When multi-entity OTP only, send OTP immediately
      if (result.data.multiEntity && result.data.otp) {
        await sendOtp(trimmed);
        return;
      }

      // When single entity OTP only, send OTP immediately
      if (result.data.otp) {
        if (orgs[0]) {
          setSelectedOrganizationId(orgs[0].id);
        }
        await sendOtp(trimmed);
        return;
      }
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not look up sign-in methods.");
    } finally {
      setLookupBusy(false);
    }
  }, reportError);

  const onPickEntity = async (organizationId: string) => {
    if (!methods || busy || sendingOtp) return;
    setAuthError("");
    setBusy(true);
    try {
      setSelectedOrganizationId(organizationId);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not continue with that entity.");
      setSelectedOrganizationId(null);
    } finally {
      setBusy(false);
    }
  };

  const onRequestOtp = async () => {
    if (!methods?.otp || busy || sendingOtp || otpMeta) return;
    setBusy(true);
    setAuthError("");
    try {
      await sendOtp(email);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not send a sign-in code.");
    } finally {
      setBusy(false);
    }
  };

  const runVerify = useCallback(async () => {
    const result = await verifyLoginOtp(email, code);
    const memberships = result.data.user.memberships ?? [];
    // Entity login stays in the entity app when this email has org memberships.
    // Only platform-only accounts hand off to superadmin.
    if (result.data.user.isPlatformSuperadmin && memberships.length === 0) {
      handoffToGodSession(result.data.token, result.data.user);
      return;
    }
    // Multi-entity OTP always picks after verify — the Google org list is incomplete
    // (OTP-only memberships are withheld until the code succeeds).
    navigate(
      acceptSession(result.data.token, result.data.user, {
        preferredOrganizationId: methods?.multiEntity
          ? undefined
          : (selectedOrganizationId ?? undefined),
      }),
    );
  }, [code, email, methods?.multiEntity, navigate, selectedOrganizationId]);

  const onVerify = submitHandler(async () => {
    await runVerify();
  }, reportError);

  useEffect(() => {
    if (!OTP_RE.test(code) || busy || lookupBusy || sendingOtp || !otpMeta) {
      return;
    }
    if (autoSubmittedCode.current === code) {
      return;
    }
    autoSubmittedCode.current = code;
    setBusy(true);
    setAuthError("");
    void runVerify()
      .catch((err: unknown) => {
        reportError(err instanceof Error ? err.message : "Could not verify the code.");
      })
      .finally(() => setBusy(false));
  }, [busy, code, lookupBusy, otpMeta, reportError, runVerify, sendingOtp]);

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
    const organizationId =
      selectedOrganization?.id ??
      methods?.organizations?.find((row) => row.googleLoginEnabled)?.id ??
      methods?.organizationId;
    if (!organizationId && EMAIL_RE.test(email.trim())) {
      setBusy(true);
      try {
        const result = await lookupAuthMethods(email);
        if (result.data.role === "instance") {
          handoffToGod(email);
          return;
        }
        setMethods(result.data);
        const orgs = organizationsFromMethods(result.data);
        if (orgs.length > 1 && !selectedOrganizationId) {
          reportError("Choose an entity first.");
          return;
        }
        const nextId = selectedOrganizationId ?? orgs[0]?.id;
        if (!nextId) {
          reportError("Enter your email and continue first.");
          return;
        }
        setSelectedOrganizationId(nextId);
        const url = await startGoogleLogin(nextId);
        window.location.href = url;
        return;
      } catch (err) {
        reportError(err instanceof Error ? err.message : "Google sign-in could not start.");
        return;
      } finally {
        setBusy(false);
      }
    }
    if (!organizationId) {
      reportError(
        needsEntityPick ? "Choose an entity first." : "Enter your email and continue first.",
      );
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
  const showEntityPicker = methodsReady && needsEntityPick;
  const isCodeStep = Boolean(otpMeta);
  const isChooseStep = !isCodeStep && Boolean(methods?.google) && !needsEntityPick && !lookupBusy;
  const isEmailStep = !isCodeStep && !isChooseStep && !showEntityPicker;

  const resendAtMs = otpMeta ? new Date(otpMeta.resendAt).getTime() : 0;
  const resendWait = Math.max(0, Math.ceil((resendAtMs - now) / 1000));
  const canResend = isCodeStep && resendWait <= 0 && !busy && !lookupBusy && !sendingOtp;

  if (orgFromQuery && isPlausibleOrgSlug(orgFromQuery) && !isReservedOrgSlug(orgFromQuery)) {
    return <Navigate to={`/${orgFromQuery}`} replace />;
  }

  return (
    <AuthScreen
      title={
        showEntityPicker ? (
          "Choose an entity"
        ) : (
          <>
            <span className="auth-hero-welcome">Welcome back to</span>
            <span className="auth-hero-brand">Kaarya</span>
          </>
        )
      }
      subtitle={
        showEntityPicker ? (
          "This email is linked to more than one company. Pick where you want to continue."
        ) : (
          <>
            <span>Your people, processes, and productivity</span>
            <span>in one place.</span>
          </>
        )
      }
    >
      <form
        className="auth-screen-fields"
        onSubmit={
          isCodeStep ? onVerify : isChooseStep ? (event) => event.preventDefault() : onLookup
        }
      >
        {isEmailStep ? (
          <>
            <div className="auth-card-header">
              <h2 className="auth-card-title">Sign in to Kaarya</h2>
              <p className="auth-card-subtitle">Access your HRMS account</p>
            </div>

            <label>
              <FieldLabel required>Email</FieldLabel>
              <div className="auth-input-wrapper">
                <Mail className="auth-input-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <input
                  id="org-login-email"
                  name="email"
                  type="email"
                  placeholder="Enter your email address"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setAuthError("");
                  }}
                  required
                  autoComplete="email"
                  disabled={lookupBusy || sendingOtp}
                  className="auth-input-field"
                />
              </div>
              {authError ? (
                <span className="field-error" role="alert">
                  {authError}
                </span>
              ) : null}
            </label>

            {lookupBusy ? <AuthMethodsLoading label="Looking up your account…" /> : null}

            <Button
              type="submit"
              className="btn-auth-signin"
              disabled={!email.trim() || lookupBusy || sendingOtp}
            >
              {lookupBusy ? "Checking account…" : "Continue"}
            </Button>
          </>
        ) : null}

        {showEntityPicker ? (
          <>
            <button
              type="button"
              className="auth-back-btn"
              onClick={onBack}
              disabled={busy || sendingOtp}
              aria-label="Back to email"
            >
              <ArrowLeft size={16} strokeWidth={2.2} />
              <span>Back</span>
            </button>
            <ul className="entity-picker-list">
              {sortedOrganizations.map((organization) => (
                <li key={organization.id}>
                  <button
                    type="button"
                    className="entity-picker-item"
                    disabled={busy || sendingOtp}
                    onClick={() => void onPickEntity(organization.id)}
                  >
                    <strong>{organization.name}</strong>
                    <span className="hint">{roleLabel(organization.roleSlug)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {isChooseStep ? (
          <div className="auth-methods-reveal">
            <button
              type="button"
              className="auth-back-btn"
              onClick={onBack}
              disabled={busy || sendingOtp}
              aria-label="Back to email"
            >
              <ArrowLeft size={16} strokeWidth={2.2} />
              <span>Back</span>
            </button>
            {selectedOrganization && googleOrganizations.length > 1 ? (
              <p className="auth-org-note">
                Signing in to <strong>{selectedOrganization.name}</strong>
                {" · "}
                <button
                  type="button"
                  className="auth-screen-link"
                  onClick={() => {
                    setSelectedOrganizationId(null);
                    setOtpMeta(null);
                    setCode("");
                    setAuthError("");
                  }}
                >
                  Change entity
                </button>
              </p>
            ) : null}
            <label>
              <FieldLabel required>Email</FieldLabel>
              <div className="auth-input-wrapper">
                <Mail className="auth-input-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <input
                  id="org-login-email-locked"
                  type="email"
                  value={email}
                  disabled
                  className="auth-input-field auth-input-locked"
                />
              </div>
            </label>

            <GoogleButton onClick={() => void onGoogle()} busy={busy} />

            {methods?.otp ? (
              <>
                <div className="auth-divider" role="separator">
                  <span>OR</span>
                </div>

                <Button
                  type="button"
                  className="btn-auth-get-otp"
                  onClick={() => void onRequestOtp()}
                  disabled={busy || sendingOtp}
                >
                  <Mail size={16} aria-hidden="true" />
                  <span>{sendingOtp ? "Sending code…" : "Send a code to my email"}</span>
                </Button>
              </>
            ) : null}

            {methods?.google && !methods.otp ? (
              <p className="hint">This entity uses Google sign-in only.</p>
            ) : null}
          </div>
        ) : null}

        {isCodeStep ? (
          <>
            <button
              type="button"
              className="auth-back-btn"
              onClick={onBack}
              disabled={busy}
              aria-label="Back to email"
            >
              <ArrowLeft size={16} strokeWidth={2.2} />
              <span>Back</span>
            </button>
            {selectedOrganization && googleOrganizations.length > 1 ? (
              <p className="auth-org-note">
                Signing in to <strong>{selectedOrganization.name}</strong>
                {" · "}
                <button
                  type="button"
                  className="auth-screen-link"
                  onClick={() => {
                    setSelectedOrganizationId(null);
                    setOtpMeta(null);
                    setCode("");
                    setAuthError("");
                  }}
                >
                  Change entity
                </button>
              </p>
            ) : null}
            <label>
              <FieldLabel required>Email</FieldLabel>
              <div className="auth-input-wrapper">
                <Mail className="auth-input-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <input
                  id="org-login-email-locked"
                  type="email"
                  value={email || otpMeta?.email}
                  disabled
                  className="auth-input-field auth-input-locked"
                />
              </div>
            </label>

            <label>
              <FieldLabel required>One-time code</FieldLabel>
              <div
                className="otp-boxes"
                role="group"
                aria-label="One-time code"
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
                  if (!pasted) return;
                  e.preventDefault();
                  if (pasted !== code) {
                    autoSubmittedCode.current = null;
                  }
                  setCode(pasted);
                  setAuthError("");
                  const focusIndex = Math.min(pasted.length, 5);
                  otpInputRefs.current[focusIndex]?.focus();
                }}
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      otpInputRefs.current[index] = el;
                    }}
                    id={index === 0 ? "org-login-otp" : undefined}
                    name={index === 0 ? "org-login-otp" : undefined}
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={1}
                    className="otp-box"
                    value={code[index] ?? ""}
                    aria-label={`Digit ${index + 1}`}
                    autoFocus={index === 0}
                    disabled={busy}
                    onChange={(e) => {
                      const digit = e.target.value.replace(/\D/g, "").slice(-1);
                      const chars = code.padEnd(6, " ").split("");
                      chars[index] = digit || " ";
                      const next = chars.join("").replace(/ /g, "").slice(0, 6);
                      if (next !== code) {
                        autoSubmittedCode.current = null;
                      }
                      setCode(next);
                      setAuthError("");
                      if (digit && index < 5) {
                        otpInputRefs.current[index + 1]?.focus();
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Backspace" && !code[index] && index > 0) {
                        e.preventDefault();
                        const chars = code.padEnd(6, " ").split("");
                        chars[index - 1] = " ";
                        const next = chars.join("").replace(/ /g, "").slice(0, 6);
                        if (next !== code) {
                          autoSubmittedCode.current = null;
                        }
                        setCode(next);
                        otpInputRefs.current[index - 1]?.focus();
                      }
                      if (e.key === "ArrowLeft" && index > 0) {
                        e.preventDefault();
                        otpInputRefs.current[index - 1]?.focus();
                      }
                      if (e.key === "ArrowRight" && index < 5) {
                        e.preventDefault();
                        otpInputRefs.current[index + 1]?.focus();
                      }
                    }}
                  />
                ))}
              </div>
              {authError ? (
                <span className="field-error" role="alert">
                  {authError}
                </span>
              ) : null}
            </label>

            <div className="otp-info-block">
              <p className="otp-sent-text">
                We sent a code to <strong>{otpMeta ? otpMeta.email : email}</strong>. It expires in
                10 minutes.
              </p>
              <p className="otp-resend-text">
                {canResend ? (
                  <button
                    type="button"
                    className="auth-screen-link otp-resend-btn"
                    onClick={() => void onResend()}
                  >
                    Resend code
                  </button>
                ) : resendWait > 0 ? (
                  <span className="otp-cooldown">Resend in {resendWait}s</span>
                ) : (
                  <button
                    type="button"
                    className="auth-screen-link otp-resend-btn"
                    onClick={() => void onResend()}
                  >
                    Resend code
                  </button>
                )}
              </p>
            </div>

            <Button type="submit" className="btn-auth-signin" disabled={!OTP_RE.test(code) || busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </>
        ) : null}
      </form>
    </AuthScreen>
  );
}
