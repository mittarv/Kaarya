import { Eye, EyeOff } from "lucide-react";
import { useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  revealed?: boolean;
  onRevealedChange?: (next: boolean) => void;
};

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
        {/* Eye = currently hidden (click to show). EyeOff = currently visible (click to hide). */}
        {show ? <EyeOff size={18} strokeWidth={2} /> : <Eye size={18} strokeWidth={2} />}
      </button>
    </div>
  );
}
