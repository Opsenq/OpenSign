/**
 * Auth Error Page for Type-3 Integration
 *
 * Displays error when authentication fails.
 * No retry option - user must return to parent app.
 */
import { useSearchParams } from "react-router";
import { appInfo } from "../constant/appinfo";
import { useTranslation } from "react-i18next";

const ERROR_MESSAGES = {
  no_token: {
    title: "No Authentication Token",
    message: "No authentication token was provided. Please access this application through the main platform.",
    icon: "fa-key",
  },
  invalid_token: {
    title: "Invalid Token",
    message: "The authentication token is invalid. Please try accessing the application again.",
    icon: "fa-shield-xmark",
  },
  token_expired: {
    title: "Session Expired",
    message: "Your session has expired. Please return to the main platform and try again.",
    icon: "fa-clock",
  },
  logged_out: {
    title: "Logged Out",
    message: "You have been logged out. Please return to the main platform to continue.",
    icon: "fa-right-from-bracket",
  },
  unauthorized: {
    title: "Unauthorized",
    message: "You are not authorized to access this resource.",
    icon: "fa-ban",
  },
  feature_disabled: {
    title: "Feature Not Available",
    message: "This feature is not enabled for your account. Please contact support.",
    icon: "fa-toggle-off",
  },
  rate_limited: {
    title: "Rate Limit Exceeded",
    message: "You have exceeded the allowed rate limit. Please wait and try again later.",
    icon: "fa-gauge-high",
  },
  default: {
    title: "Authentication Error",
    message: "An authentication error occurred. Please try again.",
    icon: "fa-exclamation-triangle",
  },
};

function AuthError() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const reason = searchParams.get("reason") || "default";
  const customMessage = searchParams.get("message");

  const errorInfo = ERROR_MESSAGES[reason] || ERROR_MESSAGES.default;

  const handleReturn = () => {
    // Redirect to parent app
    const parentAppUrl =
      window?.RUNTIME_ENV?.VITE_PARENT_APP_URL ||
      import.meta.env.VITE_PARENT_APP_URL ||
      process.env.REACT_APP_PARENT_APP_URL ||
      "/";
    window.location.href = parentAppUrl;
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-base-200 p-4">
      <div className="bg-base-100 rounded-lg shadow-xl p-8 max-w-md w-full text-center">
        {/* Logo */}
        {appInfo?.applogo && (
          <div className="mb-6">
            <img
              src={appInfo.applogo}
              alt="App Logo"
              className="h-12 mx-auto opacity-50"
            />
          </div>
        )}

        {/* Error Icon */}
        <div className="text-error text-6xl mb-6">
          <i className={`fa-solid ${errorInfo.icon}`}></i>
        </div>

        {/* Error Title */}
        <h1 className="text-2xl font-bold text-base-content mb-4">
          {errorInfo.title}
        </h1>

        {/* Error Message */}
        <p className="text-base-content/70 mb-8">
          {customMessage || errorInfo.message}
        </p>

        {/* Action Button */}
        <button
          onClick={handleReturn}
          className="op-btn op-btn-primary op-btn-wide"
        >
          <i className="fa-solid fa-arrow-left mr-2"></i>
          Return to Main Platform
        </button>

        {/* Additional Info */}
        {reason === "rate_limited" && (
          <p className="mt-4 text-sm text-base-content/50">
            Rate limits reset periodically. Try again in a few minutes.
          </p>
        )}

        {reason === "token_expired" && (
          <p className="mt-4 text-sm text-base-content/50">
            Sessions expire for security. Re-authenticate to continue.
          </p>
        )}
      </div>

      {/* Support Link */}
      <div className="mt-8 text-center">
        <p className="text-sm text-base-content/50">
          Need help?{" "}
          <a
            href={window?.RUNTIME_ENV?.VITE_SUPPORT_URL || import.meta.env.VITE_SUPPORT_URL || "#"}
            className="op-link op-link-primary"
            target="_blank"
            rel="noopener noreferrer"
          >
            Contact Support
          </a>
        </p>
      </div>

      {/* Error Code */}
      <p className="mt-4 text-xs text-base-content/30">
        Error Code: {reason.toUpperCase()}
      </p>
    </div>
  );
}

export default AuthError;
