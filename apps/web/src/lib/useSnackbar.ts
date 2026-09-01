import { useCallback, useEffect, useState } from "react";

export type SnackbarState = {
  kind: "success" | "error";
  text: string;
} | null;

export function useSnackbar(durationMs = 3200) {
  const [snackbar, setSnackbar] = useState<SnackbarState>(null);

  useEffect(() => {
    if (!snackbar) return;
    const timer = window.setTimeout(() => setSnackbar(null), durationMs);
    return () => window.clearTimeout(timer);
  }, [snackbar, durationMs]);

  const showSuccess = useCallback((text: string) => {
    if (!text.trim()) return;
    setSnackbar({ kind: "success", text });
  }, []);

  const showError = useCallback((text: string) => {
    if (!text.trim()) return;
    setSnackbar({ kind: "error", text });
  }, []);

  const clear = useCallback(() => setSnackbar(null), []);

  return { snackbar, showSuccess, showError, clear, setSnackbar };
}
