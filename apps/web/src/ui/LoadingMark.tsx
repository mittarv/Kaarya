type Props = {
  label?: string;
  fullPage?: boolean;
  showText?: boolean;
};

/** Mitt Arv loading indicator — matches boot-screen styling across web and superadmin. */
export default function LoadingMark({
  label = "Loading",
  fullPage = false,
  showText = true,
}: Props) {
  return (
    <div
      className={`loading-mark ${fullPage ? "is-fullpage" : ""} ${showText ? "has-text" : ""}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <img src="/brand/mittarv-logo.svg" alt="" width={46} height={46} />
      {showText ? <p>{label}</p> : <span className="sr-only">{label}</span>}
    </div>
  );
}
