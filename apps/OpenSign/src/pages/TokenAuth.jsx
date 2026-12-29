/**
 * Token Auth Page for Type-3 Integration
 *
 * Handles token-based authentication from parent app redirect.
 * No login form - validates token and redirects to app.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  initializeExternalAuth,
  getTokenFromUrl,
  EXTERNAL_AUTH_MODE,
} from "../services/externalAuth";
import Loader from "../primitives/Loader";
import { appInfo } from "../constant/appinfo";
import { DEFAULT_DASHBOARD_PATH } from "../constant/const";
import { getParentAppUrl } from "../constant/Utils";

function TokenAuth() {
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  const [status, setStatus] = useState("initializing");

  useEffect(() => {
    handleTokenAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTokenAuth = async () => {
    // Check for token in URL
    const token = getTokenFromUrl();

    if (!token) {
      setError("No authentication token provided");
      setStatus("error");
      return;
    }

    setStatus("validating");

    try {
      // Validate token with backend
      const result = await initializeExternalAuth();

      if (!result) {
        throw new Error("Authentication failed");
      }

      setStatus("success");

      // Short delay to show success state
      // Always land inside eSign on a valid dashboard. Utility's `redirect`
      // points back to its own origin and must not be followed after login.
      setTimeout(() => {
        navigate(DEFAULT_DASHBOARD_PATH, { replace: true });
      }, 500);
    } catch (err) {
      console.error("Token auth error:", err);
      setError(err.message || "Authentication failed");
      setStatus("error");
    }
  };

  const handleRetry = () => {
    // Redirect back to parent app for re-auth
    window.location.href = getParentAppUrl();
  };

  // If not in external auth mode, redirect to login
  if (!EXTERNAL_AUTH_MODE) {
    navigate("/", { replace: true });
    return null;
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-base-200 p-4">
      <div className="bg-base-100 rounded-lg shadow-xl p-8 max-w-md w-full text-center">
        {/* Logo */}
        {appInfo?.applogo && (
          <div className="mb-6">
            <img
              src={appInfo.applogo}
              alt="App Logo"
              className="h-12 mx-auto"
            />
          </div>
        )}

        {/* Loading State */}
        {status === "initializing" && (
          <>
            <Loader />
            <p className="mt-4 text-base-content">Initializing...</p>
          </>
        )}

        {/* Validating State */}
        {status === "validating" && (
          <>
            <Loader />
            <p className="mt-4 text-base-content">Validating authentication...</p>
          </>
        )}

        {/* Success State */}
        {status === "success" && (
          <>
            <div className="text-success text-5xl mb-4">
              <i className="fa-solid fa-check-circle"></i>
            </div>
            <p className="text-base-content">Authentication successful!</p>
            <p className="text-sm text-base-content/70 mt-2">Redirecting...</p>
          </>
        )}

        {/* Error State */}
        {status === "error" && (
          <>
            <div className="text-error text-5xl mb-4">
              <i className="fa-solid fa-exclamation-circle"></i>
            </div>
            <h2 className="text-xl font-semibold text-base-content mb-2">
              Authentication Failed
            </h2>
            <p className="text-base-content/70 mb-6">{error}</p>
            <button onClick={handleRetry} className="op-btn op-btn-primary">
              Return to Main App
            </button>
          </>
        )}
      </div>

      {/* Footer */}
      <p className="mt-8 text-sm text-base-content/50">
        OpenSign - Secure Document Signing
      </p>
    </div>
  );
}

export default TokenAuth;
