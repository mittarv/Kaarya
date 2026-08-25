import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { ColorTokenDef } from "../lib/colors";
import type { HrmsModule } from "../lib/types";

type Preset = { id: string; name: string; values: Record<string, string> };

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
  const [catalog, setCatalog] = useState<ColorTokenDef[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ success: true; data: { catalog: ColorTokenDef[]; presets: Preset[] } }>(
      "/api/catalog/colors",
    )
      .then((body) => {
        setCatalog(body.data.catalog);
        setPresets(body.data.presets);
      })
      .catch(() => setError("Could not load color catalog."));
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
