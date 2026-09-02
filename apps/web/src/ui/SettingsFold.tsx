import { type ReactNode, useState } from "react";
import { ChevronDown } from "lucide-react";

type Props = {
  title: string;
  hint?: string;
  children: ReactNode;
  defaultOpen?: boolean;
};

export default function SettingsFold({ title, hint, children, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className={`card settings-fold${open ? " is-open" : ""}`}>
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
