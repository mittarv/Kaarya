/**
 * Trust-on-first-use callback binding.
 * Returns the bound callback on success, or a rejection reason.
 */
export const resolveTenantCallback = async (input: {
  get: (tenantId: string) => Promise<string | null>;
  bindIfAbsent: (tenantId: string, tenantCallback: string) => Promise<string>;
  tenantId: string;
  tenantCallback: string;
}): Promise<{ ok: true; callback: string } | { ok: false; reason: string }> => {
  const bound = await input.bindIfAbsent(input.tenantId, input.tenantCallback);
  if (bound !== input.tenantCallback) {
    return {
      ok: false,
      reason: "tenant_callback does not match the binding established for this tenant_id",
    };
  }
  return { ok: true, callback: bound };
};
