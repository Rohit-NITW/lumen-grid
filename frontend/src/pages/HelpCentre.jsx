import { Link } from "react-router-dom";
import {
  MapPin,
  Layers3,
  Cpu,
  ToggleRight,
  Lightbulb,
  CopyPlus,
  Pencil,
  Trash2,
  ArchiveRestore,
  Move,
  Power,
  SlidersHorizontal,
  Gauge,
  Zap,
  Bell,
  WifiOff,
} from "lucide-react";
import { useApp } from "../context";
import { PageHeading, Button } from "../components/UI";
import { topics, langIndex } from "../components/guideTopics";
const icons = [
  MapPin,
  Layers3,
  Cpu,
  ToggleRight,
  Lightbulb,
  CopyPlus,
  Pencil,
  Trash2,
  ArchiveRestore,
  Move,
  Power,
  SlidersHorizontal,
  Gauge,
  Zap,
  Bell,
  WifiOff,
  Zap,
  SlidersHorizontal,
];
export default function HelpCentre() {
  const { language, t } = useApp(),
    i = langIndex(language);
  return (
    <div className="fleet-page">
      <PageHeading title={t("Help")}>
        <a
          className="button secondary"
          href="/fleet-operator-manual.pdf"
          download
        >
          {t("Download manual")}
        </a>
        <Button
          onClick={() => window.dispatchEvent(new Event("lighting-tour"))}
        >
          {t("Replay tour")}
        </Button>
      </PageHeading>
      <div className="fleet-help-grid">
        {topics.map(([id, href, selector, ...copy], n) => {
          const Icon = icons[n];
          return (
            <article className="panel fleet-pick" key={id}>
              <Icon size={25} />
              <h2>{copy[i]}</h2>
              <p>{copy[i + 3]}</p>
              <Link className="button secondary" to={href + "?guide=" + id}>
                {t("Show me how")}
              </Link>
            </article>
          );
        })}
      </div>
      <p>
        {t(
          "Electrical installation and commissioning require qualified personnel.",
        )}
      </p>
    </div>
  );
}
