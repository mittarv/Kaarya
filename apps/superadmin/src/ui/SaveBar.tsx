import type { ReactNode } from "react";
import Button from "./Button";

type Props = {
  dirty: boolean;
  saving?: boolean;
  onDiscard: () => void;
  onSave?: () => void;
  saveLabel?: string;
  discardLabel?: string;
  extra?: ReactNode;
  saveType?: "button" | "submit";
};

export default function SaveBar({
  dirty,
  saving = false,
  onDiscard,
  onSave,
  saveLabel = "Save changes",
  discardLabel = "Discard",
  extra,
  saveType = "button",
}: Props) {
  return (
    <div className="sa-savebar">
      {extra}
      <span className="sa-mute">{dirty ? "You have unsaved changes." : ""}</span>
      <Button type="button" variant="ghost" disabled={!dirty || saving} onClick={onDiscard}>
        {discardLabel}
      </Button>
      <Button
        type={saveType}
        className="admin-btn-primary"
        disabled={!dirty || saving}
        onClick={saveType === "button" ? onSave : undefined}
      >
        {saving ? "Saving…" : saveLabel}
      </Button>
    </div>
  );
}
