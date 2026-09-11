import { useNavigate } from "react-router-dom";
import { brandAsset } from "../lib/brand";
import Button from "../ui/Button";
import SiteHeader from "../ui/SiteHeader";

const LINKS = [
  { href: "#product", label: "Product" },
  { href: "#how", label: "How it works" },
  { href: "#why", label: "Why Mitt Arv" },
];

export default function IntroPage() {
  const navigate = useNavigate();
  const startSetup = () => navigate("/setup");
  const startLogin = () => navigate("/setup?mode=login");

  return (
    <div className="intro">
      <SiteHeader
        links={LINKS}
        cta={
          <>
            <Button variant="ghost" onClick={startLogin}>
              Sign in
            </Button>
            <Button onClick={startSetup}>Get started</Button>
          </>
        }
      />

      <section className="intro-hero">
        <div className="intro-hero-copy">
          <p className="intro-kicker">People work is certain.</p>
          <h1>The chaos around it doesn’t have to be.</h1>
          <div className="hero-actions">
            <Button onClick={startSetup}>Get started</Button>
            <Button variant="ghost" onClick={startLogin}>
              Sign in
            </Button>
          </div>
        </div>
        <img
          className="intro-hero-art"
          src={brandAsset("hero-illustration.svg")}
          alt="People working together on a laptop"
        />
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
        <ol className="tour-grid">
          <li>
            <span>01</span>
            {/* <h3>Instance</h3> */}
            <h3>Organization</h3>
            <p>
              {/* This install. The first account is Instance Superadmin: SMTP, signup policy, and the
              list of organizations. */}
              This install. The first account is Organization Superadmin: SMTP, signup policy, and
              the list of entities.
            </p>
          </li>
          <li>
            <span>02</span>
            {/* <h3>Organization</h3> */}
            <h3>Entity</h3>
            <p>
              A company account. Branding, entity admins, and invited users live here — like a Plane
              workspace.
            </p>
          </li>
          <li>
            <span>03</span>
            <h3>Company</h3>
            <p>
              {/* A legal employer inside that org. Payroll, leave calendars, and contracts sit on the
              entity, not the instance. */}
              A legal employer inside that entity. Payroll, leave calendars, and contracts sit on
              the company, not the organization.
            </p>
          </li>
        </ol>
      </section>

      <section className="intro-why" id="why">
        <p className="eyebrow">Why choose Mitt Arv HRMS</p>
        <h2>Built to stay in your control.</h2>
        <div className="intro-why-grid">
          <article>
            <h3>Self-hosted</h3>
            <p>
              One Compose file. Postgres, Redis, and object storage on a laptop — no cloud bus
              required.
            </p>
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
        <p className="eyebrow">Secure this organization</p>
        {/* <h2>Create the Instance Superadmin next.</h2> */}
        <h2>Create the Organization Superadmin next.</h2>
        <p className="lede">
          Email and password for whoever ran this install. SMTP and entities come after, in
          Superadmin.
        </p>
        <div className="hero-actions">
          <Button onClick={startSetup}>Begin setup</Button>
          <Button variant="ghost" onClick={startLogin}>
            Already an admin? Sign in
          </Button>
        </div>
      </section>

      <footer className="intro-foot">
        <p>A Mitt Arv product · AGPL-3.0-or-later</p>
      </footer>
    </div>
  );
}
