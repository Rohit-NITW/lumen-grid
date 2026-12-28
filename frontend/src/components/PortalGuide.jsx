import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useApp } from "../context";
import { Button, Modal } from "./UI";
import { BookOpen, Cpu, ToggleRight, Gauge, CircleCheck } from "lucide-react";
import { topics, langIndex } from "./guideTopics";
const tourPaths = [
  "/",
  "/controllers",
  "/manage-bulbs",
  "/calibration",
  "/help",
];
const tourKeys = ["Home", "Controllers", "Bulbs", "Calibration", "Help"];
const selectors = {
  "add-controller": '[data-guide="add-controller"]',
  "open-controller": ".eq-controller button",
  "location-add": '[data-guide="location-add"]',
  "division-add": '[data-guide="division-add"]',
  "add-bulb": '#mb-add, [data-guide="add-bulb"], .mb-page .button.primary',
  "bulb-table": "#mb-list",
  recycle: '#mb-bin,[data-guide="recycle"]',
  location: '[data-guide-next="circuit"], [data-guide="change-circuit"], [data-guide="location"], .fleet-pick',
  reference: '#calibration-reading, [data-guide-next="circuit"], [data-guide="location"], .fleet-pick',
  usage: ".date-filter, .content .panel",
  solar: ".au-card",
  ticket: ".field-actions",
  alerts: ".content .panel,.content h1",
};
const calibrationSteps = [
  [Cpu, "Select controller", "Search by controller ID, or choose its location and division."],
  [ToggleRight, "Select relay", "Open a relay card and review its current sensor and all connected lights."],
  [Gauge, "Reference current", "Enter the measured current with every connected light on. Select A or mA."],
  [CircleCheck, "Start Calibration", "Confirm the circuit, then wait for three OFF and ON cycles. Choose Calibrate Another Relay to continue with this controller."],
];
export function CalibrationHelpButton() {
  const { t } = useApp();
  const [step, setStep] = useState(null);
  const item = calibrationSteps[step];
  const Icon = item?.[0];
  return <>
    <Button type="button" variant="secondary" onClick={() => setStep(0)}>
      <BookOpen size={17} aria-hidden="true"/>{t("How to calibrate")}
    </Button>
    {item && <Modal title={t("How to calibrate")} onClose={() => setStep(null)}>
      <div className="calibration-walkthrough" aria-live="polite">
        <div className="walkthrough-icons" aria-hidden="true">
          {calibrationSteps.map(([Symbol, label], index) => <span key={label} className={step === index ? "current" : ""}><Symbol size={24}/></span>)}
        </div>
        <h3><Icon size={18} aria-hidden="true"/> {step + 1}. {t(item[1])}</h3>
        <p>{t(item[2])}</p>
      </div>
      <footer className="walkthrough-actions">
        <Button type="button" variant="secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>{t("Back")}</Button>
        <Button type="button" onClick={() => setStep(step + 1 === calibrationSteps.length ? null : step + 1)}>
          {t(step + 1 === calibrationSteps.length ? "Done" : "Next")}
        </Button>
      </footer>
    </Modal>}
  </>;
}
export default function PortalGuide() {
  const { user, t, language } = useApp(),
    location = useLocation(),
    navigate = useNavigate(),
    i = langIndex(language);
  const seenKey = "candela-tour-seen-" + user.id;
  const [tour, setTour] = useState(() =>
    localStorage.getItem(seenKey) ? null : 0,
  );
  const [context, setContext] = useState(null);
  const fromUrl = new URLSearchParams(location.search).get("guide");
  const topic = topics.find((row) => row[0] === (context || fromUrl));
  useEffect(() => {
    const replay = () => {
      setContext(null);
      setTour(0);
    };
    window.addEventListener("lighting-tour", replay);
    return () => window.removeEventListener("lighting-tour", replay);
  }, []);
  useEffect(() => {
    setContext(null);
  }, [location.pathname]);
  function close() {
    localStorage.setItem(seenKey, "1");
    setTour(null);
    setContext(null);
    if (fromUrl) {
      const params = new URLSearchParams(location.search);
      params.delete("guide");
      navigate(
        { pathname: location.pathname, search: params.toString() },
        { replace: true },
      );
    }
  }
  const selector = topic
    ? selectors[topic[2]]
    : tour != null
      ? '.sidebar nav a[href="' + tourPaths[tour] + '"]'
      : null;
  useEffect(() => {
    if (!selector) return;
    let active;
    const mark = () => {
      const matches = selector.split(",").flatMap(part => [...document.querySelectorAll(part.trim())]);
      let next = matches.find(
        (x) =>
          x.getBoundingClientRect().width > 0 &&
          x.getBoundingClientRect().right > 0,
      );
      if (!next && tour != null) next = document.querySelector(".mobile-menu");
      if (next === active) return;
      active?.classList.remove("fleet-guide-target");
      active = next;
      active?.classList.add("fleet-guide-target");
      if (topic && active) active.scrollIntoView({ block: "nearest" });
    };
    mark();
    const ob = new MutationObserver(mark);
    ob.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-guide-next"] });
    const key = (e) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", key);
    return () => {
      ob.disconnect();
      active?.classList.remove("fleet-guide-target");
      window.removeEventListener("keydown", key);
    };
  }, [selector, location.pathname, location.search]);
  const pageTopic = topics.find((row) => row[1] === location.pathname);
  return (
    <>
      {pageTopic && !["/manage-bulbs", "/calibration"].includes(location.pathname) && !topic && (
        <div className="fleet-context-help">
          <button
            onClick={() => {
              setTour(null);
              setContext(pageTopic[0]);
            }}
          >
            {t("Show me how")}
          </button>
        </div>
      )}
      {(topic || tour != null) && (
        <aside
          className="fleet-tour"
          aria-label={t("Website tour")}
          aria-live="polite"
        >
          <strong>
            {topic
              ? topic[3 + i]
              : t("Website tour") + " · " + (tour + 1) + "/" + tourPaths.length}
          </strong>
          <p>
            {topic
              ? topic[6 + i]
              : t(
                  [
                    "Find a site and its divisions.",
                    "View controllers and their relay channels.",
                    "Add, edit, move or restore bulbs.",
                    "Select the circuit before entering a current reading.",
                    "Open illustrated guides and replay this tour.",
                  ][tour],
                )}
          </p>
          <footer>
            <Button variant="secondary" onClick={close}>
              {t(topic ? "Done" : "Skip tour")}
            </Button>
            {!topic && (
              <Button
                onClick={() => {
                  navigate(tourPaths[tour]);
                  if (tour === tourPaths.length - 1) close();
                  else setTour(tour + 1);
                }}
              >
                {t(tour === tourPaths.length - 1 ? "Help" : "Next")} ·{" "}
                {t(tourKeys[tour])}
              </Button>
            )}
          </footer>
        </aside>
      )}
    </>
  );
}
