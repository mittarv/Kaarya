import TypingLoader from "./TypingLoader";

type Props = {
  label?: string;
  fullPage?: boolean;
  showText?: boolean;
};

/** Loading indicator — the typing-dots loader, used for every page and panel load. */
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
      <TypingLoader />
      {showText ? <p>{label}</p> : <span className="sr-only">{label}</span>}
    </div>
  );
}
