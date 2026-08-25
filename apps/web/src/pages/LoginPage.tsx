import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { acceptSession, loginRequest, lookupAuthMethods, startGoogleLogin } from "../lib/auth";
import { submitHandler } from "../lib/catalog";
import Button from "../ui/Button";
import BrandMark from "../ui/BrandMark";
import HeroArt from "../ui/HeroArt";
import { GoogleButton } from "../ui/AuthMethodFields";

const SUPERADMIN_APP_URL = import.meta.env.VITE_SUPERADMIN_APP_URL || "http://localhost:3001";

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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const onLookup = submitHandler(async () => {
    const result = await lookupAuthMethods(email);
    if (result.data.role === "instance") {
      window.location.href = SUPERADMIN_APP_URL;
      return;
    }
    setMethods(result.data);
  }, setError);

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (result.data.user.isPlatformSuperadmin) {
      window.location.href = SUPERADMIN_APP_URL;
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
            !methods ? onLookup : methods.password ? onPassword : (event) => event.preventDefault()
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
          {methods?.password ? (
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required={passwordOnly || both}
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
          {!methods ? <Button type="submit">Continue</Button> : null}
          {methods?.password ? (
            <Button type="submit">{passwordOnly || both ? "Sign in" : "Continue"}</Button>
          ) : null}
          {methods?.google ? (
            <>
              {both ? <p className="setup-alt">or</p> : null}
              <GoogleButton onClick={() => void onGoogle()} busy={busy} />
            </>
          ) : null}
        </form>
        <p className="setup-alt">
          New organization?{" "}
          <Link className="text-btn" to="/signup">
            Create an admin account
          </Link>
        </p>
        <p className="setup-alt">
          Instance superadmin?{" "}
          <a className="text-btn" href={SUPERADMIN_APP_URL}>
            Open superadmin
          </a>
        </p>
        <p className="brand-foot-inline">A Mitt Arv product · AGPL-3.0-or-later</p>
      </section>
    </div>
  );
}
