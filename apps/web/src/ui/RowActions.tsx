import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  CalendarDays,
  Check,
  CircleCheck,
  Ellipsis,
  Eye,
  FileSpreadsheet,
  FileText,
  PencilLine,
  Shield,
  Trash2,
  X,
} from "lucide-react";

const actions = {
  view: { label: "View", Icon: Eye, tone: "neutral" },
  edit: { label: "Edit", Icon: PencilLine, tone: "primary" },
  deactivate: { label: "Deactivate", Icon: Ban, tone: "danger" },
  activate: { label: "Activate", Icon: CircleCheck, tone: "success" },
  delete: { label: "Delete", Icon: Trash2, tone: "danger" },
  approve: { label: "Approve", Icon: Check, tone: "success" },
  reject: { label: "Reject", Icon: X, tone: "danger" },
  cancel: { label: "Cancel", Icon: Ban, tone: "danger" },
  access: { label: "Access", Icon: Shield, tone: "primary" },
  payslips: { label: "Payslips (PDF)", Icon: FileText, tone: "neutral" },
  sheet: { label: "Payroll sheet (CSV)", Icon: FileSpreadsheet, tone: "neutral" },
  leave: { label: "Leave days", Icon: CalendarDays, tone: "primary" },
};

export type RowAction = {
  kind: keyof typeof actions;
  label?: string;
} & ({ onSelect: () => void; href?: never } | { href: string; onSelect?: () => void });

type Props = {
  items: RowAction[];
  subject: string;
  /** Page toolbars: a full-size button with this content that always opens a menu. */
  trigger?: ReactNode;
  disabled?: boolean;
};

export default function RowActions({ items, subject, trigger: triggerContent, disabled }: Props) {
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{
    right: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  }>();

  const close = (restoreFocus: boolean) => {
    setPosition(undefined);
    if (restoreFocus) trigger.current?.focus();
  };

  const toggle = (last = false) => {
    if (position) {
      close(true);
      return;
    }
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const openAbove = below < items.length * 36 + 8 && above > below;
    setPosition({
      right: Math.max(8, window.innerWidth - rect.right),
      ...(openAbove ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      maxHeight: Math.max(0, (openAbove ? above : below) - 4),
    });
    requestAnimationFrame(() => {
      const options = menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
      if (options?.length) options[last ? options.length - 1 : 0].focus();
    });
  };

  useEffect(() => {
    if (!position) return;
    const dismissOutside = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        (menu.current?.contains(target) || trigger.current?.contains(target))
      )
        return;
      setPosition(undefined);
    };
    document.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("scroll", dismissOutside, true);
    window.addEventListener("resize", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("scroll", dismissOutside, true);
      window.removeEventListener("resize", dismissOutside);
    };
  }, [position]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.stopPropagation();
      if (event.key === "Escape") event.preventDefault();
      close(true);
      return;
    }
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    const active = options.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? options.length - 1
          : (active + step + options.length) % options.length;
    options[next]?.focus();
  };

  const renderItem = (item: RowAction, inMenu: boolean) => {
    const { Icon, tone, label: defaultLabel } = actions[item.kind];
    const label = item.label ?? defaultLabel;
    const props = {
      className: inMenu ? "row-action-menu-item" : "row-action-button",
      "data-tone": tone,
      role: inMenu ? "menuitem" : undefined,
      tabIndex: inMenu ? -1 : undefined,
      "aria-label": inMenu ? undefined : `${label} ${subject}`,
      title: inMenu ? undefined : label,
      onClick: () => {
        if (inMenu) close(true);
        item.onSelect?.();
      },
      children: (
        <>
          <Icon size={16} aria-hidden />
          {inMenu && <span>{label}</span>}
        </>
      ),
    };
    return item.href ? (
      <a key={item.kind} {...props} href={item.href} />
    ) : (
      <button key={item.kind} {...props} type="button" />
    );
  };

  if (!items.length) return null;
  return (
    <span className="row-actions" onClick={(event) => event.stopPropagation()}>
      {items.length === 1 && !triggerContent ? (
        renderItem(items[0], false)
      ) : (
        <>
          <button
            ref={trigger}
            type="button"
            className={triggerContent ? "btn ghost" : "row-action-button"}
            disabled={disabled}
            aria-label={triggerContent ? subject : `Actions for ${subject}`}
            title={triggerContent ? undefined : "Actions"}
            aria-haspopup="menu"
            aria-expanded={Boolean(position)}
            aria-controls={position ? menuId : undefined}
            onClick={() => toggle()}
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              if (!position) toggle(event.key === "ArrowUp");
            }}
          >
            {triggerContent ?? <Ellipsis size={18} aria-hidden />}
          </button>
          {position &&
            createPortal(
              <div
                ref={menu}
                id={menuId}
                role="menu"
                aria-label={`Actions for ${subject}`}
                className="row-action-menu"
                style={position}
                onKeyDown={onMenuKeyDown}
              >
                {items.map((item) => renderItem(item, true))}
              </div>,
              document.body,
            )}
        </>
      )}
    </span>
  );
}
