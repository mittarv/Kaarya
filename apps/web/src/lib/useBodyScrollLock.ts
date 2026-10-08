import { useEffect } from "react";

let lockCount = 0;
let previousOverflow = "";

/**
 * Shared ref-counted body scroll lock.
 * Prevents multiple modals/drawers from clobbering body overflow when
 * opening or unmounting in arbitrary order.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;

    if (lockCount === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    lockCount++;

    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        document.body.style.overflow = previousOverflow;
        previousOverflow = "";
      }
    };
  }, [locked]);
}
