import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

export default function StructureActionPopover({
  children,
  label,
}: {
  children: ReactNode;
  label?: string;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>();

  useLayoutEffect(() => {
    const anchor = document.querySelector<HTMLButtonElement>(
      '.dept-kebab-btn[aria-expanded="true"]',
    );
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const width = menu.offsetWidth || 148;
      const height = menu.offsetHeight;
      const below = rect.bottom + 4;
      setStyle({
        position: "fixed",
        top: below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 4) : below,
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        right: "auto",
        zIndex: 11000,
      });
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, []);

  return createPortal(
    <div
      ref={menuRef}
      className="dept-action-popover"
      role="menu"
      aria-label={label}
      style={style}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}
