import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconEye, IconFileText, IconLock, IconUnlock, IconTrash } from "../admin/icons";

export type PolicyActionsMenuProps = {
  anchorEl: HTMLElement | null;
  policyTitle: string;
  policyStatus: string;
  onView: () => void;
  onPublishNewVersion: () => void;
  onToggleStatus: () => void;
  onDelete: () => void;
  onClose: () => void;
};

export default function PolicyActionsMenu({
  anchorEl,
  policyTitle,
  policyStatus,
  onView,
  onPublishNewVersion,
  onToggleStatus,
  onDelete,
  onClose,
}: PolicyActionsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const updatePosition = () => {
      if (!anchorEl || !menuRef.current) return;
      const rect = anchorEl.getBoundingClientRect();
      const menu = menuRef.current;
      const menuWidth = menu.offsetWidth || 200;
      const menuHeight = menu.offsetHeight || 168;

      let top = rect.bottom + 4;
      // If menu would overflow the bottom of the viewport, flip to open upwards
      if (top + menuHeight > window.innerHeight - 10) {
        top = Math.max(10, rect.top - menuHeight - 4);
      }

      // Align right edge of menu to right edge of button
      let left = rect.right - menuWidth;
      if (left < 10) left = 10;
      if (left + menuWidth > window.innerWidth - 10) {
        left = window.innerWidth - menuWidth - 10;
      }

      setCoords({ top, left });
    };

    updatePosition();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        anchorEl &&
        !anchorEl.contains(target)
      ) {
        onClose();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        anchorEl?.focus();
      }
    };

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [anchorEl, onClose]);

  const isActive = policyStatus === "active";

  return createPortal(
    <div
      ref={menuRef}
      className="policies-actions-menu"
      role="menu"
      aria-label={`${policyTitle} actions`}
      style={{
        position: "fixed",
        top: coords ? `${coords.top}px` : "-9999px",
        left: coords ? `${coords.left}px` : "-9999px",
        zIndex: 9999,
        opacity: coords ? 1 : 0,
        visibility: coords ? "visible" : "hidden",
      }}
    >
      <button
        type="button"
        role="menuitem"
        className="policies-actions-item"
        onClick={() => {
          onClose();
          onView();
        }}
      >
        <IconEye width={16} height={16} className="policies-actions-icon" aria-hidden />
        <span>View</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="policies-actions-item"
        onClick={() => {
          onClose();
          onPublishNewVersion();
        }}
      >
        <IconFileText width={16} height={16} className="policies-actions-icon" aria-hidden />
        <span>Publish New Version</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="policies-actions-item"
        onClick={() => {
          onClose();
          onToggleStatus();
        }}
      >
        {isActive ? (
          <>
            <IconLock width={16} height={16} className="policies-actions-icon" aria-hidden />
            <span>Deactivate</span>
          </>
        ) : (
          <>
            <IconUnlock width={16} height={16} className="policies-actions-icon" aria-hidden />
            <span>Activate</span>
          </>
        )}
      </button>

      <button
        type="button"
        role="menuitem"
        className="policies-actions-item is-danger"
        onClick={() => {
          onClose();
          onDelete();
        }}
      >
        <IconTrash width={16} height={16} className="policies-actions-icon" aria-hidden />
        <span>Delete</span>
      </button>
    </div>,
    document.body,
  );
}
