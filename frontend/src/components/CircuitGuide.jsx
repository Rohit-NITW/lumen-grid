import {
  Radio,
  ToggleRight,
  Activity,
  Lightbulb,
  ChevronRight,
} from "lucide-react";
const equipment = [
  [Radio, "Controller", "Receives the request"],
  [ToggleRight, "Relay", "Switches the group"],
  [Lightbulb, "Lights", "Share this circuit"],
  [Activity, "Current sensor", "Reports what the lights draw"],
];
export default function CircuitGuide({ focus }) {
  return (
    <ol className="circuit-guide" aria-label="Equipment on this circuit">
      {equipment.map(([Icon, name, detail], i) => (
        <li key={name} data-focus={focus === name || undefined}>
          <Icon aria-hidden="true" size={25} />
          <span>
            <strong>{name}</strong>
            <small>{detail}</small>
          </span>
          {i < 3 && (
            <ChevronRight
              className="guide-arrow"
              size={14}
              aria-hidden="true"
            />
          )}
        </li>
      ))}
    </ol>
  );
}
