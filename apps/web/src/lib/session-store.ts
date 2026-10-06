/**
 * Where the entity session (token, user, active org) lives for this tab.
 *
 * Normal sign-ins use localStorage so every tab shares one session. An Organization
 * Superadmin session opened from the platform panel is pinned to its own tab via
 * sessionStorage; otherwise it would overwrite the shared keys and silently turn an
 * employee session in another tab of the same browser into the superadmin one.
 */
export const SESSION_TOKEN_KEY = "hrms_token";
export const SESSION_USER_KEY = "hrms_user";
export const SESSION_ORG_KEY = "hrms_org";

const TAB_SCOPED_FLAG = "hrms_tab_scoped_session";

const hasStorage = (storage: Storage | undefined): storage is Storage =>
  typeof storage !== "undefined" && storage !== null && typeof storage.getItem === "function";

const safeSessionStorage = (): Storage | undefined => {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
};

const safeLocalStorage = (): Storage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

export const isTabScopedSession = () => {
  const tab = safeSessionStorage();
  return hasStorage(tab) && tab.getItem(TAB_SCOPED_FLAG) === "1";
};

const activeStore = (): Storage | undefined => {
  if (isTabScopedSession()) {
    return safeSessionStorage();
  }
  const shared = safeLocalStorage();
  return hasStorage(shared) ? shared : undefined;
};

/** Pin this tab's session to sessionStorage before saving a platform-enter session. */
export const enableTabScopedSession = () => {
  const tab = safeSessionStorage();
  if (!hasStorage(tab)) return;
  tab.setItem(TAB_SCOPED_FLAG, "1");
};

export const readSessionItem = (key: string): string | null => {
  try {
    return activeStore()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

export const writeSessionItem = (key: string, value: string) => {
  try {
    activeStore()?.setItem(key, value);
  } catch {
    // Ignore missing or restricted storage (tests / private mode).
  }
};

export const removeSessionItem = (key: string) => {
  try {
    activeStore()?.removeItem(key);
  } catch {
    // Ignore missing or restricted storage (tests / private mode).
  }
};
