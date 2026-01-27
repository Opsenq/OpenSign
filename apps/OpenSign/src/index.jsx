import ReactDOM from "react-dom/client";
import "./index.css";
import "./styles/dark-theme-improvements.css";
import App from "./App";
import { showUpgradeProgress, hideUpgradeProgress } from "./utils";
import { Provider } from "react-redux";
import { store } from "./redux/store";
import Parse from "parse";
import "./polyfills";
import { serverUrl_fn } from "./constant/appinfo";
import "./i18n";
import axios from "axios";
import { EXTERNAL_AUTH_MODE, getStoredToken } from "./services/externalAuth";

const appId =
  import.meta.env.VITE_APPID || process.env.REACT_APP_APPID || "opensign";
const serverUrl = serverUrl_fn();
Parse.initialize(appId);
Parse.serverURL = serverUrl;

// Global axios interceptor for external auth mode
// Automatically adds JWT Bearer token to all axios requests
if (EXTERNAL_AUTH_MODE) {
  console.log("🔐 External Auth Mode: Configuring global axios interceptors");
  
  axios.interceptors.request.use(
    (config) => {
      // Add JWT token if available (for /api/auth routes)
      const token = getStoredToken();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      
      // CRITICAL FIX: Also add Parse session token for Parse API routes
      // This allows requests to work even after JWT expires
      const parseSessionToken = localStorage.getItem("accesstoken");
      if (parseSessionToken) {
        config.headers["X-Parse-Session-Token"] = parseSessionToken;
      }
      
      return config;
    },
    (error) => {
      return Promise.reject(error);
    }
  );

  // Handle 401 errors globally (token expired/invalid)
  axios.interceptors.response.use(
    (response) => response,
    (error) => {
      if (error.response?.status === 401) {
        console.error("Authentication failed - token may be expired");
        // Redirect to auth error page
        window.location.href = "/auth-error?reason=token_expired";
      }
      return Promise.reject(error);
    }
  );

  console.log("✅ Axios interceptor configured (Parse SDK will use session token)");
}

if (localStorage.getItem("showUpgradeProgress")) {
  showUpgradeProgress();
}

const savedTheme = localStorage.getItem("theme");
if (savedTheme === "dark") {
  document.documentElement.setAttribute("data-theme", "opensigndark");
}


const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <Provider store={store}>
    <App />
  </Provider>
);

hideUpgradeProgress();
localStorage.removeItem("showUpgradeProgress");
