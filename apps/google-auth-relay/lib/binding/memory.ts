import type { TenantBindingRepository } from "./types";

export const createMemoryBindingRepository = (
  seed: Record<string, string> = {},
): TenantBindingRepository => {
  const store = new Map<string, string>(Object.entries(seed));

  return {
    get: async (tenantId) => store.get(tenantId) ?? null,
    bindIfAbsent: async (tenantId, tenantCallback) => {
      const existing = store.get(tenantId);
      if (existing !== undefined) {
        return existing;
      }
      store.set(tenantId, tenantCallback);
      return tenantCallback;
    },
  };
};
