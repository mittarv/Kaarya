import { useCallback, useEffect, useRef } from "react";

/** Open dialogs, oldest first. Only the last one reacts to Escape. */
const layers: object[] = [];

/**
 * Registers a dialog while it is open and reports whether it is the topmost one.
 * Every open dialog listens for Escape on `window`, so without this one key press
 * would close a whole stack.
 */
export function useModalLayer(open: boolean) {
  const token = useRef<object>({});

  useEffect(() => {
    if (!open) return;
    const me = token.current;
    layers.push(me);
    return () => {
      const index = layers.lastIndexOf(me);
      if (index >= 0) layers.splice(index, 1);
    };
  }, [open]);

  return useCallback(() => layers[layers.length - 1] === token.current, []);
}
