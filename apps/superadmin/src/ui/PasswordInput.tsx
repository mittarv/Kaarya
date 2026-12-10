import { useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  revealed?: boolean;
  onRevealedChange?: (next: boolean) => void;
};

function EyeIcon({ off }: { off?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      {off ? (
        <>
          <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path
            d="M10.6 10.7a2 2 0 0 0 2.7 2.7"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M9.9 5.2A10.9 10.9 0 0 1 12 5c7 0 10 7 10 7a18.4 18.4 0 0 1-4.2 4.8M6.1 6.1C3.4 8 2 12 2 12s3 7 10 7a10.5 10.5 0 0 0 4.1-.8"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <path
            d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
        </>
      )}
    </svg>
  );
}

export default function PasswordInput({ revealed, onRevealedChange, className, ...props }: Props) {
  const [internal, setInternal] = useState(false);
  const controlled = revealed !== undefined;
  const show = controlled ? Boolean(revealed) : internal;

  const toggle = () => {
    const next = !show;
    if (!controlled) {
      setInternal(next);
    }
    onRevealedChange?.(next);
  };

  return (
    <div className="password-field">
      <input {...props} className={className} type={show ? "text" : "password"} />
      <button
        type="button"
        className="password-toggle"
        onClick={toggle}
        aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
        title={show ? "Hide password" : "Show password"}
      >
        <EyeIcon off={show} />
      </button>
    </div>
  );
}
