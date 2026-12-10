import TypingLoader from "./TypingLoader";
import { createPortal } from "react-dom";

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
  const loader = (
    <div
      className={`loading-mark ${fullPage ? "is-fullpage" : ""} ${showText ? "has-text" : ""}`}
      style={
        fullPage
          ? {
              position: "fixed",
              inset: 0,
              zIndex: 9999,
              display: "grid",
              placeItems: "center",
              placeContent: "center",
              justifyItems: "center",
              textAlign: "center",
              gap: "0.75rem",
              minHeight: "100svh",
              width: "100%",
              margin: 0,
              padding: "1.5rem",
              boxSizing: "border-box",
              background: "var(--bg, #f7f8fc)",
            }
          : undefined
      }
      role="status"
      aria-live="polite"
    >
      <TypingLoader decorative />
      {showText ? <p>{label}</p> : <span className="sr-only">{label}</span>}
    </div>
  );

  return fullPage ? createPortal(loader, document.body) : loader;
}
