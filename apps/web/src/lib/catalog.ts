import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { HrmsModule } from "../lib/types";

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

export function useModuleCatalog() {
  const [modules, setModules] = useState<HrmsModule[]>([]);
  useEffect(() => {
    void api<{ success: true; data: HrmsModule[] }>("/api/catalog/modules").then((body) =>
      setModules(body.data),
    );
  }, []);
  return modules;
}
