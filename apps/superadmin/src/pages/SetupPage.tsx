import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { acceptSession, loginRequest } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import type { User } from "../lib/types";
import { submitHandler } from "../lib/catalog";
import Button from "../ui/Button";
import GuideModal, { SmtpGuide } from "../ui/GuideModal";
import PasswordInput from "../ui/PasswordInput";
import ProductFrame from "../ui/ProductFrame";

// Google first-run claim UI (AuthScreen + GoogleButton + /api/setup/google) is paused.
// Password create via /api/setup/complete is the active first-run path.

const STEPS = [
  { id: "tour", label: "How it works" },
  { id: "account", label: "Organization Superadmin" },
  { id: "mail", label: "Mail (SMTP)" },
] as const;

type StepId = (typeof STEPS)[number]["id"];
type AccountMode = "create" | "login";
type SetupForm = {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone: string;
  smtpHost: string;
  smtpPort: string;
  smtpUsername: string;
  smtpPassword: string;
  smtpFromEmail: string;
  smtpFromName: string;
};

export default function SetupPage({ setupComplete = false }: { setupComplete?: boolean }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const startOnLogin = setupComplete || searchParams.get("mode") === "login";
  const [step, setStep] = useState<StepId>(startOnLogin ? "account" : "tour");
  const [unlocked, setUnlocked] = useState<StepId>(startOnLogin ? "account" : "tour");
  const [accountMode, setAccountMode] = useState<AccountMode>(startOnLogin ? "login" : "create");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [form, setForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    smtpHost: "smtp.gmail.com",
    smtpPort: "587",
    smtpUsername: "",
    smtpPassword: "",
    smtpFromEmail: "",
    smtpFromName: "MittArv HRMS",
  });
  const [login, setLogin] = useState({ email: "", password: "" });

  useEffect(() => {
    resetInstanceTheme();
  }, []);

  const goTo = (next: StepId) => {
    setStep(next);
    if (
      STEPS.findIndex((item) => item.id === next) > STEPS.findIndex((item) => item.id === unlocked)
    ) {
      setUnlocked(next);
    }
  };

  const showLogin = () => {
    setError("");
    setAccountMode("login");
    goTo("account");
  };

  const showCreate = () => {
    setError("");
    setAccountMode("create");
  };

  const onCreate = submitHandler(async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; data: { token: string; user: User } }>(
        "/api/setup/complete",
        {
          method: "POST",
          body: JSON.stringify({
            email: form.email,
            password: form.password,
            firstName: form.firstName,
            lastName: form.lastName,
            phone: form.phone,
            smtp: {
              host: form.smtpHost,
              port: Number(form.smtpPort),
              username: form.smtpUsername || form.email,
              password: form.smtpPassword,
              fromEmail: form.smtpFromEmail || form.email,
              fromName: form.smtpFromName,
            },
          }),
        },
      );
      navigate(acceptSession(body.data.token, body.data.user));
    } finally {
      setSaving(false);
    }
  }, setError);

  const onLogin = submitHandler(async () => {
    setSaving(true);
    try {
      const result = await loginRequest(login.email, login.password);
      navigate(acceptSession(result.data.token, result.data.user));
    } finally {
      setSaving(false);
    }
  }, setError);

  return (
    <ProductFrame
      steps={accountMode === "login" ? STEPS.slice(0, 2) : [...STEPS]}
      currentStep={step}
      unlockedStep={unlocked}
      onStepSelect={(id) => goTo(id as StepId)}
    >
      {step === "tour" ? (
        <TourStep
          onBack={() => navigate("/")}
          onContinue={() => goTo("account")}
          onSignIn={showLogin}
        />
      ) : null}
      {step === "account" ? (
        <AccountStep
          mode={accountMode}
          form={form}
          setForm={setForm}
          login={login}
          setLogin={setLogin}
          error={error}
          saving={saving}
          onBack={() => goTo("tour")}
          onContinue={() => {
            setError("");
            if (!form.smtpUsername) {
              setForm((current) => ({
                ...current,
                smtpUsername: current.email,
                smtpFromEmail: current.smtpFromEmail || current.email,
              }));
            }
            goTo("mail");
          }}
          onLogin={onLogin}
          onShowLogin={showLogin}
          onShowCreate={showCreate}
        />
      ) : null}
      {step === "mail" && accountMode === "create" ? (
        <MailStep
          form={form}
          setForm={setForm}
          error={error}
          saving={saving}
          onBack={() => goTo("account")}
          onSubmit={onCreate}
          onOpenGuide={() => setGuideOpen(true)}
        />
      ) : null}
      {guideOpen ? (
        <GuideModal title="How to set up SMTP" onClose={() => setGuideOpen(false)}>
          <SmtpGuide />
        </GuideModal>
      ) : null}
    </ProductFrame>
  );
}

function TourStep({
  onBack,
  onContinue,
  onSignIn,
}: {
  onBack: () => void;
  onContinue: () => void;
  onSignIn: () => void;
}) {
  return (
    <section className="tour">
      <div className="tour-intro">
        <p className="eyebrow">Secure the organization</p>
        {/* <h1>Instance, then organizations, then entities.</h1> */}
        <h1>Organization, then entities.</h1>
        <p className="lede">
          The first person on this install becomes Organization Superadmin and signs in with email
          and password. SMTP is required on this step so invites can go out. Google sign-in is per
          entity, later.
        </p>
      </div>
      <ol className="tour-grid">
        <li>
          <span>01</span>
          {/* <h2>Instance</h2> */}
          <h2>Organization</h2>
          <p>
            This server. You own health, mail, and which entities exist. Always email and password.
          </p>
        </li>
        <li>
          <span>02</span>
          {/* <h2>Organization</h2> */}
          <h2>Entity</h2>
          <p>A company account. Email and password is required for that entity’s people.</p>
        </li>
        <li>
          <span>03</span>
          <h2>Company</h2>
          <p>A legal employer inside the entity. Payroll and leave calendars belong here.</p>
        </li>
      </ol>
      <div className="hero-actions">
        <Button variant="ghost" onClick={onBack}>
          Back to intro
        </Button>
        <Button onClick={onContinue}>Continue to Organization Superadmin</Button>
      </div>
      <p className="setup-alt">
        Already an organization admin?{" "}
        <button type="button" className="text-btn" onClick={onSignIn}>
          Sign in
        </button>
      </p>
    </section>
  );
}

