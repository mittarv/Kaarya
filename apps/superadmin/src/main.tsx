import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppSnackbarProvider } from "@hrms/snackbar";
import App from "./app/App";
import "./index.css";
import "@hrms/config/tailwind/dropdowns.css";

document.documentElement.dataset.theme = "light";
document.documentElement.dataset.themePref = "light";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Missing #root element in index.html");
}

createRoot(container).render(
  <StrictMode>
    <AppSnackbarProvider>
      <App />
    </AppSnackbarProvider>
  </StrictMode>,
);
