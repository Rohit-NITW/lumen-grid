# Equipment and access

## Find an installation

Open **My Lights** and choose a controller. The cards under it show each relay group, its enclosing location and division, the mapped current sensor, active bulb count, total installed watts and expected current. **Manage bulbs** opens that group’s inventory. Choose a bulb ID for its assignment, installation details, electrical reports and fault history where available. The top location selector scopes listings and reports. **Find bulbs** accepts a display ID, original device ID, name, street, controller or location.

A controller may serve several groups. Match the case-sensitive device label, relay key and CT key to the installed firmware. A group named “East street” can be renamed while its underlying `RLY1` identity stays stable. A circuit with one CT gives one group measurement. In a high-mast layout, choosing a labeled branch opens its group. Choose an individual bulb from the inventory table.

## Set up a controller

Open **Controllers → Add controller**. **Save for later** stores a draft for your signed-in account. Reopen **Add controller → Continue saved setup** to resume. **Finish setup** commits the controller, its groups and their bulbs together.

| Step | What to enter |
| --- | --- |
| 1. Location | Choose the location and division. The create-location option saves a location and its first division immediately. Municipality, zone and ward are optional. |
| 2. Controller | Enter **Controller ID on its label** exactly, a readable name, the lighting layout and connection type. |
| 3. Installed hardware | Enter actual relay and current-sensor counts. Select the measurement capabilities physically present. These values describe the installation. |
| 4. Relay groups | Give each numbered relay a recognizable street or group name. |
| 5. Bulbs | Set the count and rated watts for each group. A count of zero keeps an empty group. Use separate edits later for bulbs with different ratings. |
| 6. Current sensors | Choose the installed CT for each group or **No sensor assigned**. Assign each sensor once per controller. |
| 7. Connection | Click **Check connection**. The check uses the configured gateway adapter and its registered channel. An offline or pending assignment can still be saved. |
| 8. Calibration | Review the calibration step. Once the layout is saved, open the configured group’s **Control and calibrate** link for the supported modes. |
| 9. Review | Verify the relay and CT keys, counts and proposed bulb IDs. Edit individual IDs as needed and click **Finish setup**. |

The directory can record layouts with 1–64 relays, 0–64 sensors and up to 250 bulbs per submission. Saving a layout does not provision a gateway, determine GPIO polarity, enable a driver or verify its firmware. Hardware control requires a configured runtime channel, authorized operator, fresh gateway status, hardware support and the applicable commissioning checks. In the local review environment the gateway output stays inhibited.

## Add, move and retire bulbs

- **+ Add bulb** adds one inventory record to the selected group. **+ Add multiple bulbs** accepts a count, prefix, optional starting number and wattage. Review the proposed IDs and names. Expand **Installation details** for type, manufacturer, installation date, expected current and notes. A duplicate ID rejects the entire submission.
- **Edit** changes the display ID, name or installation details. Renaming a historic `LG001` bulb preserves its original Firebase device key and database identity. Group-only inventory bulbs receive their group’s mapping. Creating a bulb named `LG002` inside a group does not grant its hardware permissions or attach an independent Firebase feed. For a separately reporting legacy device use **Settings → Locations** and register its exact hardware ID.
- Select bulbs using their checkboxes to **Edit selected** or **Move selected**. Moving updates the destination group and division. Changing the physical assignment, rated watts, expected current, bulb type or the active membership flags the affected groups for calibration review. Review those groups before relying on their expected-current alerts.
- **Delete → Delete bulb** archives the selected record. It disappears from active totals and stays searchable in **Recently deleted**. Use **Restore** to return it to its assignment. Display IDs remain reserved during archival.
- **Delete permanently** appears to an authorized user on eligible archived records. Type the exact bulb ID to proceed. The backend preserves hardware-linked records and records with individual readings. Purge applies to one eligible inventory record at a time. Keep a record archived when its installation history matters. If a concurrent edit is reported, refresh, review the current assignment and select the record again.

## Interpret group data

**Installed watts** sums the rated wattages of active group members. **Expected current** sums individual expectations when all active members have one, or uses the healthy group current supplied in **Edit group**. An empty value means the expectation is unknown. The **Current tolerance (%)** describes the group fault comparison.

The electrical report uses timestamped channel measurements. A shared CT cannot independently identify which bulb is drawing current. The report records confirmed group energy once. In individual bulb tables the group estimate is allocated in proportion to the *current* active members’ rated watts. A 30 W bulb in a group totaling 120 W receives one quarter of the group estimate. Editing membership or ratings can change those historical allocations. The group ledger retains the original recorded interval values. Missing coverage stays unknown. A currency amount calculated from estimated kWh is an estimated cost. Separately reported legacy meter readings retain their own source and history.

## Organize sites

In **Settings → Organizations and locations**, leave **Organization to edit** on **Create organization**, enter the name and choose **Save organization**. Choose an existing organization to rename it. Under **Location to assign**, select the site, select its target under **Assigned organization** and choose **Save location assignment**. Select the unassigned option to detach the site. Reassign or detach every site before choosing **Remove empty organization → Confirm removal**. A changed name or assignment may require refreshing before a new edit. These groupings help organize the workspace. Account permissions continue to apply across the workspace.

## Manage operator access

Use **Admin requests** to approve or reject a registration. Then go to **Settings → Accounts and permissions → Edit permissions** for the approved account. Choose a role, tick any actions to block for that person, and click **Save access**. The default role for ordinary approved accounts is Viewer. Reopen the page to refresh menu visibility after a change. The backend reads current permissions on each request, including requests made using an existing session.

| Role | Default access |
| --- | --- |
| Super administrator | All operations, account access decisions and eligible permanent removal. |
| Administrator | Equipment, controllers, reports, calibration, switching, schedules, alerts, maintenance and tariff changes. |
| Operator | Reports, switching, calibration, schedules and alert acknowledgement. |
| Maintenance technician | Reports, calibration, alerts and maintenance locks. |
| Viewer | Monitoring and reports. |

**Add bulbs**, **Edit and move bulbs**, **Archive and restore**, **Bulk changes** and **Manage controllers** are distinct permissions. Bulk actions require both the underlying action and bulk access. Blocking **Operate relays** is effective even when a Firebase assignment exists. Portal permission and a gateway-specific Firebase operator assignment are both required for a command. The original moderator account and your own access are protected on the edit screen. Account changes are audited.

## Repeatable software checks

Build the frontend, install the Stage 2 website test dependencies and use a local installation of Google Chrome. From the package root run the following.

```sh
npm ci
npm ci --prefix stage2/Website/tests
npm run build
node frontend/tests/equipment-wizard.mjs
```

The browser test creates an isolated loopback PostgreSQL database, signs in, completes the wizard, resumes a saved draft and exercises add, rename, archive and restore through the website. The gateway is disabled for this test. The backend suite includes real permission changes with an existing login, scoped map status and multi-channel energy accounting.
