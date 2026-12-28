function channelParts(group, config) {
  if (!config?.stage2_enabled || !group?.ct_key || group.disabled_at || group.registry_pending) return null;
  const parts = [group.device_id, group.relay_key, group.ct_key];
  const available = config.stage2_channels?.some(
    ({ device, relay, ct }) =>
      device === parts[0] && relay === parts[1] && ct === parts[2],
  );
  return available ? parts.map(encodeURIComponent).join("/") : null;
}
export function gatewayLink(group, config) {
  const parts = channelParts(group, config);
  return parts ? "/gateways/" + parts : null;
}
export function relayEndpoint(group, config) {
  const parts = channelParts(group, config);
  return parts ? "/stage2/channels/" + parts : null;
}