function AccountStep({
  mode,
  form,
  setForm,
  login,
  setLogin,
  error,
  saving,
  onBack,
  onContinue,
  onLogin,
  onShowLogin,
  onShowCreate,
}: {
  mode: AccountMode;
  form: SetupForm;
  setForm: Dispatch<SetStateAction<SetupForm>>;
  login: { email: string; password: string };
  setLogin: (next: { email: string; password: string }) => void;
  error: string;
  saving: boolean;
  onBack: () => void;
  onContinue: () => void;
  onLogin: (event: FormEvent) => void;
  onShowLogin: () => void;
  onShowCreate: () => void;
}) {
  const isLogin = mode === "login";

  return (
    <section className="setup-account">
      <div className="setup-account-copy">
        <p className="eyebrow">Organization setup</p>
        <h1>
          {isLogin ? "Sign in as Organization Superadmin" : "Create the Organization Superadmin"}
        </h1>
        <p className="lede">
          {isLogin
            ? "Organization admin always uses email and password — never Google."
            : "Email and password for whoever ran this install. Next you will add SMTP so this organization can send mail."}
        </p>
        <p className="setup-alt">
          {isLogin ? (
            <>
              Need to create the first account?{" "}
              <button type="button" className="text-btn" onClick={onShowCreate}>
                Create Organization Superadmin
              </button>
            </>
          ) : (
            <>
              Already an organization superadmin?{" "}
              <button type="button" className="text-btn" onClick={onShowLogin}>
                Sign in
              </button>
            </>
          )}
        </p>
      </div>
      {isLogin ? (
        <form className="card" onSubmit={onLogin}>
          <label>
            Email
            <input
              type="email"
              value={login.email}
              onChange={(e) => setLogin({ ...login, email: e.target.value })}
              required
              autoComplete="username"
            />
          </label>
          <label>
            Password
            <PasswordInput
              value={login.password}
              onChange={(e) => setLogin({ ...login, password: e.target.value })}
              required
              autoComplete="current-password"
            />
          </label>
          {error ? <p className="error">{error}</p> : null}
          <div className="hero-actions">
            <Button variant="ghost" onClick={onBack}>
              Back
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Signing in…" : "Sign in"}
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            onContinue();
          }}
        >
          <div className="grid-2">
            <label>
              First name
              <input
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                required
              />
            </label>
            <label>
              Last name
              <input
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                required
              />
            </label>
          </div>
          <label>
            Work email
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
            />
          </label>
          <label>
            Password
            <PasswordInput
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              minLength={8}
              required
              autoComplete="new-password"
            />
          </label>
          <label>
            Phone <em>(optional)</em>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </label>
          {error ? <p className="error">{error}</p> : null}
          <div className="hero-actions">
            <Button variant="ghost" onClick={onBack}>
              Back
            </Button>
            <Button type="submit">Continue to mail</Button>
          </div>
        </form>
      )}
    </section>
  );
}

function MailStep({
  form,
  setForm,
  error,
  saving,
  onBack,
  onSubmit,
  onOpenGuide,
}: {
  form: SetupForm;
  setForm: Dispatch<SetStateAction<SetupForm>>;
  error: string;
  saving: boolean;
  onBack: () => void;
  onSubmit: (event: FormEvent) => void;
  onOpenGuide: () => void;
}) {
  return (
    <section className="setup-account">
      <div className="setup-account-copy">
        <p className="eyebrow">Required</p>
        <h1>Connect SMTP so this organization can send mail.</h1>
        <p className="lede">
          Invites and welcomes use this mailbox. You can edit it later from Organization Admin.
        </p>
        <button type="button" className="text-btn" onClick={onOpenGuide}>
          Show me how (Gmail app password and host/port)
        </button>
      </div>
      <form className="card" onSubmit={onSubmit}>
        <label>
          SMTP host
          <input
            value={form.smtpHost}
            onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
            required
          />
        </label>
        <label>
          Port
          <input
            type="number"
            value={form.smtpPort}
            onChange={(e) => setForm({ ...form, smtpPort: e.target.value })}
            required
          />
        </label>
        <label>
          Username
          <input
            value={form.smtpUsername}
            onChange={(e) => setForm({ ...form, smtpUsername: e.target.value })}
            required
          />
        </label>
        <label>
          Password / app password
          <PasswordInput
            value={form.smtpPassword}
            onChange={(e) => setForm({ ...form, smtpPassword: e.target.value })}
            required
            autoComplete="new-password"
          />
        </label>
        <label>
          From email
          <input
            type="email"
            value={form.smtpFromEmail}
            onChange={(e) => setForm({ ...form, smtpFromEmail: e.target.value })}
            required
          />
        </label>
        <label>
          From name
          <input
            value={form.smtpFromName}
            onChange={(e) => setForm({ ...form, smtpFromName: e.target.value })}
            required
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <div className="hero-actions">
          <Button variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Creating account…" : "Create Organization Superadmin"}
          </Button>
        </div>
      </form>
    </section>
  );
}
