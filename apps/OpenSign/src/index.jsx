// Must run before Parse (or any component) reads identity state from storage.
import "./utils/tabScopedStorage";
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
import {
  EXTERNAL_AUTH_MODE,
  getStoredToken,
  handleExternalAuthFailure
} from "./services/externalAuth";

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
      
      // Also send the Parse session token for Parse REST routes that
      // authenticate through this header. It is tab-scoped (see
      // utils/tabScopedStorage.js), so it can never belong to another tab/user.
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

  // Handle 401 errors globally. Only eject the user when this tab's external
  // JWT is missing/expired/invalid; a still-valid JWT must not be dropped
  // because of a Parse-session or permission 401, and /auth/validate handles
  // its own errors (TokenAuth / ExternalAuthGuard).
  axios.interceptors.response.use(
    (response) => response,
    (error) => {
      handleExternalAuthFailure(error);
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
