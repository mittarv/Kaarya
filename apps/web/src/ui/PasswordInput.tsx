import { Eye, EyeOff } from "lucide-react";
import { useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  revealed?: boolean;
  onRevealedChange?: (next: boolean) => void;
};

export default function PasswordInput({ revealed, onRevealedChange, className, ...props }: Props) {
  const [internal, setInternal] = useState(false);
  const show = revealed ?? internal;
  const setShow = (next: boolean) => {
    if (revealed === undefined) {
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
        onClick={() => setShow(!show)}
        aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
      >
        {show ? <EyeOff size={18} strokeWidth={2} /> : <Eye size={18} strokeWidth={2} />}
      </button>
    </div>
  );
}
