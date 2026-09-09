import { type ReactNode, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

type Props = {
  title: string;
  hint?: string;
  children: ReactNode;
  defaultOpen?: boolean;
  /** When this becomes true, expand the fold (e.g. entering edit mode). */
  openWhen?: boolean;
  /** Nested inside another card — drops outer card chrome. */
  nested?: boolean;
};

export default function SettingsFold({
  title,
  hint,
  children,
  defaultOpen = false,
  openWhen = false,
  nested = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen || openWhen);

  useEffect(() => {
    if (openWhen) {
      setOpen(true);
    }
  }, [openWhen]);

  return (
    <section
      className={`${nested ? "settings-fold settings-fold-nested" : "card settings-fold"}${open ? " is-open" : ""}`}
    >
      <button
        type="button"
        className="settings-fold-trigger"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="settings-fold-copy">
          <strong>{title}</strong>
          {hint ? <small className="hint">{hint}</small> : null}
        </span>
        <ChevronDown size={18} strokeWidth={2.2} aria-hidden />
      </button>
      {open ? <div className="settings-fold-body">{children}</div> : null}
    </section>
  );
}
