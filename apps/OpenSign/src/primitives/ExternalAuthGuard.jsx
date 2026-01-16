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
  EXTERNAL_AUTH_MODE,
} from "../services/externalAuth";
import Loader from "./Loader";

function ExternalAuthGuard({ children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [authState, setAuthState] = useState("checking");

  useEffect(() => {
    checkAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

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
        navigate(`/auth-error?reason=invalid_token&message=${encodeURIComponent(error.message)}`, {
          replace: true,
        });
        return;
      }
    }

    // Check if already authenticated - PRIORITY 2
    // Only use existing session if no new token is provided
    if (isAuthenticated()) {
      setAuthState("authenticated");
      return;
    }

    // No token and not authenticated - redirect to error
    navigate("/auth-error?reason=no_token", { replace: true });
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
