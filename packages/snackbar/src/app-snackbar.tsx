import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./snackbar.css";

const SNACKBAR_DURATION_MS = 5_000;

type SnackbarKind = "success" | "error";

type SnackbarMessage = {
  kind: SnackbarKind;
  title: string;
  description?: string;
};

type ShowMessage = (title: string, description?: string) => void;

type AppSnackbarContextValue = {
  showSuccess: ShowMessage;
  showError: ShowMessage;
  clear: () => void;
};

const AppSnackbarContext = createContext<AppSnackbarContextValue | null>(null);

export function AppSnackbarProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<SnackbarMessage | null>(null);
  const show = useCallback((kind: SnackbarKind, title: string, description?: string) => {
    const trimmedTitle = title?.trim();
    if (trimmedTitle) {
      setMessage({ kind, title: trimmedTitle, description: description?.trim() });
    }
  }, []);
  const value = useMemo<AppSnackbarContextValue>(
    () => ({
      showSuccess: (title, description) => show("success", title, description),
      showError: (title, description) => show("error", title, description),
      clear: () => setMessage(null),
    }),
    [show],
  );

  const dismiss = useCallback((dismissed: SnackbarMessage) => {
    setMessage((current) => (current === dismissed ? null : current));
  }, []);

  return (
    <AppSnackbarContext.Provider value={value}>
      {children}
      {typeof document !== "undefined" &&
        createPortal(<Snackbar message={message} dismiss={dismiss} />, document.body)}
    </AppSnackbarContext.Provider>
  );
}

export function useAppSnackbar() {
  const context = useContext(AppSnackbarContext);
  if (!context) {
    throw new Error("useAppSnackbar must be used within AppSnackbarProvider");
  }
  return context;
}

function Snackbar({
  message,
  dismiss,
}: {
  message: SnackbarMessage | null;
  dismiss: (message: SnackbarMessage) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!message) {
      setHovered(false);
      setFocused(false);
      return;
    }
    if (hovered || focused) return;

    const timer = window.setTimeout(() => dismiss(message), SNACKBAR_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [dismiss, focused, hovered, message]);

  const copy = message && (
    <>
      <span className="karya-snackbar-title">{message.title}</span>
      {message.description && (
        <span className="karya-snackbar-description">{message.description}</span>
      )}
    </>
  );

  return (
    <div
      className="karya-snackbar"
      data-kind={message?.kind}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {message && (
        <svg className="karya-snackbar-icon" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="10" fill="currentColor" stroke="none" />
          {message.kind === "success" ? (
            <path d="m6.5 10 2.2 2.2 4.8-4.8" />
          ) : (
            <path d="M10 5.8v4.8m0 3.1h.01" />
          )}
        </svg>
      )}
      <div className="karya-snackbar-copy">
        <div role="status" aria-atomic="true">
          {message?.kind === "success" ? copy : null}
        </div>
        <div role="alert" aria-atomic="true">
          {message?.kind === "error" ? copy : null}
        </div>
      </div>
      {message && (
        <button
          className="karya-snackbar-close"
          type="button"
          aria-label="Dismiss notification"
          onClick={() => {
            setHovered(false);
            setFocused(false);
            dismiss(message);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4 4 8 8m0-8-8 8" />
          </svg>
        </button>
      )}
    </div>
  );
}
