type Props = {
  /** "md" for page/section loaders, "sm" for inline use next to button text. */
  size?: "md" | "sm";
  label?: string;
};

/** The one loading indicator for the app — bouncing dots, no logo, no ring spinner. */
export default function TypingLoader({ size = "md", label = "Loading" }: Props) {
  return (
    <div
      className={`typing-indicator${size === "sm" ? " is-sm" : ""}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="typing-circle" />
      <div className="typing-circle" />
      <div className="typing-circle" />
      {size === "md" ? (
        <>
          <div className="typing-shadow" />
          <div className="typing-shadow" />
          <div className="typing-shadow" />
        </>
      ) : null}
    </div>
  );
}
