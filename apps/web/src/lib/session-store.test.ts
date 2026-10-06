import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  enableTabScopedSession,
  isTabScopedSession,
  readSessionItem,
  removeSessionItem,
  SESSION_TOKEN_KEY,
  writeSessionItem,
} from "./session-store";

const memoryStorage = (): Storage => {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
};

let shared: Storage;
let employeeTab: Storage;
let superadminTab: Storage;

const useTab = (tab: Storage) => {
  Object.defineProperty(globalThis, "sessionStorage", { value: tab, configurable: true });
};

beforeEach(() => {
  shared = memoryStorage();
  employeeTab = memoryStorage();
  superadminTab = memoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: shared, configurable: true });
});

describe("session-store", () => {
  it("shares a normal sign-in across tabs", () => {
    useTab(employeeTab);
    writeSessionItem(SESSION_TOKEN_KEY, "employee-token");
    useTab(superadminTab);
    assert.equal(readSessionItem(SESSION_TOKEN_KEY), "employee-token");
  });

  it("keeps a platform-enter session in its own tab without touching the employee one", () => {
    useTab(employeeTab);
    writeSessionItem(SESSION_TOKEN_KEY, "employee-token");

    useTab(superadminTab);
    enableTabScopedSession();
    writeSessionItem(SESSION_TOKEN_KEY, "org-superadmin-token");
    assert.equal(isTabScopedSession(), true);
    assert.equal(readSessionItem(SESSION_TOKEN_KEY), "org-superadmin-token");

    useTab(employeeTab);
    assert.equal(isTabScopedSession(), false);
    assert.equal(readSessionItem(SESSION_TOKEN_KEY), "employee-token");
  });

  it("signing out of the scoped tab leaves the employee session signed in", () => {
    useTab(employeeTab);
    writeSessionItem(SESSION_TOKEN_KEY, "employee-token");

    useTab(superadminTab);
    enableTabScopedSession();
    writeSessionItem(SESSION_TOKEN_KEY, "org-superadmin-token");
    removeSessionItem(SESSION_TOKEN_KEY);
    assert.equal(readSessionItem(SESSION_TOKEN_KEY), null);

    useTab(employeeTab);
    assert.equal(readSessionItem(SESSION_TOKEN_KEY), "employee-token");
  });
});
