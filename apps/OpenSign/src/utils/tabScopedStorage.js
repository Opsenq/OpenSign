/**
 * Tab-scoped identity storage for the external-auth (white-label) deployment.
 *
 * Several Utility users can be signed in at the same time in different tabs of
 * the same browser. `localStorage` is shared per origin, so storing the Parse
 * session, tenant/user details or guest-signing state there makes one tab
 * overwrite another tab's identity. Those keys are kept in `sessionStorage`
 * (per tab, persistent across reloads) instead. Shared configuration
 * (baseUrl, parseAppId, theme, language, logo/favicon, ...) stays in
 * `localStorage`.
 *
 * Existing components keep reading/writing `localStorage`; importing this
 * module installs a small Storage shim that redirects *only* the identity keys
 * below to `sessionStorage`. Parse's `Parse/<appId>/currentUser` entry is
 * redirected as well, so `Parse.User.current()` follows the tab while Parse
 * continues to use `localStorage` for everything else (installation id, local
 * datastore, ...).
 *
 * `localStorage.clear()` keeps its previous "clear auth" meaning: it clears
 * shared storage *and* the tab's identity keys, so existing logout/guest-login
 * flows do not leave a previous user's identity behind.
 *
 * Import this module before Parse is initialized (see `src/index.jsx`).
 */

// Keys that belong to one signed-in user/identity and therefore must not be
// shared between tabs.
export const TAB_SCOPED_KEYS = Object.freeze([
  // External auth identity
  "external_auth_token",
  "external_user_info",
  "external_features",
  // Parse / contracts_Users identity used by the standard OpenSign pages
  "accesstoken",
  "UserInformation",
  "Extand_Class",
  "TenantId",
  "TenantName",
  "_user_role",
  "userEmail",
  "username",
  "profileImg",
  "PageLanding",
  "defaultmenuid",
  "pageType",
  "userDetails",
  "userSettings",
  "reportColumns",
  // Guest signer / row-level state
  "isGuestSigner",
  "signer",
  "rowlevel",
  "kiosk_signer"
]);

const TAB_SCOPED_KEY_SET = new Set(TAB_SCOPED_KEYS);
const PARSE_CURRENT_USER_PREFIX = "Parse/";
const PARSE_CURRENT_USER_SUFFIX = "/currentUser";

// Native Storage methods captured before installing the shim. Used internally
// so clearing legacy local-storage copies cannot be redirected back to
// sessionStorage by our own shim.
let nativeStorageMethods = null;

export function isTabScopedKey(key) {
  if (typeof key !== "string") return false;
  if (TAB_SCOPED_KEY_SET.has(key)) return true;
  return (
    key.startsWith(PARSE_CURRENT_USER_PREFIX) &&
    key.endsWith(PARSE_CURRENT_USER_SUFFIX)
  );
}

/**
 * Remove every identity key for the current tab. Scoped keys that were left in
 * localStorage by an older build are removed as well.
 */
export function clearTabScopedStorage() {
  if (typeof window === "undefined") return;
  let sessionKeys = [];
  let localKeys = [];
  try {
    const session = window.sessionStorage;
    for (let i = session.length - 1; i >= 0; i -= 1) {
      const key = session.key(i);
      if (key && isTabScopedKey(key)) sessionKeys.push(key);
    }
    const local = window.localStorage;
    for (let i = local.length - 1; i >= 0; i -= 1) {
      const key = local.key(i);
      if (key && isTabScopedKey(key)) localKeys.push(key);
    }
  } catch (error) {
    // Storage can be unavailable in private/embedded contexts.
    return;
  }
  const removeItem = nativeStorageMethods?.removeItem;
  sessionKeys.forEach((key) => {
    if (removeItem) removeItem.call(window.sessionStorage, key);
    else window.sessionStorage.removeItem(key);
  });
  localKeys.forEach((key) => {
    if (removeItem) removeItem.call(window.localStorage, key);
    else window.localStorage.removeItem(key);
  });
}

/**
 * Install the Storage.prototype shim once. Safe to call multiple times and in
 * non-browser environments (no-op).
 */
export function installTabScopedStorage() {
  if (typeof window === "undefined") return false;
  try {
    if (!window.localStorage || !window.sessionStorage) return false;
    if (window.__opensignTabScopedStorageInstalled) return true;
    const storageProto = Object.getPrototypeOf(window.localStorage);
    if (!storageProto) return false;
    const nativeGetItem = storageProto.getItem;
    const nativeSetItem = storageProto.setItem;
    const nativeRemoveItem = storageProto.removeItem;
    const nativeClear = storageProto.clear;
    if (
      !nativeGetItem ||
      !nativeSetItem ||
      !nativeRemoveItem ||
      !nativeClear
    ) {
      return false;
    }
    nativeStorageMethods = {
      getItem: nativeGetItem,
      setItem: nativeSetItem,
      removeItem: nativeRemoveItem,
      clear: nativeClear
    };
    const isLocalStorage = (storage) => storage === window.localStorage;

    storageProto.getItem = function getItem(key) {
      if (isLocalStorage(this) && isTabScopedKey(key)) {
        return window.sessionStorage.getItem(key);
      }
      return nativeGetItem.call(this, key);
    };
    storageProto.setItem = function setItem(key, value) {
      if (isLocalStorage(this) && isTabScopedKey(key)) {
        return window.sessionStorage.setItem(key, value);
      }
      return nativeSetItem.call(this, key, value);
    };
    storageProto.removeItem = function removeItem(key) {
      if (isLocalStorage(this) && isTabScopedKey(key)) {
        return window.sessionStorage.removeItem(key);
      }
      return nativeRemoveItem.call(this, key);
    };
    storageProto.clear = function clear() {
      if (isLocalStorage(this)) {
        clearTabScopedStorage();
        return nativeClear.call(this);
      }
      return nativeClear.call(this);
    };
    window.__opensignTabScopedStorageInstalled = true;
    return true;
  } catch (error) {
    console.error("Failed to install tab-scoped storage:", error);
    return false;
  }
}

// Install on import so that the very first Parse/storage call is scoped.
installTabScopedStorage();
