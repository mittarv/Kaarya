import { reapplyColorScheme } from "./colors";

export type ThemePreference = "light" | "dark";

const STORAGE_KEY = "hrms_theme";

export const THEME_OPTIONS: Array<{ id: ThemePreference; label: string; hint: string }> = [
  { id: "light", label: "Light", hint: "Bright workspace for daytime use." },
  // { id: "dark", label: "Dark", hint: "Lower glare for evening work." },
];

export const readThemePreference = (): ThemePreference => {
  return "light";
};

export const resolvedTheme = (_preference: ThemePreference = "light"): "light" | "dark" => {
  return "light";
};

export const applyThemePreference = (_preference?: ThemePreference) => {
  const resolved = "light";
  localStorage.setItem(STORAGE_KEY, "light");
  document.documentElement.dataset.theme = "light";
  document.documentElement.dataset.themePref = "light";
  reapplyColorScheme();
  window.dispatchEvent(
    new CustomEvent("hrms-theme-change", { detail: { preference: resolved, resolved } }),
  );
  return resolved;
};

export const initTheme = () => {
  localStorage.setItem(STORAGE_KEY, "light");
  applyThemePreference("light");
};
