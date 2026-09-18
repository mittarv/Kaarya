import { applyColorScheme, type ColorScheme } from "./colors";

type SetupStatus = {
  colorScheme?: ColorScheme | null;
};

export const applyPublicBranding = async (scheme?: ColorScheme | null) => {
  if (scheme) {
    applyColorScheme(scheme);
    return scheme;
  }
  try {
    const body = (await fetch("/api/setup/status").then((res) => res.json())) as {
      data?: SetupStatus;
    };
    const next = body.data?.colorScheme ?? null;
    applyColorScheme(next);
    return next;
  } catch {
    return null;
  }
};
