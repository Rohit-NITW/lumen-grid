# Calibration, load estimates and electrical reports

## Calibrate a monitored circuit

1. Open **Calibration**. Find the controller by its visible ID or narrow the list by location and division. A controller can have several relays.
2. Select the relay. Check its lighting circuit, CT, installed quantity, individual wattage, total rated power and last calibration. **View Connected Bulbs** shows its inventory. A circuit with a shared or missing CT needs an independent sensor assignment before its current can be attributed to it.
3. Confirm that all intended lamps are operating normally. Enter the total measured reference current in A or mA. For example, 1.460 A and 1460 mA represent the same current. Enter the measured lighting-supply voltage if available. The configured nominal voltage is shown separately.
4. Review the selected circuit and start. Keep the supervised calibration page open. The local simulator runs three OFF/ON cycles. The CT-only workflow takes fresh OFF and ON observations from an independently operated, approved test load. Automatic physical switching requires separately commissioned hardware.
5. Follow the progress display and use **Stop** to end the session if needed. Review the saved profile or retry a failed attempt. The active profile changes only when the new profile passes validation. Use **Calibration History** to inspect, download or restore a circuit’s profile.

A new profile retains the CT offset and measured noise/repeatability information, current-conversion factor, detection thresholds, connected-light snapshot and reference current. Absolute sensor accuracy is unknown until validated. The circuit reference can include measured voltage, expected range and a per-light baseline. Older profiles show only what was recorded at the time.

## Interpret a possible failure

Open the relay or an associated bulb page. **Circuit readings** separates the current measured by its CT from the estimated reference per light. On a circuit with ten identical 30 W lights calibrated at 1.460 A, each lamp’s healthy reference is 0.146 A. If the circuit repeatedly measures close to 1.168 A under suitable conditions, its estimated operating count is eight. Two lights may require inspection. The shared sensor cannot identify their IDs.

The estimator compares distinct, recent captures from the same controller boot and calibration profile. It checks the intended switching state, stabilization time, voltage variation, waveform quality, measurement resolution and the error around a whole-light estimate. It preserves the healthy reference when current drops. Different wattages or types, a changed inventory, offline devices, scheduled OFF periods or inadequate resolution suppress the count. Abnormal but inconclusive current calls for a circuit inspection. In the simulator the virtual test load has controlled operating conditions. Physical counts require a suitable verified meter, known accuracy and validated operating conditions.

## Read voltage and power

**Voltage and power** on the circuit or bulb page shows the voltage value, its source and recording time. The calibration voltage is a historical manual reading. An operator can edit the nominal supply and known power factor in the relay configuration. A time-linked voltage or active-power sample is labelled as a simulated meter or verified meter according to its source.

| Reading | Meaning |
| --- | --- |
| Current, A | Calibrated RMS current for the group connected to the selected CT. |
| Apparent power, VA | RMS voltage multiplied by RMS current when both are available. |
| Active power, W | A paired meter value, or an estimate from voltage × current × an explicitly supplied power factor. |
| Energy, kWh | Integration of paired meter power or estimated power over accepted intervals. Without electrical power inputs, observed ON time × rated watts ÷ 1000 provides an estimate. |
| Expenditure, INR | Interval energy multiplied by the tariff stored for that interval. A missing tariff leaves the cost unavailable. |

A group share on a bulb page uses its installed wattage. Use the circuit report for combined totals. Each independently mapped relay contributes once, regardless of how many individual bulbs are linked to it. The local virtual meter supplies simulated voltage, active power and power factor. Field metering accuracy depends on the actual instrument and commissioning evidence.

## Run a report

Open **Reports**. Use any combination of organisation, location, division, controller and relay. Changing a parent filter clears its dependent filters. Select a preset or custom dates. Presets include live, last hour, last 24 hours, today, yesterday, last seven or 30 days, current or previous month and the current year. Custom dates use India Standard Time and accept periods up to 367 days. An individual bulb has its own electrical history page.

**Data coverage** measures observed circuit-time divided by possible circuit-time across the selected inventory. A circuit with no independent CT contributes no observed time. Blank values mean no supported observation. A confirmed OFF interval can contribute zero kWh. Missing captures, controller restarts or acquisition intervals beyond the accepted continuity limit leave gaps. Totals cover observed time and are not extrapolated across gaps.

Choose current, current extremes, healthy reference, meter voltage, interval power, operating circuit-hours, abnormal readings, energy, expenditure or coverage. Current and voltage traces across multiple circuits represent averages of available readings. Energy and expenditure add across those circuits. The **Month** grouping sums available interval data for additive measures. Choose a circuit in **Circuit totals** to drill into its history. **Download** supports the displayed scope’s time series or per-circuit totals in CSV, Excel and PDF. The report records source labels and uses IST and INR. The [local verification record](platform-evidence/electrical-simulation-verification.json) contains the measured ten-light simulation, its recovered incident and the fleet report timings.
