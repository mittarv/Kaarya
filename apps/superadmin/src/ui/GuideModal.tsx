import { useEffect, type ReactNode } from "react";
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

  return (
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
          {/* Close text replaced with X */}
          {/* <button type="button" className="text-btn" onClick={onClose}>Close</button> */}
          <CloseX onClick={onClose} />
        </div>
        <div className="guide-modal-body">{children}</div>
        {confirmLabel ? (
          <div className="hero-actions">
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
          Google account → Security → 2-Step Verification → App passwords. Name it “Mitt Arv HRMS”
          and copy the 16-character password.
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
          {/* Instance admin always signs in with email and password. SMTP lives in the database so you
          can change it later from Instance Admin — it is not stuck in a .env file. */}
          Organization Superadmin always signs in with email and password. SMTP lives in the
          database so you can change it later from Organization Admin — it is not stuck in a .env
          file.
        </p>
      </li>
    </ol>
  );
}

export function GoogleGuide({ redirectUri }: { redirectUri: string }) {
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
        <h3>Add this authorized redirect URI</h3>
        <p>Paste it exactly. Google will refuse sign-in if it does not match.</p>
        <code className="guide-copy">{redirectUri}</code>
      </li>
      <li>
        <h3>Copy Client ID and Client Secret</h3>
        <p>
          {/* Paste both here. They are stored encrypted on this instance. Org admins and employees then
          see Google on the login screen. Instance admin never uses Google — only email and
          password. */}
          Paste both here. They are stored encrypted on this organization. Entity admins and
          employees then see Google on the login screen. Organization Superadmin never uses Google —
          only email and password.
        </p>
      </li>
      <li>
        <h3>You can add this later</h3>
        <p>
          {/* Start with email and password only, then turn Google on from the organization card. If you
          choose Google only, the login screen shows only Continue with Google. */}
          Start with email and password only, then turn Google on from the entity card. If you
          choose Google only, the login screen shows only Continue with Google.
        </p>
      </li>
    </ol>
  );
}
