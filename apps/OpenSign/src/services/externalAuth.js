/**
 * External Auth Service for Type-3 Integration
 *
 * Handles token-based authentication from parent app.
 * No login UI - token is passed via URL or header.
 */
// Installed before Parse (or any component) reads identity state.
import { clearTabScopedStorage } from "../utils/tabScopedStorage";
import axios from "axios";
import Parse from "parse";
import { jwtDecode } from "jwt-decode";
import { AUTH_ERROR_PATH, DEFAULT_DASHBOARD_ID } from "../constant/const";

// External auth mode - HARDCODED for white-label deployment
// Login/signup is disabled, only JWT auth from parent app works
export const EXTERNAL_AUTH_MODE = true;

// Storage keys
const TOKEN_KEY = "external_auth_token";
const USER_KEY = "external_user_info";
const FEATURES_KEY = "external_features";

// A bare axios instance with no interceptors. Token validation must send the
// exact token supplied by the URL (or the current tab storage); the global
// axios interceptor otherwise overwrites Authorization with a previously
// stored JWT, which breaks switching users in the same tab.
const authAxios = axios.create();

/**
 * Auth routes are served by the same `/api` gateway as the Parse API
 * (`REACT_APP_SERVERURL` defaults to `/api/app`). Derive `/api/auth/...` from
 * the configured server URL when possible, otherwise keep the same-origin
 * `/api/` gateway default.
 */
function getAuthBaseUrl() {
  try {
    if (typeof window !== "undefined") {
      // Mirror serverUrl_fn(): runtime REACT_APP_SERVERURL first, then the
      // build-time value, then the same-origin `/api/app` default.
      const runtimeEnv = window.RUNTIME_ENV || {};
      const serverUrl =
        runtimeEnv.REACT_APP_SERVERURL ||
        process.env.REACT_APP_SERVERURL ||
        `${window.location.origin}/api/app`;
      const resolved = new URL(serverUrl, window.location.origin);
      if (/\/api\/app\/?$/.test(resolved.pathname)) {
        const authPath = resolved.pathname.replace(/\/app\/?$/, "/");
        return resolved.origin === window.location.origin
          ? authPath
          : `${resolved.origin}${authPath}`;
      }
    }
  } catch (error) {
    console.warn("Could not derive auth base URL, using /api/", error);
  }
  return "/api/";
}

/**
 * Decode a JWT's expiry (ms since epoch), or null when unavailable/invalid.
 */
export function getTokenExpiresAt(token) {
  if (!token) return null;
  try {
    const payload = jwtDecode(token);
    return typeof payload?.exp === "number" ? payload.exp * 1000 : null;
  } catch (error) {
    return null;
  }
}

/**
 * @returns {"missing"|"invalid"|"expired"|"valid"}
 */
export function getTokenStatus(token) {
  if (!token) return "missing";
  try {
    const payload = jwtDecode(token);
    if (
      payload &&
      typeof payload.exp === "number" &&
      payload.exp * 1000 <= Date.now()
    ) {
      return "expired";
    }
    return "valid";
  } catch (error) {
    return "invalid";
  }
}

export function isTokenExpired(token) {
  return getTokenStatus(token) === "expired";
}

export function isTokenValid(token) {
  return getTokenStatus(token) === "valid";
}

/**
 * Get token from URL query params or hash
 * Supports: ?token=xxx, ?auth_token=xxx, #token=xxx
 */
export function getTokenFromUrl() {
  const urlParams = new URLSearchParams(window.location.search);

  // Check query params
  let token = urlParams.get("token") || urlParams.get("auth_token");

  // Check hash params (for some OAuth flows)
  if (!token && window.location.hash) {
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    token = hashParams.get("token") || hashParams.get("auth_token");
  }

  return token;
}

/**
 * Store token in sessionStorage (tab-scoped)
 */
export function storeToken(token) {
  sessionStorage.setItem(TOKEN_KEY, token);
}

/**
 * Get stored token
 */
export function getStoredToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

/**
 * Clear stored external-auth token and tab identity state.
 */
export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
  sessionStorage.removeItem(FEATURES_KEY);
  // Removes accesstoken, Extand_Class, TenantId, ... and Parse current user
  // from this tab. Shared config (baseUrl, parseAppId, theme, ...) is kept.
  clearTabScopedStorage();
}

/**
 * Alias that makes the intent clear at call sites that switch users.
 */
export function clearTabAuth() {
  clearToken();
}

/**
 * Get authorization header
 */
