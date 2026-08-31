import { reapplyColorScheme } from "./colors";

export type ThemePreference = "light" | "dark" | "system";

const STORAGE_KEY = "hrms_theme";

export const THEME_OPTIONS: Array<{ id: ThemePreference; label: string; hint: string }> = [
  { id: "light", label: "Light", hint: "Bright and easy to read." },
  { id: "dark", label: "Dark", hint: "Low glare for night use." },
  { id: "system", label: "System", hint: "Follow your device setting." },
];

export const readThemePreference = (): ThemePreference => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw;
  }
  return "system";
};

export const resolvedTheme = (
  preference: ThemePreference = readThemePreference(),
): "light" | "dark" => {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

export const applyThemePreference = (preference: ThemePreference) => {
  localStorage.setItem(STORAGE_KEY, preference);
  const resolved = resolvedTheme(preference);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = preference;
  reapplyColorScheme();
  window.dispatchEvent(new CustomEvent("hrms-theme-change", { detail: { preference, resolved } }));
  return resolved;
};

export const initTheme = () => {
  applyThemePreference(readThemePreference());
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    if (readThemePreference() === "system") {
      applyThemePreference("system");
    }
  };
  media.addEventListener("change", onChange);
};
