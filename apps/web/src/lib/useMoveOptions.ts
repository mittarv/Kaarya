import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { MoveOptions } from "./employee-move";

/**
 * Other entities to move someone to. Null until loaded, without the permission, and when this is
 * the only active entity, so the tab and the button stay hidden.
 */
export const useMoveOptions = (canMove: boolean) => {
  const [options, setOptions] = useState<MoveOptions | null>(null);
  const load = useCallback(async () => {
    if (!canMove) return;
    // A failure only hides the action; the page itself does not depend on it.
    const body = await api<{ data: MoveOptions }>("/api/org/employees/move-options").catch(
      () => null,
    );
    setOptions(body?.data.entities.length ? body.data : null);
  }, [canMove]);
  useEffect(() => {
    void load();
  }, [load]);
  return { options, reload: load };
};
