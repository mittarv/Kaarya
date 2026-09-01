type Props = {
  label?: string;
};

export default function AuthMethodsLoading({ label = "Checking sign-in options…" }: Props) {
  return (
    <div className="auth-methods-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="auth-methods-loading-bars" aria-hidden="true">
        <span className="auth-methods-loading-bar" />
        <span className="auth-methods-loading-bar is-short" />
      </div>
      <p className="auth-methods-loading-text">{label}</p>
    </div>
  );
}
