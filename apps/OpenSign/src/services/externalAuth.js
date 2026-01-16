/**
 * External Auth Service for Type-3 Integration
 *
 * Handles token-based authentication from parent app.
 * No login UI - token is passed via URL or header.
 */
import axios from "axios";
import Parse from "parse";

// External auth mode - HARDCODED for white-label deployment
// Login/signup is disabled, only JWT auth from parent app works
export const EXTERNAL_AUTH_MODE = true;

// Storage keys
const TOKEN_KEY = "external_auth_token";
const USER_KEY = "external_user_info";
const FEATURES_KEY = "external_features";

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
 * Store token in memory (not localStorage for security)
 * Uses sessionStorage for tab-scoped persistence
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
 * Clear stored token
 */
export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
  sessionStorage.removeItem(FEATURES_KEY);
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
  // Auth routes are mounted at /api/, NOT /api/app/ (which is Parse routes)
  const authBaseUrl = "/api/";

  try {
    const response = await axios.post(
      `${authBaseUrl}auth/validate`,
      {},
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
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

    throw new Error(response.data.error || "Token validation failed");
  } catch (error) {
    console.error("Token validation error:", error);
    throw new Error(
      error.response?.data?.error || error.message || "Token validation failed"
    );
  }
}

/**
 * Get current user info from storage
 */
export function getCurrentUser() {
  const userJson = sessionStorage.getItem(USER_KEY);
  return userJson ? JSON.parse(userJson) : null;
}

/**
 * Get features from storage
 */
export function getFeatures() {
  const featuresJson = sessionStorage.getItem(FEATURES_KEY);
  return featuresJson ? JSON.parse(featuresJson) : {};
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
  let token = getTokenFromUrl();

  // If no URL token, check storage
  if (!token) {
    token = getStoredToken();
  }

  if (!token) {
    return null;
  }

  try {
    // Validate token
    const result = await validateToken(token);

    // Store token for future requests
    storeToken(token);

    // Clean URL (remove token param)
    cleanTokenFromUrl();

    // Initialize Parse with the user's session
    // The backend creates a Parse session during validation
    if (result.user?.id) {
      // Store Parse session token for SDK compatibility
      // This is critical for all Parse Cloud Function calls
      if (result.sessionToken) {
        localStorage.setItem("accesstoken", result.sessionToken);
      }

      // OPTIMIZATION: Try to get TenantId and Role directly from the validation response
      // This avoids the extra network call to getUserDetails if the backend already provided it
      if (result.user.TenantId) {
        const tId = result.user.TenantId;
        // Handle if TenantId is an object (Pointer) or just an ID string
        const tenantId = typeof tId === 'object' ? (tId.objectId || tId.id) : tId;
        const tenantName = typeof tId === 'object' ? (tId.TenantName || tId.Name || "") : "";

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
      // This is CRITICAL - if this fails, session validation in HomeLayout will fail
      try {
        await Parse.User.become(result.sessionToken);
        console.log("Parse.User.become succeeded, current user:", Parse.User.current()?.id);
      } catch (e) {
        // Log the error but DON'T throw - the session token in localStorage will still work
        // for API calls. HomeLayout has a fallback to use localStorage.UserInformation
        console.warn("Parse.User.become failed:", e.message);
        // Store the session token anyway - the backend session is valid even if become() fails
        // This can happen if Parse SDK has internal caching issues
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
        const role = (currentUser.UserRole || "contracts_User").replace("contracts_", "");
        localStorage.setItem("_user_role", role);

        // Store Tenant details if available
        if (currentUser.TenantId) {
          const tId = currentUser.TenantId;
          const tenantId = typeof tId === 'object' ? (tId.objectId || tId.id) : tId;
          const tenantName = typeof tId === 'object' ? (tId.TenantName || tId.Name || "") : "";

          if (tenantId) {
            localStorage.setItem("TenantId", tenantId);
            if (tenantName) localStorage.setItem("TenantName", tenantName);
          }
        }

      } catch (err) {
        console.error("Failed to setup local user details:", err);
      }

      /* 
      // DISABLED: This cloud function is timing out (1min+)
      const hasRoleInfo = localStorage.getItem("_user_role");
      if (!hasRoleInfo) {
        try {
          const extUser = await Parse.Cloud.run("getUserDetails");
          if (extUser) {
            const extInfo = extUser.toJSON();

            // Store Extand_Class (required by DashboardCard, HomeLayout)
            localStorage.setItem("Extand_Class", JSON.stringify([extInfo]));

            // Store Tenant details (required by HomeLayout session check)
            if (extInfo.TenantId) {
              const tenant = {
                Id: extInfo.TenantId.objectId || "",
                Name: extInfo.TenantId.TenantName || ""
              };
              localStorage.setItem("TenantId", tenant.Id);
              localStorage.setItem("TenantName", tenant.Name);
            }

            // Store User Role
            if (extInfo.UserRole) {
              const _role = extInfo.UserRole.replace("contracts_", "");
              localStorage.setItem("_user_role", _role);
            }
          }
        } catch (err) {
          console.error("Failed to fetch extended user details:", err);
          // Continue anyway, but some features might be limited
        }
      } else {
        // If we have basic info, minimal Extand_Class setup to prevent errors
        // We create a minimal mock object if needed
        const currentUser = Parse.User.current();
        if (currentUser) {
          const basicExtUser = {
            objectId: result.user.extUserId,
            UserId: { objectId: result.user.id },
            Email: result.user.email,
            Name: result.user.name,
            UserRole: result.user.UserRole,
            TenantId: result.user.TenantId
          };
          localStorage.setItem("Extand_Class", JSON.stringify([basicExtUser]));
        }
      } 
      */

      // Set up localStorage for Parse compatibility
      localStorage.setItem("UserInformation", JSON.stringify({
        objectId: result.user.id,
        email: result.user.email,
        name: result.user.name,
        externalUserId: result.user.externalUserId,
      }));
      localStorage.setItem("userEmail", result.user.email);
      localStorage.setItem("username", result.user.name);

      // Default fallbacks if not set by getUserDetails
      if (!localStorage.getItem("_user_role")) {
        localStorage.setItem("_user_role", "User");
      }

      localStorage.setItem("PageLanding", "dashboard");
      localStorage.setItem("defaultmenuid", "1");
      localStorage.setItem("pageType", "dashboard");
    }

    return result;
  } catch (error) {
    console.error("External auth initialization failed:", error);
    clearToken();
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
      if (error.response?.status === 401) {
        // Token expired or invalid
        clearToken();
        window.location.href = "/auth-error?reason=token_expired";
      }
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
  return !!getStoredToken() && !!getCurrentUser();
}

/**
 * Logout (clear all auth state)
 */
export function logout() {
  clearToken();

  // Clear localStorage items
  const keysToKeep = ["baseUrl", "parseAppId", "theme", "language"];
  const allKeys = Object.keys(localStorage);

  allKeys.forEach((key) => {
    if (!keysToKeep.includes(key)) {
      localStorage.removeItem(key);
    }
  });

  // Redirect to auth error page
  window.location.href = "/auth-error?reason=logged_out";
}

export default {
  EXTERNAL_AUTH_MODE,
  getTokenFromUrl,
  storeToken,
  getStoredToken,
  clearToken,
  getAuthHeader,
  validateToken,
  getCurrentUser,
  getFeatures,
  isFeatureEnabled,
  initializeExternalAuth,
  createAuthenticatedAxios,
  isAuthenticated,
  logout,
};
