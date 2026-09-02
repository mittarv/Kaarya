import type { SnackbarState } from "../lib/useSnackbar";

type Props = {
  message: SnackbarState;
};

export default function Snackbar({ message }: Props) {
  if (!message?.text?.trim()) return null;
  return (
    <div className={`app-snackbar is-${message.kind}`} role="status" aria-live="polite">
      <p>{message.text}</p>
    </div>
  );
}
