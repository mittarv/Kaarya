import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, loginRequest, lookupAuthMethods } from "../lib/auth";
import { submitHandler } from "../lib/catalog";
import Button from "../ui/Button";
import BrandMark from "../ui/BrandMark";
import HeroArt from "../ui/HeroArt";

const ORG_APP_URL = import.meta.env.VITE_ORG_APP_URL || "http://localhost:3000";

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

  const onLookup = submitHandler(async () => {
    const result = await lookupAuthMethods(email);
    if (result.data.role === "member") {
      window.location.href = ORG_APP_URL;
      return;
    }
    setMethods(result.data);
  }, setError);

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (!result.data.user.isPlatformSuperadmin) {
      window.location.href = ORG_APP_URL;
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, setError);

  return (
    <div className="product-frame product-frame-split">
      <section className="auth-brand">
        <div className="brand-lockup">
          <BrandMark size="lg" />
          <span className="brand-product">Superadmin</span>
        </div>
        <h1>
          Sign in to
          <span> instance superadmin.</span>
        </h1>
        <p className="lede">
          Create organizations, SMTP, and sign-in methods for this installation.
        </p>
        <HeroArt />
      </section>
      <section className="auth-panel">
        <form className="card" onSubmit={!methods ? onLookup : onPassword}>
          <p className="eyebrow">Instance control</p>
          <h2>Sign in</h2>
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
          {methods?.role === "instance" ? (
            <p className="hint">Instance superadmin — email and password only.</p>
          ) : null}
          {methods?.password ? (
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </label>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          {!methods ? <Button type="submit">Continue</Button> : null}
          {methods?.password ? <Button type="submit">Sign in</Button> : null}
        </form>
        <p className="setup-alt">
          First time on this instance?{" "}
          <button type="button" className="text-btn" onClick={() => navigate("/setup")}>
            Create the Instance Superadmin
          </button>
        </p>
        <p className="setup-alt">
          Organization login lives on{" "}
          <a className="text-btn" href={ORG_APP_URL}>
            the org app
          </a>
          .
        </p>
        <p className="brand-foot-inline">A Mitt Arv product · AGPL-3.0-or-later</p>
      </section>
    </div>
  );
}
