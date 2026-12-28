// The first six channels keep their original sequence for deterministic historical fixtures.
export const campus = "NIT Warangal";
const plaza = "Hanamkonda Transit Plaza";
const station = "Kazipet Rail Square";
function channel(device, name, site, division, label, relay, ct, count, key, options = {}) {
  return { device, name, site, division, label, relay, ct, count, key, kind: "Street", ...options };
}
const entrance = (label, relay, ct, count, key, options) =>
  channel("LG001", "Campus entrance controller", campus, "Administrative Block", label, relay, ct, count, key, options);
const hostel = (label, relay, ct, count, key) =>
  channel("LG011", "Hostel loop gateway", campus, "Hostel Loop", label, relay, ct, count, key);
const adminLoop = (label, relay, ct, count, key) =>
  channel("LG002", "Administrative Block controller", campus, "Administrative Block", label, relay, ct, count, key, { previousSite: plaza, previousDivision: "East Apron", previousName: "Transit approach controller" });
const housingLoop = (label, relay, ct, count, key) =>
  channel("LG003", "Hostel area controller", campus, "Hostel Area", label, relay, ct, count, key, { previousSite: station, previousDivision: "Station Forecourt", previousName: "Station approach controller" });

export const fleet = [
  entrance("Entrance lights", "RLY1", "CT1", 5, "ENT-A", {
    legacyFeed: true, originalBulbs: 1, referenceBulbs: 1,
  }),
  hostel("Residence lane", "RLY1", "CT1", 4, "HOST"),
  channel("HM201", "Transit plaza high mast", plaza, "East Apron", "Passenger entrance", "RLY1", "CT1", 6, "PLAZA-E", { kind: "High-mast" }),
  channel("HM201", "Transit plaza high mast", plaza, "West Apron", "Bus bays", "RLY2", "CT2", 4, "PLAZA-W", { kind: "High-mast", historicalFault: true }),
  channel("HM305", "Station square high mast", station, "Station Forecourt", "Forecourt lamps", "RLY1", "CT1", 5, "RAIL-F", { kind: "High-mast" }),
  channel("HM305", "Station square high mast", station, "Service Lane", "Service access", "RLY2", "CT2", 3, "RAIL-S", { kind: "High-mast", maintenance: true }),
  entrance("Library walkway", "RLY2", "CT2", 3, "ENT-B"),
  entrance("Campus drive", "RLY3", "CT3", 8, "ENT-C"),
  entrance("Entrance high mast", "RLY4", "CT4", 1, "ENT-M", { kind: "High-mast", bulbType: "High-mast LED", watts: 150 }),
  adminLoop("Transit approach", "RLY1", "CT1", 10, "TR-A"),
  adminLoop("Passenger crossing", "RLY2", "CT2", 6, "TR-B"),
  housingLoop("Station approach", "RLY1", "CT1", 4, "ST-A"),
  housingLoop("East footpath", "RLY2", "CT2", 7, "ST-B"),
  housingLoop("Cycle parking", "RLY3", "CT3", 5, "ST-C"),
];
// Additional controller sizes exercise independent receiver state on the same registered device.
for (const [number, count, site, division, watts] of [
  [1,1,campus,"South gate",30], [5,5,plaza,"Passenger concourse",50],
  [8,8,station,"Station yard",100], [10,10,campus,"Sports grounds",150],
]) {
  const device = "SIM" + String(number).padStart(3,"0");
  for (let n=1; n<=count; n++) fleet.push(channel(device,division+" controller",site,division,
    division+" circuit "+n,"RLY"+n,"CT"+n,2+n%5,device+"-L"+n,{watts, multiplex:true, auxContact:number===10}));
}
export const inventory = [
  ...fleet,
  hostel("Hostel north (shared sensor)", "RLY2", "CT2", 2, "HOST-N"),
  hostel("Hostel south (shared sensor)", "RLY3", "CT2", 2, "HOST-S"),
  hostel("Store entrance (sensor unassigned)", "RLY4", null, 1, "HOST-U"),
];
export const capabilities = new Map();
for (const c of inventory) {
  const record = capabilities.get(c.device) || { hardwareModel: "LumenGrid virtual controller", relayKeys: [], ctKeys: [] };
  record.relayKeys.push(c.relay);
  if (c.ct && !record.ctKeys.includes(c.ct)) record.ctKeys.push(c.ct);
  capabilities.set(c.device, record);
}
export const channelName = ({ device, relay, ct }) => [device, relay, ct].join("/");
const enrollment = fleet.map(({device, relay, ct}) => ({device, relay, ct}));
export const extraChannels = enrollment.slice(1);
if (process.argv[2] === "--extra") console.log(JSON.stringify(extraChannels));
if (process.argv[2] === "--enrollment") console.log(JSON.stringify(enrollment));
if (process.argv[2] === "--channels")
  console.log(JSON.stringify(fleet.map(({device, relay, ct, count, watts = 30}) => ({
    device, relay, ct, ratedWatts: count * watts, tariff: 8, automaticCommissioned: false,
  }))));
