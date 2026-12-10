import TypingLoader from "./TypingLoader";

type Props = {
  label?: string;
};

export default function AuthMethodsLoading({ label = "Checking sign-in options…" }: Props) {
  return (
    <div className="auth-methods-loading" role="status" aria-live="polite" aria-busy="true">
      <TypingLoader decorative />
      <p className="auth-methods-loading-text">{label}</p>
    </div>
  );
}
