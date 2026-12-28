import { useEffect, useRef, useState } from "react";
import { Button } from "./UI";

export default function RelaySlider({ data, disabled, perform }) {
  const { gateway, group, bulbs = [], maintenance, capabilities } = data;
  const confirmed = gateway.commanded === "ON" ? 100 : 0;
  const [value, setValue] = useState(confirmed);
  const [proposed, setProposed] = useState(null);
  const [awaiting, setAwaiting] = useState(false);
  const dragging = useRef(false);
  const test = gateway.mode === "TEST",
    active =
      capabilities.canSwitch &&
      gateway.online &&
      (test ? gateway.output === "DISABLED" : capabilities.physical) &&
      !disabled &&
      !gateway.pending;
  useEffect(() => {
    if (!dragging.current) setValue(confirmed);
  }, [confirmed, gateway.session]);
  useEffect(() => {
    setProposed(null);
    setValue(confirmed);
    dragging.current = false;
  }, [group?.version, gateway.session]);
  function release(next) {
    dragging.current = false;
    setValue(confirmed);
    if (!active || awaiting) return;
    const action = next >= 50 ? "ON" : "OFF";
    if (maintenance?.locked && action === "ON") return;
    setProposed(action);
  }
  async function apply() {
    if (
      awaiting ||
      !active ||
      !proposed ||
      (proposed === "ON" && maintenance?.locked)
    )
      return;
    setAwaiting(true);
    try {
      await perform("relay", {
        state: proposed,
        expectedMode: gateway.mode,
        groupVersion: group?.version,
        confirmAffected: true,
      });
    } finally {
      setProposed(null);
      setAwaiting(false);
    }
  }
  return (
    <div className="relay-slider">
      <label>
        <strong>{test ? "Test relay switch" : "Relay switch"}</strong>
        <span className="slider-track-label">
          <span>OFF</span>
          <span>ON</span>
        </span>
        <input
          aria-label={test ? "Test relay switch" : "Relay switch"}
          type="range"
          min="0"
          max="100"
          step="1"
          value={dragging.current ? value : confirmed}
          aria-valuetext={
            proposed ? "Confirm " + proposed : confirmed ? "ON" : "OFF"
          }
          disabled={!active || awaiting}
          onChange={(e) => {
            dragging.current = true;
            setValue(+e.target.value);
          }}
          onPointerUp={(e) => release(+e.currentTarget.value)}
          onPointerCancel={() => {
            dragging.current = false;
            setValue(confirmed);
          }}
          onKeyDown={(e) => {
            if (
              [
                "ArrowRight",
                "ArrowUp",
                "End",
                "ArrowLeft",
                "ArrowDown",
                "Home",
              ].includes(e.key)
            ) {
              e.preventDefault();
              release(
                ["ArrowRight", "ArrowUp", "End"].includes(e.key) ? 100 : 0,
              );
            }
          }}
        />
      </label>
      <p className="gateway-help">
        {test
          ? "A TEST request asks the controller for a receipt. The output stays disabled."
          : "Drag to ON or OFF, or use the arrow keys. Review the connected lights before confirming."}
      </p>
      {proposed && (
        <div className="notice" role="group" aria-label="Confirm relay request">
          <div>
            <strong>
              {test ? "Test " + proposed : "Switch " + proposed} ·{" "}
              {group?.name || "RLY1"}
            </strong>
            <p>
              {bulbs.length} connected {bulbs.length === 1 ? "light" : "lights"}
              :{" "}
              {bulbs
                .map((b) => b.bulb_name + " (" + b.bulb_code + ")")
                .join(", ") || "None assigned"}
            </p>
            <div className="gateway-actions">
              <Button onClick={apply} disabled={!active || awaiting}>
                Confirm {proposed}
              </Button>
              <Button variant="secondary" onClick={() => setProposed(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
