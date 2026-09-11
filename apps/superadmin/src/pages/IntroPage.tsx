import { useNavigate } from "react-router-dom";
import Button from "../ui/Button";
import SiteHeader from "../ui/SiteHeader";

const LINKS = [
  { href: "#product", label: "Product" },
  { href: "#how", label: "How it works" },
  { href: "#why", label: "Why Mitt Arv" },
];

const PLATFORM_HOME = "/platform/overview";

type Props = {
  setupDone?: boolean;
  isSuperadmin?: boolean;
};

export default function IntroPage({ setupDone = false, isSuperadmin = false }: Props) {
  const navigate = useNavigate();
  const goPlatform = () => navigate(PLATFORM_HOME);
  const startSetup = () => navigate("/setup");
  const startLogin = () => navigate("/login");

  const primary = isSuperadmin
    ? { label: "Open platform", onClick: goPlatform }
    : setupDone
      ? { label: "Sign in", onClick: startLogin }
      : { label: "Get started", onClick: startSetup };

  const secondary = isSuperadmin
    ? { label: "Sign in", onClick: startLogin }
    : setupDone
      ? null
      : { label: "Sign in", onClick: startLogin };

  return (
    <div className="intro">
      <SiteHeader
        links={LINKS}
        cta={
          <>
            {secondary ? (
              <Button variant="ghost" onClick={secondary.onClick}>
                {secondary.label}
              </Button>
            ) : null}
            <Button onClick={primary.onClick}>{primary.label}</Button>
          </>
        }
      />

      <section className="intro-hero">
        <div className="intro-hero-copy">
          <p className="intro-kicker">People work is certain.</p>
          <h1>The chaos around it doesn’t have to be.</h1>
          <div className="hero-actions">
            <Button onClick={primary.onClick}>{primary.label}</Button>
            {secondary ? (
              <Button variant="ghost" onClick={secondary.onClick}>
                {secondary.label}
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      <section className="intro-meaning" id="product">
        <p className="eyebrow">From the makers of Mitt Arv</p>
        <h2>Mitt Arv means My Legacy in Swedish.</h2>
        <p className="lede">
          We build tools that keep what matters safe. HRMS is how we look after the people who build
          that legacy at work — one API, two apps, yours to host.
        </p>
      </section>

      <section className="intro-how" id="how">
        <p className="eyebrow">Three layers. One organization.</p>
        {/* <h2>Instance, organization, then entity.</h2> */}
        <h2>Organization, then entity.</h2>
        <div className="intro-how-grid">
          <article>
            {/* <h3>Instance</h3> */}
            <h3>Organization</h3>
            <p>
              {/* This install. The first account is Instance Superadmin: SMTP, signup policy, and the
              list of organizations. */}
              This install. The first account is Organization Superadmin: SMTP, signup policy, and
              the list of entities.
            </p>
          </article>
          <article>
            {/* <h3>Organization</h3> */}
            <h3>Entity</h3>
            <p>
              A company account. Branding, entity admins, and invited users live here — like a Plane
              workspace.
            </p>
          </article>
          <article>
            <h3>Company</h3>
            <p>
              {/* A legal employer inside that org. Payroll, leave calendars, and contracts sit on the
              entity, not the instance. */}
              A legal employer inside that entity. Payroll, leave calendars, and contracts sit on
              the company, not the organization.
            </p>
          </article>
        </div>
      </section>

      <section className="intro-why" id="why">
        <p className="eyebrow">Why this shape</p>
        <h2>Built to stay yours.</h2>
        <div className="intro-why-grid">
          <article>
            <h3>Self-hosted</h3>
            <p>Your data stays on the instance you run. No forced SaaS tenancy.</p>
          </article>
          <article>
            <h3>Modular</h3>
            <p>Leave, attendance, payroll, and more turn on per entity when you need them.</p>
          </article>
          <article>
            <h3>Open source</h3>
            <p>
              AGPL-3.0-or-later. Inspect it, extend it, and keep the same architecture for a
              commercial edition later.
            </p>
          </article>
        </div>
      </section>

      <section className="intro-cta">
        <p className="eyebrow">{setupDone ? "Organization admin" : "Secure this organization"}</p>
        <h2>
          {isSuperadmin
            ? "Continue to the platform."
            : setupDone
              ? "Sign in as Organization Superadmin."
              : "Create the Organization Superadmin next."}
        </h2>
        <p className="lede">
          {isSuperadmin
            ? "Manage entities, email, and authentication for this organization."
            : setupDone
              ? "Use your organization administrator email and password."
              : "Email and password for whoever ran this install. SMTP and entities come after, in Superadmin."}
        </p>
        <div className="hero-actions">
          <Button onClick={primary.onClick}>
            {isSuperadmin ? "Open platform" : setupDone ? "Sign in" : "Begin setup"}
          </Button>
          {!setupDone ? (
            <Button variant="ghost" onClick={startLogin}>
              Already an admin? Sign in
            </Button>
          ) : null}
        </div>
      </section>

      <footer className="intro-foot">
        <p>A Mitt Arv product · AGPL-3.0-or-later</p>
      </footer>
    </div>
  );
}
