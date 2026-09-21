import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TenantBindingRepository } from "./types";

type StoreFile = Record<string, string>;

const readStore = async (filePath: string): Promise<StoreFile> => {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: StoreFile = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") {
        out[key] = value;
      }
    }
    return out;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {};
    }
    throw error;
  }
};

const writeStore = async (filePath: string, data: StoreFile) => {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

export const createFileBindingRepository = (filePath: string): TenantBindingRepository => {
  // Serialize mutations so concurrent first-use races stay first-writer-wins.
  let chain: Promise<unknown> = Promise.resolve();

  const run = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return {
    get: (tenantId) =>
      run(async () => {
        const store = await readStore(filePath);
        return store[tenantId] ?? null;
      }),
    bindIfAbsent: (tenantId, tenantCallback) =>
      run(async () => {
        const store = await readStore(filePath);
        const existing = store[tenantId];
        if (existing !== undefined) {
          return existing;
        }
        store[tenantId] = tenantCallback;
        await writeStore(filePath, store);
        return tenantCallback;
      }),
  };
};
