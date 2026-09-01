import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, loginRequest, lookupAuthMethods, startGoogleLogin } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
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
  google: boolean;
  organizationId?: string;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { showError } = useAppSnackbar();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [methods, setMethods] = useState<Methods | null>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);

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
        showError("Enter a valid email address.");
        return false;
      }
      setLookupBusy(true);
      setMethods(null);
      setPassword("");
      const started = Date.now();
      try {
        const result = await lookupAuthMethods(address);
        if (result.data.role === "instance") {
          showError("Instance administrator accounts sign in from the instance console.");
          return false;
        }
        setMethods(result.data);
        return true;
      } catch (err) {
        showError(err instanceof Error ? err.message : "Could not look up sign-in methods.");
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
    [showError],
  );

  const onLookup = submitHandler(async () => {
    await resolveMethods(email);
  }, showError);

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (result.data.user.isPlatformSuperadmin) {
      showError("Instance administrator accounts sign in from the instance console.");
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, showError);

  const onDirectPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (result.data.user.isPlatformSuperadmin) {
      showError("Instance administrator accounts sign in from the instance console.");
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, showError);

  const onGoogle = async () => {
    let organizationId = methods?.organizationId;
    if (!organizationId && EMAIL_RE.test(email.trim())) {
      setBusy(true);
      try {
        const result = await lookupAuthMethods(email);
        if (result.data.role === "instance") {
          showError("Instance administrator accounts sign in from the instance console.");
          return;
        }
        setMethods(result.data);
        organizationId = result.data.organizationId;
      } catch (err) {
        showError(err instanceof Error ? err.message : "Google sign-in could not start.");
        return;
      } finally {
        setBusy(false);
      }
    }
    if (!organizationId) {
      showError("Enter your email and continue first.");
      return;
    }
    setBusy(true);
    try {
      const url = await startGoogleLogin(organizationId);
      window.location.href = url;
    } catch (err) {
      setBusy(false);
      showError(err instanceof Error ? err.message : "Google sign-in could not start.");
    }
  };

  const directLogin = setupDone === false;
  const passwordOnly = Boolean(methods?.password) && !methods?.google;
  const both = Boolean(methods?.password && methods?.google);
  const googleOnly = Boolean(methods?.google) && !methods?.password;
  const methodsReady = Boolean(methods) && !lookupBusy;
  const showPassword = directLogin || Boolean(methodsReady && methods?.password);
  const showGoogle = methodsReady && methods?.google;

  return (
    <AuthScreen
      title="Sign in"
      subtitle="Welcome back to Mitt Arv HRMS."
      headerAction={{ hint: "New organization?", label: "Create workspace", to: "/signup" }}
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
            type="email"
            placeholder="name@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setMethods(null);
              setPassword("");
            }}
            required
            autoComplete="username"
            disabled={lookupBusy}
          />
        </label>

        {lookupBusy ? <AuthMethodsLoading /> : null}

        {methodsReady ? (
          <div className="auth-methods-reveal">
            {showPassword ? (
              <label>
                <FieldLabel required>Password</FieldLabel>
                <PasswordInput
                  value={password}
                  revealed={passwordVisible}
                  onRevealedChange={setPasswordVisible}
                  onChange={(e) => setPassword(e.target.value)}
                  required={directLogin || passwordOnly || both}
                  autoComplete="current-password"
                  autoFocus
                />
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
                    value={password}
                    revealed={passwordVisible}
                    onRevealedChange={setPasswordVisible}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                  />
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
