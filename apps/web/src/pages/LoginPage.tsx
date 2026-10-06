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
import { Mail } from "lucide-react";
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

  const beginAuthForOrganization = useCallback(
    async (address: string, data: Methods, organizationId: string) => {
      setSelectedOrganizationId(organizationId);
      setMethods(data);
      const org = organizationsFromMethods(data).find((row) => row.id === organizationId);
      const googleOn = Boolean(org?.googleLoginEnabled ?? data.google);
      // When Google SSO is on, do not auto-send an OTP — offer Google first.
      if (data.otp && !googleOn) {
        await sendOtp(address);
      }
    },
    [sendOtp],
  );

  const resolveMethods = useCallback(
    async (address: string) => {
      if (!EMAIL_RE.test(address.trim())) {
        reportError("Enter a valid email address.");
        return false;
      }
      setLookupBusy(true);
      setMethods(null);
      setSelectedOrganizationId(null);
      setOtpMeta(null);
      setCode("");
      const started = Date.now();
      try {
        const result = await lookupAuthMethods(address);
        if (result.data.role === "instance") {
          handoffToGod(address);
          return false;
        }
        const orgs = organizationsFromMethods(result.data);
        const googleOrgs = orgs.filter((row) => row.googleLoginEnabled);
        setMethods(result.data);

        // Google SSO: pick entity if needed, then show Google — do not auto-send OTP.
        // Do not auto-select a single Google org: methods.organizations only lists
        // Google-capable employers, and setting preferredOrganizationId would skip
        // SelectEntityPage after OTP (hiding OTP-only memberships).
        if (result.data.google && googleOrgs.length >= 1) {
          return true;
        }

        // OTP-only multi-entity: do not reveal/require employer pick before the code is sent.
        if (result.data.multiEntity && result.data.otp) {
          await sendOtp(address);
          return true;
        }
        if (orgs.length > 1) {
          return true;
        }
        if (orgs[0]) {
          await beginAuthForOrganization(address, result.data, orgs[0].id);
        } else if (result.data.otp) {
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
    [beginAuthForOrganization, reportError, sendOtp],
  );

  const onLookup = submitHandler(async () => {
    await resolveMethods(email);
  }, reportError);

  const onPickEntity = async (organizationId: string) => {
    if (!methods || busy || sendingOtp) return;
    setAuthError("");
    setBusy(true);
    try {
      await beginAuthForOrganization(email, methods, organizationId);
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
  const authReady =
    methodsReady &&
    !needsEntityPick &&
    (Boolean(selectedOrganization) ||
      Boolean(methods?.multiEntity && methods.otp && !methods.google));
  // OTP field only after a code was sent. When Google is on, wait until the user asks for email.
  const showOtp = Boolean(methods?.otp) && !showEntityPicker && Boolean(otpMeta);
  const showGoogle =
    authReady &&
    (Boolean(selectedOrganization?.googleLoginEnabled) ||
      (Boolean(methods?.google) && googleOrganizations.length === 1));
  const showOtpFallback =
    authReady && Boolean(methods?.otp) && Boolean(methods?.google) && !otpMeta && !sendingOtp;
  const resendAtMs = otpMeta ? new Date(otpMeta.resendAt).getTime() : 0;
  const resendWait = Math.max(0, Math.ceil((resendAtMs - now) / 1000));
  const canResend = showOtp && resendWait <= 0 && !busy && !lookupBusy && !sendingOtp;

  if (orgFromQuery && isPlausibleOrgSlug(orgFromQuery) && !isReservedOrgSlug(orgFromQuery)) {
    return <Navigate to={`/${orgFromQuery}`} replace />;
  }

  return (
    <AuthScreen
      title={showEntityPicker ? "Choose an entity" : "Sign in"}
      subtitle={
        showEntityPicker
          ? "This email is linked to more than one company. Pick where you want to continue."
          : "Welcome back to Karya."
      }
    >
      <form
        className="auth-screen-fields"
        onSubmit={
          showOtp
            ? onVerify
            : showEntityPicker || (authReady && !showOtp)
              ? (event) => event.preventDefault()
              : onLookup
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
              setSelectedOrganizationId(null);
              setOtpMeta(null);
              setCode("");
              setAuthError("");
            }}
            required
            autoComplete="section-org username"
            disabled={lookupBusy || sendingOtp || (authReady && Boolean(methods))}
          />
          {authError && !showOtp && !showEntityPicker ? (
            <span className="field-error" role="alert">
              {authError}
            </span>
          ) : null}
        </label>

        {lookupBusy ? <AuthMethodsLoading label="Looking up your account…" /> : null}
        {sendingOtp && !lookupBusy ? <AuthMethodsLoading label="Sending a sign-in code…" /> : null}

        {showEntityPicker ? (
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
        ) : null}

        {authReady && !sendingOtp ? (
          <div className="auth-methods-reveal">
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

            {showGoogle ? (
              <div className="auth-alt-methods">
                <GoogleButton onClick={() => void onGoogle()} busy={busy} />
              </div>
            ) : null}

            {showOtpFallback ? (
              <div className="auth-alt-methods">
                <Button
                  type="button"
                  className="btn-email-otp"
                  onClick={() => void onRequestOtp()}
                  disabled={busy || sendingOtp}
                >
                  <Mail size={18} aria-hidden="true" />
                  <span>Email me a one-time code instead</span>
                </Button>
              </div>
            ) : null}

            {showOtp ? (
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
                {busy ? "Signing in…" : "Sign in"}
              </Button>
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
