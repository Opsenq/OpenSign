import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useDispatch } from "react-redux";
import { sessionStatus } from "../redux/reducers/userReducer";
import ModalUi from "./ModalUi";
import { EXTERNAL_AUTH_MODE, clearAuthState } from "../services/externalAuth";
import { getParentAppUrl } from "../constant/Utils";

const SessionExpiredModal = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();

  const handleLoginBtn = async () => {
    // Clear both the tab's external token and any Parse/local auth state; do
    // not leave a sessionStorage token behind (which used to re-enter the
    // modal loop).
    await clearAuthState();
    dispatch(sessionStatus(true));

    if (EXTERNAL_AUTH_MODE) {
      // Runtime env (window.RUNTIME_ENV) first so Blink's deploy-time config
      // works without rebuilding the bundle.
      window.location.href = getParentAppUrl("https://utility.opsenq.com");
    } else {
      navigate("/", { replace: true, state: { from: location } });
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
