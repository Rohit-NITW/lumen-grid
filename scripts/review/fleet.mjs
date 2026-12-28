// Every entity in this list belongs only to the loopback demonstration.
export const fleet = [
  { device: "LG001", relay: "RLY1", ct: "CT1", count: 1, key: "" },
  {
    device: "LG011",
    name: "Hostel loop gateway",
    site: "NITW",
    division: "Hostel Loop",
    label: "Residence lane",
    relay: "RLY1",
    ct: "CT1",
    count: 4,
    key: "HOST",
    kind: "Street",
  },
  {
    device: "HM201",
    name: "Transit plaza high mast",
    site: "Hanamkonda Transit Plaza",
    division: "East Apron",
    label: "Passenger entrance",
    relay: "RLY1",
    ct: "CT1",
    count: 6,
    key: "PLAZA-E",
    kind: "High-mast",
  },
  {
    device: "HM201",
    name: "Transit plaza high mast",
    site: "Hanamkonda Transit Plaza",
    division: "West Apron",
    label: "Bus bays",
    relay: "RLY2",
    ct: "CT2",
    count: 4,
    key: "PLAZA-W",
    kind: "High-mast",
    historicalFault: true,
  },
  {
    device: "HM305",
    name: "Station square high mast",
    site: "Kazipet Rail Square",
    division: "Station Forecourt",
    label: "Forecourt lamps",
    relay: "RLY1",
    ct: "CT1",
    count: 5,
    key: "RAIL-F",
    kind: "High-mast",
  },
  {
    device: "HM305",
    name: "Station square high mast",
    site: "Kazipet Rail Square",
    division: "Service Lane",
    label: "Service access",
    relay: "RLY2",
    ct: "CT2",
    count: 3,
    key: "RAIL-S",
    kind: "High-mast",
    maintenance: true,
  },
];
export const extraChannels = fleet
  .slice(1)
  .map(({ device, relay, ct }) => ({ device, relay, ct }));
export const channelName = (c) => [c.device, c.relay, c.ct].join("/");
if (process.argv[2] === "--extra") console.log(JSON.stringify(extraChannels));
if (process.argv[2] === "--channels")
  console.log(
    JSON.stringify(
      fleet.map(({ device, relay, ct, count }) => ({
        device,
        relay,
        ct,
        ratedWatts: 30 * count,
        tariff: 8,
        automaticCommissioned: false,
      })),
    ),
  );
