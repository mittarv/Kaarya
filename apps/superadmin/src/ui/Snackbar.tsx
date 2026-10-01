import { createPortal } from "react-dom";
import type { SnackbarState } from "../lib/useSnackbar";

type Props = {
  message: SnackbarState;
};

export default function Snackbar({ message }: Props) {
  if (!message?.text?.trim()) return null;
  return createPortal(
    <div className={`app-snackbar is-${message.kind}`} role="status" aria-live="polite">
      <p>{message.text}</p>
    </div>,
    document.body,
  );
}
