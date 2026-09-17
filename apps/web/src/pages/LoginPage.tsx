import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { acceptSession, loginRequest, lookupAuthMethods, startGoogleLogin } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { isPlausibleOrgSlug } from "../lib/org-slug-route";
import { godLoginPath, godPath, isReservedOrgSlug } from "../lib/paths";
import AuthMethodsLoading from "../ui/AuthMethodsLoading";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import PasswordInput from "../ui/PasswordInput";
import { GoogleButton } from "../ui/AuthMethodFields";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Methods = {
  role: "instance" | "member";
  password: boolean;
  organizationId?: string;
  google: boolean;
};

const handoffToGod = (email?: string) => {
  window.location.assign(godLoginPath(email));
};

const handoffToGodSession = (token: string, user: Parameters<typeof acceptSession>[1]) => {
  acceptSession(token, user);
  window.location.assign(godPath("platform/overview"));
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { orgSlug: orgSlugParam } = useParams();
  const [searchParams] = useSearchParams();
  const orgFromQuery = searchParams.get("org")?.trim() ?? "";
  const orgSlugFromUrl =
    orgSlugParam && isPlausibleOrgSlug(orgSlugParam) && !isReservedOrgSlug(orgSlugParam)
      ? orgSlugParam
      : "";
  const { showError } = useAppSnackbar();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [methods, setMethods] = useState<Methods | null>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  const finishEntityLogin = (token: string, user: Parameters<typeof acceptSession>[1]) => {
    if (user.isPlatformSuperadmin) {
      handoffToGodSession(token, user);
      return;
    }
    navigate(acceptSession(token, user));
  };

  const reportError = useCallback(
    (message: string) => {
      setAuthError(message);
      showError(message);
    },
    [showError],
  );

  useEffect(() => {
    resetInstanceTheme();
  }, []);

  useEffect(() => {
    void fetch("/api/setup/status")
      .then((res) => res.json())
      .then((body: { data?: { completed?: boolean } }) => {
        setSetupDone(Boolean(body.data?.completed));
      })
      .catch(() => setSetupDone(true));
  }, []);

  const resolveMethods = useCallback(
    async (address: string) => {
      if (!EMAIL_RE.test(address.trim())) {
        reportError("Enter a valid email address.");
        return false;
      }
      setLookupBusy(true);
      setMethods(null);
      setPassword("");
      setPasswordVisible(false);
      const started = Date.now();
      try {
        const result = await lookupAuthMethods(address);
        if (result.data.role === "instance") {
          handoffToGod(address);
          return false;
        }
        setMethods(result.data);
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
    [reportError],
  );

  const onLookup = submitHandler(async () => {
    await resolveMethods(email);
  }, reportError);

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    finishEntityLogin(result.data.token, result.data.user);
  }, reportError);

  const onDirectPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    finishEntityLogin(result.data.token, result.data.user);
  }, reportError);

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

  const directLogin = setupDone === false;
  const passwordOnly = Boolean(methods?.password) && !methods?.google;
  const both = Boolean(methods?.password && methods?.google);
  const googleOnly = Boolean(methods?.google) && !methods?.password;
  const methodsReady = Boolean(methods) && !lookupBusy;
  const showPassword = directLogin || Boolean(methodsReady && methods?.password);
  const showGoogle = methodsReady && methods?.google;

  if (orgFromQuery && isPlausibleOrgSlug(orgFromQuery) && !isReservedOrgSlug(orgFromQuery)) {
    return <Navigate to={`/${orgFromQuery}`} replace />;
  }

  return (
    <AuthScreen
      title="Sign in"
      subtitle={
        orgSlugFromUrl
          ? "Sign in with an entity account. Organization admin was signed out in this browser."
          : "Welcome back to Mitt Arv HRMS."
      }
    >
      <form
        className="auth-screen-fields"
        onSubmit={
          directLogin
            ? onDirectPassword
            : googleOnly
              ? (event) => event.preventDefault()
              : !methods
                ? onLookup
                : methods.password
                  ? onPassword
                  : (event) => event.preventDefault()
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
              setPassword("");
              setPasswordVisible(false);
              setAuthError("");
            }}
            required
            autoComplete="section-org username"
            disabled={lookupBusy}
          />
          {authError && !showPassword ? (
            <span className="field-error" role="alert">
              {authError}
            </span>
          ) : null}
        </label>

        {lookupBusy ? <AuthMethodsLoading /> : null}

        {methodsReady ? (
          <div className="auth-methods-reveal">
            {showPassword ? (
              <label>
                <FieldLabel required>Password</FieldLabel>
                <PasswordInput
                  id="org-login-password"
                  name="org-login-password"
                  value={password}
                  revealed={passwordVisible}
                  onRevealedChange={setPasswordVisible}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setAuthError("");
                  }}
                  required={directLogin || passwordOnly || both}
                  autoComplete="section-org current-password"
                  autoFocus
                />
                {authError ? (
                  <span className="field-error" role="alert">
                    {authError}
                  </span>
                ) : null}
                <span className="auth-inline-help">
                  <Link className="auth-screen-link" to="/forgot-password">
                    Forgot Password?
                  </Link>
                </span>
              </label>
            ) : null}

            {googleOnly ? (
              <p className="hint">This organization uses Google sign-in only.</p>
            ) : null}

            {methods?.password ? <Button type="submit">Sign in</Button> : null}

            {showGoogle ? (
              <div className="auth-alt-methods">
                {!googleOnly ? (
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
          <>
            {directLogin ? (
              <>
                <label>
                  <FieldLabel required>Password</FieldLabel>
                  <PasswordInput
                    id="org-login-password"
                    name="org-login-password"
                    value={password}
                    revealed={passwordVisible}
                    onRevealedChange={setPasswordVisible}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setAuthError("");
                    }}
                    required
                    autoComplete="section-org current-password"
                  />
                  {authError ? (
                    <span className="field-error" role="alert">
                      {authError}
                    </span>
                  ) : null}
                  <span className="auth-inline-help">
                    <Link className="auth-screen-link" to="/forgot-password">
                      Forgot Password?
                    </Link>
                  </span>
                </label>
                <Button type="submit">Sign in</Button>
              </>
            ) : (
              <Button type="submit" disabled={!email.trim()}>
                Continue
              </Button>
            )}
          </>
        ) : null}
      </form>
    </AuthScreen>
  );
}
