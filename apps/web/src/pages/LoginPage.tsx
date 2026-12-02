import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../lib/api";
import {
  acceptSession,
  lookupAuthMethods,
  readStoredOrganizationId,
  requestLoginOtp,
  startGoogleLogin,
  stashInstanceSession,
  takeSignInNotice,
  verifyLoginOtp,
  writeStoredOrganizationId,
  type AuthMethodsOrganization,
} from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { isPlausibleOrgSlug } from "../lib/org-slug-route";
import { godLoginPath, godPath, isReservedOrgSlug } from "../lib/paths";
import AuthMethodsLoading from "../ui/AuthMethodsLoading";
import AuthScreen from "../ui/AuthScreen";
import { Mail, ArrowLeft, AlertCircle } from "lucide-react";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import { GoogleButton } from "../ui/AuthMethodFields";
import ConfirmDialog from "../ui/ConfirmDialog";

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
  const [showGoogleUnconfiguredDialog, setShowGoogleUnconfiguredDialog] = useState(false);
  const [pickingGoogleEntity, setPickingGoogleEntity] = useState(false);
  const [otpMeta, setOtpMeta] = useState<{ email: string; resendAt: string } | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [authError, setAuthError] = useState("");
  const [now, setNow] = useState(Date.now());
  const autoSubmittedCode = useRef<string | null>(null);

  const isAnyBusy = googleBusy || verifyingOtp || resendingOtp || lookupBusy || sendingOtp;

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
    const resetGoogleOnReturn = () => setGoogleBusy(false);
    window.addEventListener("pageshow", resetGoogleOnReturn);
    return () => window.removeEventListener("pageshow", resetGoogleOnReturn);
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

  const sortedGoogleOrganizations = useMemo(
    () => sortedOrganizations.filter((row) => row.googleLoginEnabled),
    [sortedOrganizations],
  );

  // When Google SSO is available for multiple entities, pick the employer first.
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
      autoSubmittedCode.current = null;
      setNow(Date.now());
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 50);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === "otp_cooldown") {
        const cooldownData = err.data as { resendAt?: string } | undefined;
        const resendAt = cooldownData?.resendAt || new Date(Date.now() + 60 * 1000).toISOString();
        setOtpMeta({
          email: address,
          resendAt,
        });
        setCode("");
        autoSubmittedCode.current = null;
        setNow(Date.now());
        setAuthError(err.message || "A sign-in code was recently sent. Please enter it below.");
        setTimeout(() => {
          otpInputRefs.current[0]?.focus();
        }, 50);
        return true;
      }
      throw err;
    } finally {
      setSendingOtp(false);
    }
  }, []);

  const onEditEmail = () => {
    if (isAnyBusy) return;
    setOtpMeta(null);
    setPickingGoogleEntity(false);
    setCode("");
    setAuthError("");
    autoSubmittedCode.current = null;
    setTimeout(() => {
      document.getElementById("org-login-email")?.focus();
    }, 50);
  };

  const onSendOtp = submitHandler(async () => {
    const trimmed = email.trim();
    if (!EMAIL_RE.test(trimmed)) {
      reportError("Enter a valid email address.");
      return;
    }
    setLookupBusy(true);
    setAuthError("");
    setMethods(null);
    setSelectedOrganizationId(null);
    setPickingGoogleEntity(false);
    setOtpMeta(null);
    setCode("");
    try {
      const result = await lookupAuthMethods(trimmed);
      if (
        result.data.role === "instance" &&
        (!result.data.organizations || result.data.organizations.length === 0)
      ) {
        handoffToGod(trimmed);
        return;
      }
      setMethods(result.data);
      const orgs = organizationsFromMethods(result.data);
      if (orgs.length === 1 && orgs[0]) {
        setSelectedOrganizationId(orgs[0].id);
      }
      await sendOtp(trimmed);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not send verification code.");
    } finally {
      setLookupBusy(false);
    }
  }, reportError);

  const onPickEntity = async (organizationId: string) => {
    if (!methods || isAnyBusy) return;
    setAuthError("");
    const picked = organizations.find((row) => row.id === organizationId);
    if (!picked?.googleLoginEnabled) {
      setSelectedOrganizationId(organizationId);
      writeStoredOrganizationId(organizationId);
      setPickingGoogleEntity(false);
      if (email.trim()) {
        void sendOtp(email.trim());
      }
      return;
    }
    setGoogleBusy(true);
    try {
      setSelectedOrganizationId(organizationId);
      writeStoredOrganizationId(organizationId);
      const url = await startGoogleLogin(organizationId, undefined, "web");
      window.location.href = url;
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not continue with that entity.");
      setSelectedOrganizationId(null);
    } finally {
      setGoogleBusy(false);
    }
  };

  const runVerify = useCallback(async () => {
    setVerifyingOtp(true);
    try {
      const result = await verifyLoginOtp(email, code);
      const memberships = result.data.user.memberships ?? [];
      // Entity login stays in the entity app when this email has org memberships.
      // Only platform-only accounts hand off to superadmin.
      if (result.data.user.isPlatformSuperadmin && memberships.length === 0) {
        handoffToGodSession(result.data.token, result.data.user);
        return;
      }
      // Multi-entity OTP always picks after verify — the Google org list is incomplete
      navigate(
        acceptSession(result.data.token, result.data.user, {
          preferredOrganizationId: methods?.multiEntity
            ? undefined
            : (selectedOrganizationId ?? undefined),
        }),
      );
    } finally {
      setVerifyingOtp(false);
    }
  }, [code, email, methods?.multiEntity, navigate, selectedOrganizationId]);

  const onVerify = submitHandler(async () => {
    await runVerify();
  }, reportError);

  useEffect(() => {
    if (!OTP_RE.test(code) || isAnyBusy || !otpMeta) {
      return;
    }
    if (autoSubmittedCode.current === code) {
      return;
    }
    autoSubmittedCode.current = code;
    setAuthError("");
    void runVerify().catch((err: unknown) => {
      reportError(err instanceof Error ? err.message : "Could not verify the code.");
    });
  }, [code, isAnyBusy, otpMeta, reportError, runVerify]);

  const onResend = async () => {
    if (isAnyBusy) return;
    setResendingOtp(true);
    setAuthError("");
    try {
      await sendOtp(email);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not send another code.");
    } finally {
      setResendingOtp(false);
    }
  };

  const onGoogle = async () => {
    if (isAnyBusy) return;
    setAuthError("");
    const trimmed = email.trim();

    if (trimmed && EMAIL_RE.test(trimmed)) {
      setGoogleBusy(true);
      try {
        const result = await lookupAuthMethods(trimmed);
        if (
          result.data.role === "instance" &&
          (!result.data.organizations || result.data.organizations.length === 0)
        ) {
          handoffToGod(trimmed);
          return;
        }
        setMethods(result.data);
        const orgs = organizationsFromMethods(result.data);
        const googleOrgs = orgs.filter((row) => row.googleLoginEnabled);

        if (!result.data.google || googleOrgs.length === 0) {
          setShowGoogleUnconfiguredDialog(true);
          return;
        }

        if (googleOrgs.length > 1 && !selectedOrganizationId) {
          setPickingGoogleEntity(true);
          return;
        }

        const nextId =
          selectedOrganizationId ?? (googleOrgs.length === 1 ? googleOrgs[0]?.id : null);
        if (!nextId) {
          setShowGoogleUnconfiguredDialog(true);
          return;
        }
        setSelectedOrganizationId(nextId);
        writeStoredOrganizationId(nextId);
        const url = await startGoogleLogin(nextId, undefined, "web");
        window.location.href = url;
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (/not (configured|enabled)/i.test(message)) {
          setShowGoogleUnconfiguredDialog(true);
        } else {
          reportError(message || "Google sign-in could not start.");
        }
        return;
      } finally {
        setGoogleBusy(false);
      }
    }

    const storedOrgId = selectedOrganizationId || readStoredOrganizationId();
    if (storedOrgId) {
      setGoogleBusy(true);
      try {
        writeStoredOrganizationId(storedOrgId);
        const url = await startGoogleLogin(storedOrgId, undefined, "web");
        window.location.href = url;
        return;
      } catch (err) {
        setGoogleBusy(false);
        const message = err instanceof Error ? err.message : "";
        if (/not (configured|enabled)/i.test(message)) {
          setShowGoogleUnconfiguredDialog(true);
        } else {
          reportError(message || "Google sign-in could not start.");
        }
        return;
      }
    }

    setGoogleBusy(true);
    try {
      const url = await startGoogleLogin(null, undefined, "web");
      window.location.href = url;
    } catch (err) {
      setGoogleBusy(false);
      const message = err instanceof Error ? err.message : "";
      if (/not (configured|enabled)/i.test(message)) {
        setShowGoogleUnconfiguredDialog(true);
      } else {
        reportError(message || "Google sign-in could not start.");
      }
    }
  };

  const methodsReady = Boolean(methods) && !lookupBusy;
  const isCodeStep = Boolean(otpMeta);
  // A sent code keeps the OTP step on screen; the picker is only for Google SSO.
  const showEntityPicker = methodsReady && needsEntityPick && pickingGoogleEntity && !isCodeStep;

  const resendAtMs = otpMeta ? new Date(otpMeta.resendAt).getTime() : 0;
  const resendWait = Math.max(0, Math.ceil((resendAtMs - now) / 1000));
  const canResend = isCodeStep && resendWait <= 0 && !isAnyBusy;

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
      <form className="auth-screen-fields" onSubmit={isCodeStep ? onVerify : onSendOtp}>
        {showEntityPicker ? (
          <>
            <button
              type="button"
              className="auth-back-btn"
              onClick={() => {
                setPickingGoogleEntity(false);
                setSelectedOrganizationId(null);
                setMethods(null);
                setAuthError("");
              }}
              disabled={isAnyBusy}
              aria-label="Back"
            >
              <ArrowLeft size={16} strokeWidth={2.2} />
              <span>Back to sign in</span>
            </button>
            <ul className="entity-picker-list">
              {sortedGoogleOrganizations.map((organization) => (
                <li key={organization.id}>
                  <button
                    type="button"
                    className="entity-picker-item"
                    disabled={isAnyBusy}
                    onClick={() => void onPickEntity(organization.id)}
                  >
                    <strong>{organization.name}</strong>
                    <span className="hint">{roleLabel(organization.roleSlug)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div className="auth-card-header">
              <h2 className="auth-card-title">Sign in to Kaarya</h2>
              <p className="auth-card-subtitle">Access your HRMS account</p>
            </div>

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
                  disabled={isAnyBusy}
                >
                  Change entity
                </button>
              </p>
            ) : null}

            {authError ? (
              <span
                className="field-error"
                role="alert"
                style={{ marginBottom: "0.75rem", display: "block" }}
              >
                {authError}
              </span>
            ) : null}

            <GoogleButton onClick={() => void onGoogle()} busy={googleBusy} disabled={isAnyBusy} />

            <div className="auth-divider" role="separator" aria-label="or">
              <span>or continue with email</span>
            </div>

            <label>
              <div className="auth-label-row">
                <FieldLabel required>Email</FieldLabel>
                {isCodeStep ? (
                  <button
                    type="button"
                    className="auth-link-btn"
                    onClick={onEditEmail}
                    disabled={isAnyBusy}
                  >
                    Edit email
                  </button>
                ) : null}
              </div>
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
                  autoFocus={!isCodeStep}
                  autoComplete="email"
                  disabled={isCodeStep || isAnyBusy}
                  className={`auth-input-field ${isCodeStep ? "auth-input-locked" : ""}`}
                />
              </div>
            </label>

            {isCodeStep ? (
              <>
                <label style={{ marginTop: "0.25rem" }}>
                  <FieldLabel required>One-time passcode</FieldLabel>
                  <div
                    className="otp-boxes"
                    role="group"
                    aria-label="One-time passcode"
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
                        disabled={isAnyBusy}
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
                </label>

                <div className="otp-info-block">
                  <p className="otp-sent-text">
                    We sent a 6-digit code to <strong>{otpMeta ? otpMeta.email : email}</strong>. It
                    expires in 10 minutes.
                  </p>
                  <p className="otp-resend-text">
                    {canResend ? (
                      <button
                        type="button"
                        className="auth-screen-link otp-resend-btn"
                        onClick={() => void onResend()}
                        disabled={isAnyBusy}
                      >
                        Resend code
                      </button>
                    ) : (
                      <span className="otp-cooldown">Resend code in {resendWait}s</span>
                    )}
                  </p>
                </div>

                <Button
                  type="submit"
                  className="btn-auth-signin"
                  disabled={!OTP_RE.test(code) || isAnyBusy}
                >
                  {verifyingOtp ? "Verifying…" : "Verify & Sign in"}
                </Button>
              </>
            ) : (
              <>
                {lookupBusy || sendingOtp ? (
                  <AuthMethodsLoading label="Sending verification code…" />
                ) : null}

                <Button
                  type="submit"
                  className="btn-auth-signin"
                  disabled={!email.trim() || isAnyBusy}
                >
                  {lookupBusy || sendingOtp ? "Sending code…" : "Send verification code"}
                </Button>
              </>
            )}
          </>
        )}
      </form>

      <ConfirmDialog
        open={showGoogleUnconfiguredDialog}
        title="Google SSO Not Configured"
        description={
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <p style={{ margin: 0 }}>
              Google SSO is not configured for your entity. Please contact your administrator.
            </p>
            <p style={{ margin: 0, color: "#64748b", fontSize: "0.875rem" }}>
              You can sign in using a one-time passcode sent directly to your email address.
            </p>
          </div>
        }
        icon={<AlertCircle size={22} color="#f59e0b" aria-hidden />}
        confirmLabel="Try with Email OTP"
        cancelLabel="Close"
        confirmIcon={<Mail size={15} aria-hidden />}
        onConfirm={() => {
          setShowGoogleUnconfiguredDialog(false);
          setAuthError("");
          setTimeout(() => {
            document.getElementById("org-login-email")?.focus();
          }, 50);
        }}
        onClose={() => setShowGoogleUnconfiguredDialog(false)}
      />
    </AuthScreen>
  );
}
