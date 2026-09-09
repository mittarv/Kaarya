type Props = {
  label?: string;
  fullPage?: boolean;
  showText?: boolean;
  /** Brand logo for full-page loads; spinner for in-card/section loads. */
  variant?: "brand" | "spinner";
};

/** Loading indicator — Mitt Arv logo for page loads, spinner inside panels. */
export default function LoadingMark({
  label = "Loading",
  fullPage = false,
  showText = true,
  variant,
}: Props) {
  const useBrand = variant === "brand" || (variant === undefined && fullPage);

  return (
    <div
      className={`loading-mark ${fullPage ? "is-fullpage" : ""} ${showText ? "has-text" : ""} ${useBrand ? "is-brand" : "is-spinner"}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {useBrand ? (
        <img src="/brand/mittarv-logo.svg" alt="" height={55} />
      ) : (
        <span className="loading-spinner" aria-hidden />
      )}
      {showText ? <p>{label}</p> : <span className="sr-only">{label}</span>}
    </div>
  );
}
