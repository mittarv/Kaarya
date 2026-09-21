export type TenantBindingRepository = {
  get: (tenantId: string) => Promise<string | null>;
  /**
   * First writer wins. Returns the bound callback after the call
   * (created or pre-existing).
   */
  bindIfAbsent: (tenantId: string, tenantCallback: string) => Promise<string>;
};

export const callbacksMatch = (a: string, b: string) => a === b;
