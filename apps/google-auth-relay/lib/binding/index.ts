import { createFileBindingRepository } from "./file";
import { createMemoryBindingRepository } from "./memory";
import type { TenantBindingRepository } from "./types";

export type { TenantBindingRepository } from "./types";
export { callbacksMatch } from "./types";
export { createMemoryBindingRepository } from "./memory";
export { createFileBindingRepository } from "./file";

let singleton: TenantBindingRepository | null = null;

export const getBindingRepository = (bindingStorePath?: string): TenantBindingRepository => {
  if (singleton) {
    return singleton;
  }
  singleton = bindingStorePath
    ? createFileBindingRepository(bindingStorePath)
    : createMemoryBindingRepository();
  return singleton;
};

/** Test helper */
export const resetBindingRepository = () => {
  singleton = null;
};
