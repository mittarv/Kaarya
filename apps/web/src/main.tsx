import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./app/App";
import { preventNumberInputWheel } from "./lib/number-input";
import { initTheme } from "./lib/theme";
import "./index.css";
import "@hrms/config/tailwind/dropdowns.css";

initTheme();
preventNumberInputWheel();

const container = document.getElementById("root");
if (!container) {
  throw new Error("Missing #root element in index.html");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