export function getAuthHeader() {
  const token = getStoredToken();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

/**
 * Validate token with backend
 * @param {string} token - The external token
 * @returns {Promise<Object>} User info if valid
 */
export async function validateToken(token) {
  // Auth routes are mounted at /api/, NOT /api/app/ (which is Parse routes).
  // Use the interceptor-free authAxios so a previous tab token can never
  // override the explicit Authorization header below.
  try {
    const response = await authAxios.post(
      `${getAuthBaseUrl()}auth/validate`,
      {},
      {
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    );

    if (response.data.valid) {
      // Store user info
      sessionStorage.setItem(USER_KEY, JSON.stringify(response.data.user));
      sessionStorage.setItem(
        FEATURES_KEY,
        JSON.stringify(response.data.features)
      );

      return response.data;
    }

    const invalidError = new Error(
      response.data.error || "Token validation failed"
    );
    invalidError.code = response.data.code || "INVALID_TOKEN";
    throw invalidError;
  } catch (error) {
    console.error("Token validation error:", error);
    const responseData = error.response?.data;
    const authError = new Error(
      responseData?.error ||
        responseData?.message ||
        error.message ||
        "Token validation failed"
    );
    authError.code = responseData?.code || error.code || "INVALID_TOKEN";
    authError.status = error.response?.status;
    throw authError;
  }
}

/**
 * Get current user info from storage
 */
export function getCurrentUser() {
  const userJson = sessionStorage.getItem(USER_KEY);
  if (!userJson) return null;
  try {
    return JSON.parse(userJson);
  } catch (error) {
    return null;
  }
}

/**
 * Get features from storage
 */
export function getFeatures() {
  const featuresJson = sessionStorage.getItem(FEATURES_KEY);
  if (!featuresJson) return {};
  try {
    return JSON.parse(featuresJson);
  } catch (error) {
    return {};
  }
}

/**
 * Check if a feature is enabled
 */
export function isFeatureEnabled(featureName) {
  const features = getFeatures();
  return features[featureName] === true;
}

/**
 * Initialize external auth from URL token
 * Call this on app startup
 * @returns {Promise<Object|null>} User info if authenticated
 */
export async function initializeExternalAuth() {
  // Get token from URL
  const urlToken = getTokenFromUrl();

  // If no URL token, check the current tab's storage
  const token = urlToken || getStoredToken();

  if (!token) {
    return null;
  }

  // A URL token always starts a new login in this tab. Drop the previous
  // user's tab identity *before* validating/storing anything, so a failed
  // switch can never leave the old user's session attached to the new JWT.
  if (urlToken) {
    clearTabAuth();
  }

  const tokenStatus = getTokenStatus(token);
  if (tokenStatus !== "valid") {
    clearTabAuth();
    const tokenError = new Error(
      tokenStatus === "expired"
        ? "Session expired. Please return to the main platform and try again."
        : "Invalid authentication token."
    );
    tokenError.code =
      tokenStatus === "expired" ? "TOKEN_EXPIRED" : "INVALID_TOKEN";
    throw tokenError;
  }

  try {
    // Validate token with a bare axios client (see authAxios above)
    const result = await validateToken(token);

    if (!result?.valid || !result?.user?.id || !result?.sessionToken) {
      throw new Error("Authentication response was incomplete");
    }

    // Store token for future requests
    storeToken(token);

    // Clean URL (remove token param)
    cleanTokenFromUrl();

    // Initialize Parse with the user's session
    // The backend creates a Parse session during validation
    // Store Parse session token for SDK compatibility
    // This is critical for all Parse Cloud Function calls
    localStorage.setItem("accesstoken", result.sessionToken);

    // OPTIMIZATION: Try to get TenantId and Role directly from the validation response
    // This avoids the extra network call to getUserDetails if the backend already provided it
    if (result.user.TenantId) {
      const tId = result.user.TenantId;
      // Handle if TenantId is an object (Pointer) or just an ID string
      const tenantId = typeof tId === "object" ? tId.objectId || tId.id : tId;
      const tenantName =
        typeof tId === "object" ? tId.TenantName || tId.Name || "" : "";

      if (tenantId) {
        localStorage.setItem("TenantId", tenantId);
        if (tenantName) localStorage.setItem("TenantName", tenantName);
      }
    }

    if (result.user.UserRole) {
      const role = result.user.UserRole.replace("contracts_", "");
      localStorage.setItem("_user_role", role);
    }

    // Initialize Parse SDK with the session token immediately
    // This is required before calling Cloud logic
    try {
      await Parse.User.become(result.sessionToken);
    } catch (e) {
      // This is fatal - we cannot proceed without SDK session
      throw new Error(`SDK Login Failed: ${e.message}`);
    }

    // Fetch full extended user details to get TenantId and settings
    // CRITICAL FIX: We are skipping the getUserDetails call entirely to prevent timeouts
    // We will reconstruct the necessary object from the available data

    const currentUser = result.user; // Data from validateToken

    try {
      // Create a mock extended user object required by the UI
      const basicExtUser = {
        objectId: currentUser.extUserId || currentUser.id, // Fallback if extUserId missing
        UserId: {
          objectId: currentUser.id,
          __type: "Pointer",
          className: "_User"
        },
        Email: currentUser.email,
        Name: currentUser.name,
        UserRole: currentUser.UserRole || "contracts_User",
        TenantId: currentUser.TenantId || null,
        // Add other default fields if needed by UI
        IsDisabled: false
      };

      // Store Extand_Class (required by DashboardCard, HomeLayout)
      localStorage.setItem("Extand_Class", JSON.stringify([basicExtUser]));

      // Store User Role
      const role = (currentUser.UserRole || "contracts_User").replace(
        "contracts_",
        ""
      );
      localStorage.setItem("_user_role", role);

      // Store Tenant details if available
      if (currentUser.TenantId) {
        const tId = currentUser.TenantId;
        const tenantId = typeof tId === "object" ? tId.objectId || tId.id : tId;
        const tenantName =
          typeof tId === "object" ? tId.TenantName || tId.Name || "" : "";

        if (tenantId) {
          localStorage.setItem("TenantId", tenantId);
          if (tenantName) localStorage.setItem("TenantName", tenantName);
        }
      }
    } catch (err) {
      console.error("Failed to setup local user details:", err);
    }

    // Set up localStorage for Parse compatibility
    localStorage.setItem(
      "UserInformation",
      JSON.stringify({
        objectId: result.user.id,
        email: result.user.email,
        name: result.user.name,
        externalUserId: result.user.externalUserId
      })
    );
    localStorage.setItem("userEmail", result.user.email);
    localStorage.setItem("username", result.user.name);

    // Default fallbacks if not set by getUserDetails
    if (!localStorage.getItem("_user_role")) {
      localStorage.setItem("_user_role", "User");
    }

    localStorage.setItem("PageLanding", DEFAULT_DASHBOARD_ID);
    localStorage.setItem("defaultmenuid", "1");
    localStorage.setItem("pageType", "dashboard");

    return result;
  } catch (error) {
    console.error("External auth initialization failed:", error);
    clearTabAuth();
    throw error;
  }
}

/**
 * Remove token from URL without page reload
 */
function cleanTokenFromUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("token");
  url.searchParams.delete("auth_token");

  // Also clean hash
  if (url.hash) {
    const hashParams = new URLSearchParams(url.hash.slice(1));
    hashParams.delete("token");
    hashParams.delete("auth_token");
    url.hash = hashParams.toString() ? `#${hashParams.toString()}` : "";
  }

  window.history.replaceState({}, document.title, url.toString());
}

function isAuthValidateRequest(config) {
  if (!config) return false;
  const url = `${config.baseURL || ""}${config.url || ""}`;
  return /(?:^|\/)auth\/validate\/?(?:\?|$)/.test(url);
}

/**
 * Clear all authentication state for this tab (and legacy identity keys that
 * were stored in localStorage). Shared config keys are preserved.
 * Also revokes the Parse session when one exists.
 */
export async function clearAuthState() {
  try {
    if (Parse?.User?.current()) {
      await Parse.User.logOut();
    }
  } catch (error) {
    console.warn("Parse logout failed while clearing auth state:", error);
  }
  clearTabAuth();
}

/**
 * Logout: clear tab + local auth state and leave the app.
 */
export async function logout(redirectTo = `${AUTH_ERROR_PATH}?reason=logged_out`) {
  await clearAuthState();
  if (typeof window !== "undefined") {
    window.location.assign(redirectTo);
  }
}

/**
 * Global 401 handler.
 *
 * - /auth/validate errors are handled by TokenAuth/ExternalAuthGuard.
 * - A 401 never ejects the user while this tab's external JWT is still valid.
 * - Only a missing, expired or invalid stored JWT clears auth and redirects.
 */
export function handleExternalAuthFailure(error) {
  if (!EXTERNAL_AUTH_MODE) return false;
  if (error?.response?.status !== 401) return false;
  if (isAuthValidateRequest(error?.config)) return false;

  const tokenStatus = getTokenStatus(getStoredToken());
  if (tokenStatus === "valid") return false;

  const reason =
    tokenStatus === "expired"
      ? "token_expired"
      : tokenStatus === "invalid"
        ? "invalid_token"
        : "no_token";
  clearTabAuth();
  if (
    typeof window !== "undefined" &&
    window.location.pathname !== AUTH_ERROR_PATH
  ) {
    window.location.assign(`${AUTH_ERROR_PATH}?reason=${reason}`);
  }
  return true;
}

/**
 * Create axios instance with auth headers
 */
export function createAuthenticatedAxios() {
  const instance = axios.create();

  instance.interceptors.request.use((config) => {
    const token = getStoredToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    (error) => {
      handleExternalAuthFailure(error);
      return Promise.reject(error);
    }
  );

  return instance;
}

/**
 * Check if user is authenticated (in external auth mode)
 */
export function isAuthenticated() {
  if (!EXTERNAL_AUTH_MODE) {
    // Fall back to standard Parse auth check
    return !!localStorage.getItem("accesstoken");
  }
  const token = getStoredToken();
  if (!token || !getCurrentUser()) return false;
  return getTokenStatus(token) === "valid";
}

export default {
  EXTERNAL_AUTH_MODE,
  getTokenFromUrl,
  storeToken,
  getStoredToken,
  clearToken,
  clearTabAuth,
  clearAuthState,
  getAuthHeader,
  validateToken,
  getCurrentUser,
  getFeatures,
  isFeatureEnabled,
  initializeExternalAuth,
  createAuthenticatedAxios,
  isAuthenticated,
  logout,
  getTokenStatus,
  getTokenExpiresAt,
  isTokenExpired,
  isTokenValid,
  handleExternalAuthFailure
};
