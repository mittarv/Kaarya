type Props = {
  label?: string;
  fullPage?: boolean;
};

/** Mitt Arv logo-only loading indicator. */
export default function LoadingMark({ label = "Loading", fullPage = false }: Props) {
  return (
    <div
      className={`loading-mark ${fullPage ? "is-fullpage" : ""}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <img src="/brand/mittarv-logo.svg" alt="" width={40} height={40} />
      <span className="sr-only">{label}</span>
    </div>
  );
}
