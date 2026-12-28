# Integrated Candela portal review

Verified on macOS arm64 on 28 December 2026. The running website uses Express, the built React frontend, PostgreSQL, SQLite, Firebase Authentication and Realtime Database emulators, and a simulated LG001. Its review namespace is `demo-candela-complete`.

| Check | Result |
| --- | --- |
| Original portal and native gateway regressions | 35 tests passed on an isolated PostgreSQL cluster and SQLite fixtures. Coverage includes sessions, role gates, deep links, inventory, approval, tariff, exact case-sensitive bulb IDs, missing devices, old event pairs, native gateway operations and authorization revocation. |
| CT processing and coordination | 18 Stage 2 tests passed. The browser API supports six observed captures, reference-current handling and persisted profile versions. |
| Combined energy reporting | A regression spanning the first CT classification and midnight IST checked source selection, costs at the portal tariff and daily totals. Missing coverage remains unknown and the original Firebase history stays available. |
| Browser walkthrough | The moderator signed in, navigated NITW → Administrative Block → 30W bulbs → LG001, opened both waveform and RMS graphs, completed all three OFF/ON cycles, and received TEST ON/OFF acknowledgements with output disabled. CSV export, profile restoration and read-only admin access passed. A final CSV check found the simulation source label on every exported review row. |
| Firebase rules and end-to-end service | The four shipped emulator suites passed with Java 21 on isolated ports. The policies read back from both tested namespaces matched the shipped JSON. Auth, device scope, waveform retry, durable receipt, observed calibration and scoped command submissions were exercised. |
| Review simulator | The device identity wrote new frames and received matching acknowledgements under the rules installed in the active namespace. The unauthorized heartbeat read was rejected. LG001 refreshed through the legacy importer and LG003 retained missing readings. |
| Source-only install and restart | Three locked npm installs and the frontend build passed from a clean source tree. An isolated run on alternate loopback ports exported and restored Auth and RTDB. The same simulator identity, 720 seed windows, and two baseline profiles survived the restart. |
| Firmware | The ESP32 source comes from the LG001 CT-only release. The inhibit test was rerun against the release. It accepted a GPIO32 acquisition with relay output inhibited, rejected a late sample, and rejected a physical build with an unknown pin and polarity. The original Core 3.3.12 compilation and queue tests are recorded in the [firmware report](../stage2/FirmwareTests/RESULTS.md). |

## Reproduce

1. Starting from the [review guide](../scripts/review/README.md), install the dependencies and build the site.
2. Run `npm test` from the root with local port 55432 available. It starts a disposable database. Run `npm test --prefix stage2/Backend` for the CT backend tests.
3. Run `npm run check --prefix stage2/Firebase` with Java 21 available to exercise device and operator rules using a separate local emulator instance.
4. Start the review and run its smoke check. Navigate the site in your browser and follow the [calibration walkthrough](../COMPLETE_WEBSITE.md).
5. With Chrome installed and the local simulator running, install the browser test dependency with `npm ci --prefix stage2/Website/tests` and run `node frontend/tests/gateway-review.mjs`. The test exercises all six observed captures, creates a simulated profile and restores the standard review profile.

## Boundaries of the verification

The calibrated current, load changes, readings, tariff example and TEST receipts in this review are simulated. Accuracy on a 30 W streetlight, cellular reliability on the installed board, actual relay GPIO and polarity, and safe startup with the final electrical configuration require physical commissioning. The previous CT-only release documents its earlier lab and firmware evidence. Automated multi-device provisioning, multi-relay operation, scheduling and fleet management are outside this single-channel release.

The React build and the service start were verified locally. The Render instructions and Dockerfile are supplied for a future staging deployment. The local Docker daemon was unavailable for an image build. A hosted deployment, merged staging Firebase rules, the private credentials and a restart on a Render persistent disk still require verification.
