import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useDispatch } from "react-redux";
import { sessionStatus } from "../redux/reducers/userReducer";
import Parse from "parse";
import ModalUi from "./ModalUi";

// Check if external auth mode is enabled
const EXTERNAL_AUTH_MODE =
  import.meta.env.VITE_EXTERNAL_AUTH_MODE === "true" || false;
const PARENT_APP_URL =
  import.meta.env.VITE_PARENT_APP_URL || "https://utility.opsenq.com";

const SessionExpiredModal = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();

  const handleLoginBtn = async () => {
    try {
      await Parse?.User?.logOut();
    } catch (err) {
      console.log(`err: ${err}`);
    } finally {
      localStorage.removeItem("accesstoken");
      dispatch(sessionStatus(true));

      if (EXTERNAL_AUTH_MODE) {
        // In external auth mode, redirect back to parent app
        // Clear session storage tokens
        sessionStorage.removeItem("external_auth_token");
        window.location.href = PARENT_APP_URL;
      } else {
        navigate("/", { replace: true, state: { from: location } });
      }
    }
  };

  return (
    <ModalUi showHeader={false} isOpen={true} showClose={false}>
      <div className="flex flex-col justify-center items-center py-4 md:py-5 gap-5">
        <p className="text-xl font-medium">{t("session-expired")}</p>
        <button onClick={handleLoginBtn} className="op-btn op-btn-neutral">
          {EXTERNAL_AUTH_MODE ? t("return-to-app") || "Return to Main App" : t("login")}
        </button>
      </div>
    </ModalUi>
  );
};

export default SessionExpiredModal;

