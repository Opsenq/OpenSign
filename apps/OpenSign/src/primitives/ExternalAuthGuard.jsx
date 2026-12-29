/**
 * External Auth Guard Component
 *
 * Protects routes that require external authentication.
 * Validates token and redirects to error page if invalid.
 */
import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router";
import {
  isAuthenticated,
  initializeExternalAuth,
  getTokenFromUrl,
  getStoredToken,
  getTokenStatus,
  getTokenExpiresAt,
  clearTabAuth,
  EXTERNAL_AUTH_MODE
} from "../services/externalAuth";
import { AUTH_ERROR_PATH } from "../constant/const";
import Loader from "./Loader";

function ExternalAuthGuard({ children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [authState, setAuthState] = useState("checking");

  const goToAuthError = (reason, message) => {
    const params = new URLSearchParams({ reason });
    if (message) params.set("message", message);
    navigate(`${AUTH_ERROR_PATH}?${params.toString()}`, { replace: true });
  };

  useEffect(() => {
    checkAuth();
    // Re-run when the address changes (query/hash included, e.g. token links).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search, location.hash]);

  // Do not keep an open tab alive with an expired external JWT.
  useEffect(() => {
    if (!EXTERNAL_AUTH_MODE || authState !== "authenticated") return undefined;
    const expiresAt = getTokenExpiresAt(getStoredToken());
    if (!expiresAt) return undefined;
    const delay = expiresAt - Date.now();
    if (delay <= 0) {
      clearTabAuth();
      navigate(`${AUTH_ERROR_PATH}?reason=token_expired`, { replace: true });
      return undefined;
    }
    // setTimeout clamps delays above 2^31-1 ms; guard/load checks still apply.
    if (delay > 2147483647) return undefined;
    const timer = setTimeout(() => {
      clearTabAuth();
      navigate(`${AUTH_ERROR_PATH}?reason=token_expired`, { replace: true });
    }, delay);
    return () => clearTimeout(timer);
  }, [authState, navigate]);

  const checkAuth = async () => {
    // If not in external auth mode, pass through
    if (!EXTERNAL_AUTH_MODE) {
      setAuthState("authenticated");
      return;
    }

    // Check for token in URL - PRIORITY 1
    // Always validate if a new token is provided, even if we have an existing session
    const urlToken = getTokenFromUrl();
    if (urlToken) {
      try {
        await initializeExternalAuth();
        setAuthState("authenticated");
        return;
      } catch (error) {
        console.error("Token auth failed:", error);
        goToAuthError(
          error?.code === "TOKEN_EXPIRED" ? "token_expired" : "invalid_token",
          error.message
        );
        return;
      }
    }

    // No URL token: evaluate the token stored for this tab.
    const tokenStatus = getTokenStatus(getStoredToken());
    if (tokenStatus === "valid") {
      if (isAuthenticated()) {
        setAuthState("authenticated");
        return;
      }
      // Valid JWT but missing hydrated user/session state (e.g. partially
      // cleared storage): re-validate and restore it for this tab.
      try {
        await initializeExternalAuth();
        setAuthState("authenticated");
        return;
      } catch (error) {
        console.error("Stored token auth failed:", error);
        goToAuthError(
          error?.code === "TOKEN_EXPIRED" ? "token_expired" : "invalid_token",
          error.message
        );
        return;
      }
    }

    const reason =
      tokenStatus === "expired"
        ? "token_expired"
        : tokenStatus === "invalid"
          ? "invalid_token"
          : "no_token";

    // Missing/expired/invalid token: drop any stale tab identity so a previous
    // user can never be reused, then show the auth error page.
    clearTabAuth();
    navigate(`${AUTH_ERROR_PATH}?reason=${reason}`, { replace: true });
  };

  // Show loader while checking auth
  if (authState === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-base-200">
        <Loader />
      </div>
    );
  }

  // Render children if authenticated
  return children;
}

export default ExternalAuthGuard;
