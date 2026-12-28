export function gatewayLink(group, config) {
  if (!group?.ct_key || !config?.stage2_enabled) return null;
  const { device_id: device, relay_key: relay, ct_key: ct } = group;
  const primary = device === "LG001" && relay === "RLY1" && ct === "CT1";
  const channels = config.stage2_channels ?? [
    { device: "LG001", relay: "RLY1", ct: "CT1" },
  ];
  if (
    !channels.some(
      (c) => c.device === device && c.relay === relay && c.ct === ct,
    )
  )
    return null;
  return primary
    ? "/gateways/LG001"
    : "/gateways/" + [device, relay, ct].map(encodeURIComponent).join("/");
}
