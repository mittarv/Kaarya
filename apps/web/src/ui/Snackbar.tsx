import { CircleAlert, CircleCheck } from "lucide-react";
import type { SnackbarState } from "../lib/useSnackbar";

type Props = {
  message: SnackbarState;
};

export default function Snackbar({ message }: Props) {
  if (!message?.text?.trim()) return null;
  const Icon = message.kind === "success" ? CircleCheck : CircleAlert;
  return (
    <div className={`app-snackbar is-${message.kind}`} role="status" aria-live="polite">
      <span className="app-snackbar-icon" aria-hidden>
        <Icon size={18} strokeWidth={2.2} />
      </span>
      <p>{message.text}</p>
    </div>
  );
}
