import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import Button from "./Button";

type Props = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  confirmLabel?: string | null;
  className?: string;
};

export default function GuideModal({
  title,
  children,
  onClose,
  confirmLabel = "Got it",
  className,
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

  return (
    <div className="guide-overlay" role="presentation" onClick={onClose}>
      <div
        className={`guide-modal${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="guide-modal-head">
          <h2 id="guide-title">{title}</h2>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="guide-modal-body">{children}</div>
        {confirmLabel ? (
          <div className="form-save-actions">
            <Button onClick={onClose}>{confirmLabel}</Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function SmtpGuide() {
  return (
    <ol className="guide-steps">
      <li>
        <h3>Use a mailbox this instance can send from</h3>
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
        <h3>Save it on this instance</h3>
        <p>
          Platform Superadmin signs in with Google at /superadmin. SMTP lives in the database so you
          can change it later from Superadmin — it is not stuck in a .env file.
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
        <h3>Create an OAuth client in Google Cloud</h3>
        <p>
          Open Google Cloud Console → APIs &amp; Services → Credentials → Create credentials → OAuth
          client ID. Application type: Web application.
        </p>
      </li>
      <li>
        <h3>Add these authorized redirect URIs</h3>
        <p>Paste both exactly. Google will refuse sign-in if either does not match.</p>
        {uris.map((uri) => (
          <code key={uri} className="guide-copy">
            {uri}
          </code>
        ))}
      </li>
      <li>
        <h3>Copy Client ID and Client Secret</h3>
        <p>
          Paste both here. They are stored encrypted. Entity admins and employees then see Google on
          the login screen when the entity turns it on. Platform Superadmin and UAM members sign in
          with Google at /superadmin.
        </p>
      </li>
      <li>
        <h3>You can add this later</h3>
        <p>
          Start with email one-time codes, then turn Google on from the entity card. Instance login
          uses these credentials as soon as they are saved.
        </p>
      </li>
    </ol>
  );
}
