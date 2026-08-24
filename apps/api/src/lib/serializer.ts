import type { AuthContext } from "./context.js";
import { hasPermission } from "./context.js";

/**
 * Maps a field name to the permission required to see it. Fields absent from
 * the policy are always visible.
 */
export type FieldPolicy<T> = Partial<Record<keyof T & string, string>>;

/**
 * Every response body goes through here rather than being handed straight to
 * res.json().
 *
 * Column-level permissions (hiding salary from a manager) cannot be enforced at
 * the route guard, because the decision is per field rather than per request.
 * Establishing this now costs almost nothing while nothing is sensitive; adding
 * it later would mean auditing every response shape already shipped.
 */
export function serialize<T extends object>(
  record: T,
  policy: FieldPolicy<T>,
  auth: AuthContext | undefined,
): Partial<T> {
  const result: Partial<T> = {};

  for (const field of Object.keys(record) as (keyof T & string)[]) {
    const required = policy[field];
    if (required !== undefined && (auth === undefined || !hasPermission(auth, required))) {
      continue;
    }
    result[field] = record[field];
  }

  return result;
}

export function serializeMany<T extends object>(
  records: readonly T[],
  policy: FieldPolicy<T>,
  auth: AuthContext | undefined,
): Partial<T>[] {
  return records.map((record) => serialize(record, policy, auth));
}
