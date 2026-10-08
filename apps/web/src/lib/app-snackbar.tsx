import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useSnackbar } from "./useSnackbar";
import Snackbar from "../ui/Snackbar";

type AppSnackbarContextValue = {
  showSuccess: (text: string) => void;
  showError: (text: string) => void;
  clear: () => void;
};

const AppSnackbarContext = createContext<AppSnackbarContextValue | null>(null);

export function AppSnackbarProvider({ children }: { children: ReactNode }) {
  const { snackbar, showSuccess, showError, clear } = useSnackbar();
  const value = useMemo(() => ({ showSuccess, showError, clear }), [showSuccess, showError, clear]);
  return (
    <AppSnackbarContext.Provider value={value}>
      <Snackbar message={snackbar} />
      {children}
    </AppSnackbarContext.Provider>
  );
}

export function useAppSnackbar() {
  const context = useContext(AppSnackbarContext);
  if (!context) {
    throw new Error("useAppSnackbar must be used within AppSnackbarProvider");
  }
  return context;
}
