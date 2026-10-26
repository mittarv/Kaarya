import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Button from "./Button";

type Props = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  confirmLabel?: string | null;
  size?: "md" | "xl";
};

function CloseX({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="admin-modal-close" onClick={onClick} aria-label="Close">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path
          d="M18 6L6 18M6 6l12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}

export default function GuideModal({
  title,
  children,
  onClose,
  confirmLabel = "Got it",
  size = "md",
}: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="guide-overlay" role="presentation" onClick={onClose}>
      <div
        className={`guide-modal${size === "xl" ? " guide-modal-xl" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="guide-modal-head">
          <h2 id="guide-title">{title}</h2>
          <CloseX onClick={onClose} />
        </div>
        <div className="guide-modal-body">{children}</div>
        {confirmLabel ? (
          <div className="form-save-actions">
            <Button onClick={onClose}>{confirmLabel}</Button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

export function SmtpGuide() {
  return (
    <ol className="guide-steps">
      <li>
        {/* <h3>Use a mailbox this instance can send from</h3> */}
        <h3>Use a mailbox this organization can send from</h3>
        <p>
          Invites, welcomes, and payroll notices go through this SMTP account. Gmail works with an
          app password. A company mail server works too.
        </p>
      </li>
      <li>
        <h3>If you use Gmail</h3>
        <p>Turn on 2-Step Verification for the Google account, then create an App password.</p>
        <p>
          Google account → Security → 2-Step Verification → App passwords. Name it “Kaarya” and copy
          the 16-character password.
        </p>
        <p>
          Host <code>smtp.gmail.com</code>, port <code>587</code>. Username and From email are the
          Gmail address. Password is the app password, not the normal login password.
        </p>
      </li>
      <li>
        {/* <h3>Save it on this instance</h3> */}
        <h3>Save it on this organization</h3>
        <p>
          Organization Superadmin and UAM members sign in with Google at /superadmin. SMTP lives in
          the database so you can change it later from Organization Admin — it is not stuck in a
          .env file.
        </p>
      </li>
    </ol>
  );
}

export function GoogleGuide({
  redirectUri,
  redirectUris,
}: {
  redirectUri?: string;
  redirectUris?: string[];
}) {
  const uris = redirectUris?.length ? redirectUris : redirectUri ? [redirectUri] : [];
  return (
    <ol className="guide-steps">
      <li>
        <h3>Default: shared auth relay (no Google Console work here)</h3>
        <p>
          Organization Superadmin sign-in works out of the box through MittArv’s shared Google auth
          relay when <code>GOOGLE_AUTH_RELAY_URL</code> is set. You do not register a redirect URI
          in Google Cloud for each install — the relay owns the only registered callback.
        </p>
      </li>
      <li>
        <h3>Optional: use your own Google OAuth client</h3>
        <p>
          Create an OAuth client in Google Cloud Console → APIs &amp; Services → Credentials →
          Create credentials → OAuth client ID (Web application). This overrides the relay for Org
          Admin sign-in until you clear the credentials.
        </p>
      </li>
      <li>
        <h3>Add these authorized redirect URIs (own OAuth only)</h3>
        <p>
          Paste both exactly on <em>your</em> Google Cloud client. Not needed for relay mode. Google
          will refuse own-OAuth sign-in if either does not match.
        </p>
        {uris.map((uri) => (
          <code key={uri} className="guide-copy">
            {uri}
          </code>
        ))}
      </li>
      <li>
        <h3>Copy Client ID and Client Secret</h3>
        <p>
          Paste both on the Authentication page. They are stored encrypted. Org Admin then uses this
          client instead of the relay. Entity admins/employees use per-entity credentials (or these
          instance credentials as a fallback) — never the relay.
        </p>
      </li>
      <li>
        <h3>Fall back to the relay anytime</h3>
        <p>
          Use “Use shared relay” on the Authentication page (or remove <code>GOOGLE_CLIENT_ID</code>{" "}
          / <code>GOOGLE_CLIENT_SECRET</code> from the API env) to clear the override.
        </p>
      </li>
    </ol>
  );
}
