import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { ELEGANT_COLOR_PRESETS, resolveColorPresets } from "./color-presets";
import type { ColorTokenDef } from "../lib/colors";
import type { HrmsModule } from "../lib/types";

type Preset = { id: string; name: string; values: Record<string, string> };

const FALLBACK_COLOR_CATALOG: ColorTokenDef[] = [
  { key: "primary", label: "Primary", required: true, auto: false },
  { key: "secondary", label: "Secondary", required: true, auto: false },
  { key: "accent", label: "Accent", required: true, auto: false },
  { key: "surface", label: "Surface", required: false, auto: true },
];

export function submitHandler(onSubmit: () => Promise<void>, setError: (value: string) => void) {
  return async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    try {
      await onSubmit();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  };
}

export function useColorCatalog() {
  const [catalog, setCatalog] = useState<ColorTokenDef[]>(FALLBACK_COLOR_CATALOG);
  const [presets, setPresets] = useState<Preset[]>(ELEGANT_COLOR_PRESETS);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ success: true; data: { catalog: ColorTokenDef[]; presets: Preset[] } }>(
      "/api/catalog/colors",
    )
      .then((body) => {
        setCatalog(body.data.catalog?.length ? body.data.catalog : FALLBACK_COLOR_CATALOG);
        setPresets(resolveColorPresets(body.data.presets));
      })
      .catch(() => {
        setCatalog(FALLBACK_COLOR_CATALOG);
        setPresets(ELEGANT_COLOR_PRESETS);
        setError("Could not load color catalog.");
      });
  }, []);

  return { catalog, presets, error };
}

export function useModuleCatalog() {
  const [modules, setModules] = useState<HrmsModule[]>([]);
  useEffect(() => {
    void api<{ success: true; data: HrmsModule[] }>("/api/catalog/modules").then((body) =>
      setModules(body.data),
    );
  }, []);
  return modules;
}
