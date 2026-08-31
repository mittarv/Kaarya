import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, loginRequest, lookupAuthMethods, startGoogleLogin } from "../lib/auth";
import { submitHandler } from "../lib/catalog";
import Button from "../ui/Button";
import BrandMark from "../ui/BrandMark";
import HeroArt from "../ui/HeroArt";
import { GoogleButton } from "../ui/AuthMethodFields";

type Methods = {
  role: "instance" | "member";
  password: boolean;
  google: boolean;
  organizationId?: string;
  organizationName?: string;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [methods, setMethods] = useState<Methods | null>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/setup/status")
      .then((res) => res.json())
      .then((body: { data?: { completed?: boolean } }) => {
        setSetupDone(Boolean(body.data?.completed));
      })
      .catch(() => setSetupDone(true));
  }, []);

  const onLookup = submitHandler(async () => {
    const result = await lookupAuthMethods(email);
    if (result.data.role === "instance") {
      setError("Instance superadmin accounts sign in from god mode.");
      return;
    }
    setMethods(result.data);
  }, setError);

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (result.data.user.isPlatformSuperadmin) {
      setError("Instance superadmin accounts sign in from god mode.");
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, setError);

  const onDirectPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (result.data.user.isPlatformSuperadmin) {
      setError("Instance superadmin accounts sign in from god mode.");
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, setError);

  const onGoogle = async () => {
    if (!methods?.organizationId) return;
    setBusy(true);
    setError("");
    try {
      const url = await startGoogleLogin(methods.organizationId);
      window.location.href = url;
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Google sign-in could not start.");
    }
  };

  const passwordOnly = Boolean(methods?.password) && !methods?.google;
  const both = Boolean(methods?.password && methods?.google);
  const directLogin = setupDone === false;

  return (
    <div className="product-frame product-frame-split">
      <section className="auth-brand">
        <div className="brand-lockup">
          <BrandMark size="lg" />
          <span className="brand-product">HRMS</span>
        </div>
        <h1>
          Sign in to your
          <span> Mitt Arv workspace.</span>
        </h1>
        <p className="lede">Organizations follow the sign-in methods their admin turned on.</p>
        <HeroArt />
      </section>
      <section className="auth-panel">
        <form
          className="card"
          onSubmit={
            directLogin
              ? onDirectPassword
              : !methods
                ? onLookup
                : methods.password
                  ? onPassword
                  : (event) => event.preventDefault()
          }
        >
          <p className="eyebrow">Welcome back</p>
          <h2>Sign in</h2>
          {methods?.organizationName ? (
            <p className="auth-org-note">
              Signing in to <strong>{methods.organizationName}</strong>
            </p>
          ) : null}
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setMethods(null);
                setPassword("");
              }}
              required
              autoComplete="username"
            />
          </label>
          {directLogin || methods?.password ? (
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required={directLogin || passwordOnly || both}
                autoComplete="current-password"
              />
            </label>
          ) : null}
          {methods && !methods.password && methods.google ? (
            <p className="hint">This organization uses Google sign-in only.</p>
          ) : null}
          {methods?.password && methods.google ? (
            <p className="hint">You can use Google or email and password.</p>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          {directLogin ? <Button type="submit">Sign in</Button> : null}
          {!directLogin && !methods ? <Button type="submit">Continue</Button> : null}
          {!directLogin && methods?.password ? (
            <Button type="submit">{passwordOnly || both ? "Sign in" : "Continue"}</Button>
          ) : null}
          {!directLogin && methods?.google ? (
            <>
              {both ? <p className="setup-alt">or</p> : null}
              <GoogleButton onClick={() => void onGoogle()} busy={busy} />
            </>
          ) : null}
        </form>
      </section>
    </div>
  );
}
