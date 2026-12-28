# Build the LG001 relay page
## 1. Start with the working page

Create one **Relay control** page for gateway **LG001**, output **RLY1**. First run the supplied page on your laptop. You can later use the same files or move their logic into your own dashboard. The phone connects to Firebase over the internet. The ESP32 connects to the same database through its Airtel SIM.

| File in the website package | What to do with it |
|---|---|
| `Website/public/index.html` | Page layout, operator login, two buttons, output, status and dates. Open this file in a text editor to change labels or layout. |
| `Website/public/style.css` | Responsive card, colors, focus states and small-screen layout. Change this file for branding. |
| `Website/public/firebase-config.js` | Paste your public Firebase web app settings here. |
| `Website/public/relay-protocol.js` | Exact database path, command builder, presence calculation, acknowledgement matching and result text. Reuse this file in your new site. |
| `Website/public/script.js` | Sign in, listen for updates, send commands, handle errors and sign out. This is the example to follow when wiring your buttons. |
| `Website/firebase.json` | Hosting configuration. Publishes only the public folder to an explicitly named site target. |
| `Firebase/` | Administrator setup, rules, data example and optional emulator role tests. Keep this folder outside the site's public folder. |

**Quick start on Windows.** Extract the ZIP using **Extract All**. Open the extracted folder in File Explorer. Open `Website/public/firebase-config.js` in Notepad or VS Code. In Firebase Console select your existing LumenGrid project → gear icon → **Project settings** → **General** → **Your apps**. Select the web app, or choose **Add app → Web** and register a name such as *LG001 relay test*. Select the **Config** snippet. Copy the matching values into the supplied file and save. Use the exact HTTPS database URL shown on **Build → Realtime Database → Data**, including its region. The web API key is a client setting. Device email, device password, tokens, service-account JSON and private keys belong outside the website.

In File Explorer open the extracted `Website` folder. Click its address bar, type `cmd`, press Enter and run the following command. Leave the window open while testing. If `py` is missing, install Python 3 for Windows with the launcher, or run the same command with `python`.

```text
py -m http.server 8000 --bind 127.0.0.1 --directory public
```

Open **http://localhost:8000** in your browser. Sign in with a separate operator email and password. The page needs internet access to load Firebase JS SDK **11.10.0**. Opening index.html by double-clicking it can block JavaScript modules. If the port is busy, use 8001 in both places. Stop the local server with Ctrl+C.

## 2. Give the operator the right access

1. In Firebase Console open **Build → Authentication → Sign-in method** and enable **Email/Password** if needed. In **Users → Add user**, create an operator account you control. Copy its UID. Keep the existing LG001 gateway account. With a shared UID Firebase cannot distinguish a human click from a gateway receipt. Give the person and the gateway different UIDs. If a previous web client exposed the device password, rotate it and enter the new value only in the private firmware configuration.
2. Open **Realtime Database → Data → gatewayRegistry → LG001**. Confirm `enabled` is the Boolean `true`, and `writerUid` matches the UID of the gateway's Authentication account. This is the authorization structure named by the supplied firmware guide. If your registry has a different structure, adapt the two role lookups in the rules before publishing.
3. In **Data**, create only the leaf `relayOperators/LG001/YOUR_OPERATOR_UID` as Boolean `true`. Replace the last segment with the actual UID. If using the console's **+** button, add each missing parent with its child in the same edit. Firebase removes empty objects. Use the Firebase project administrator account for this setup.
4. Back up the **currently published Rules** and export the original data before any rules change. Merge the two new root branches in `Firebase/database.rules.json` into that backup. The provided JSON is the complete policy for the new area. Publishing it alone on your existing database would remove the rules for monitoring. See the practical guide or `Firebase/ADMIN_SETUP.md` for exact merge, access testing and rollback steps.
5. Check signed-out, operator, gateway and unassigned-user permissions. The operator can write the command and read the answer. The assigned gateway can read the command and write health and acknowledgements. Clients must be unable to grant themselves an operator role or change their assigned registry UID.

## 3. Put these controls on the page

| Element to include | Where its value comes from | What the operator should see |
|---|---|---|
| Operator login and sign-out | Firebase Authentication | The current operator and any sign-in or access error. |
| Gateway and channel | Fixed target `LG001` and `RLY1` | The operator can identify the exact output before clicking. |
| Online / offline | Fresh device heartbeat AND browser's Firebase connection | Device age under three heartbeat intervals is online. At the default settings the limit is 45 seconds. If the browser disconnects, say “Website disconnected”. |
| Operating mode | Latest device `health.mode` | TEST or LIVE. The device chooses this. The page cannot arm LIVE mode. |
| Green **Turn ON**, red **Turn OFF** | One click sends one new command | Disable both during the write and while an unexpired command is waiting. Disable control if the device is offline. |
| Last requested state and ID | The Firebase command record | Show ON/OFF and the unique ID. Keep the request visible while waiting. |
| Last reported GPIO output | Device heartbeat, or a newer matching LIVE acknowledgement from this session | ON, OFF, disabled in TEST, or unknown. Retain the “last reported” label when stale. |
| Command status | Write response, matching acknowledgement, deadline and session | Sending, waiting, acknowledged, rejected, delivery unconfirmed, timed out, or previous session. |
| Response time and heartbeat | Server `acknowledgedAt` and `lastSeen` | Show local date and time. The second value should keep advancing even with no commands. |
| Website-only write test | Separate `websiteTest` node | Allows testing a real database write before the gateway exists. The UI reports storage only. |
| Lamp feedback | No lamp sensor runs in this stage | Display “Lamp feedback is unavailable in Stage 1.” An operator can record a visual observation during commissioning. |

## 4. Connect your buttons to the firmware

The exact base path is **`relayStage1/LG001/RLY1`**. Firebase names and capitalization are significant. The original LG001 measurement path `devices/LG001/readings/live` belongs to current monitoring. Wire the new button to the relay base path.

| Path relative to that base | Website action | Gateway action |
|---|---|---|
| `health` | Subscribe to the exact node with `onValue`. | Publish heartbeat, mode, session and GPIO readback. |
| `command` | Write one complete object on a new click. Listen for the current command so refresh recovers it. | Poll the small `command/commandId` leaf, then read and validate the full command when its ID changes. |
| `acknowledgements/TEST/<commandId>` | Subscribe to this single leaf for a TEST command. | Record physical output as DISABLED on successful TEST receipt. |
| `acknowledgements/LIVE/<commandId>` | Subscribe to this single leaf for a LIVE command. | Record GPIO readback after attempting a valid LIVE command. |
| `websiteTest` | Write a WEB_ONLY test with its own ID. | Never read this path. |

Global Firebase paths **`.info/connected`** and **`.info/serverTimeOffset`** describe the browser's connection and estimated server clock. Device presence also requires `health.lastSeen`. Read only the individual paths above. Reading the whole root, `RLY1`, or the entire acknowledgement collection requires different permissions and is unnecessary.

**On each click** use the included `commandFor()` and the current device heartbeat. Generate a new 20-character key with `push(ref(...)).key`. Use the mode and session published by the device. Begin at sequence 1 in a new session. Otherwise increment the latest command sequence by one. `issuedAt` is Firebase's server timestamp. `expiresAt` is an absolute UTC time in milliseconds fixed at the click, using the browser's server offset plus the device's timeout minus a 1.5-second allowance. With the default 20-second timeout, a slow connection may be rejected. Display that outcome and let the operator decide whether to issue a fresh command.

The supplied website sends one authenticated HTTPS PUT and displays “Sending” during the request. The server's confirmed response or the real command listener establishes that a write reached Firebase. The website does not queue an offline relay write. Two operators clicking together are arbitrated by the database rules. A second different command can replace a command after its matching receipt or expiry. A session change permits a fresh sequence. Refresh reads existing records and never sends a command.

**When a receipt arrives**, match all five values: command ID, mode, session, sequence and requested state. A matching TEST_RECEIVED shows “ON command received by ESP32. Physical relay disabled.” A matching LIVE APPLIED with ON readback shows “Relay ON command acknowledged. GPIO readback ON.” OFF follows the same pattern. EXPIRED, INVALID, STORAGE_ERROR, OUTPUT_ERROR or INTERRUPTED is a failed or uncertain operation. A timeout can precede a late receipt. Keep listening for the matching ID while it remains selected. Only display a current GPIO value from the current device session.

## 5. Test the page before redesigning it

| Step | Action | Evidence |
|---|---|---|
| 1 | With the board disconnected, sign in. Open Firebase **Data** in a second tab. Select **Website-only write test**. | Gateway may show offline. The test buttons become available after Firebase connects. |
| 2 | Press **Turn ON**. Expand the base path → `websiteTest`. | New ID, `state: "ON"`, `mode: "WEB_ONLY"`, numeric `issuedAt`. No device acknowledgement is expected. |
| 3 | Press **Turn OFF**. | A different ID, OFF, and a new timestamp appear at the same test path. |
| 4 | On the board, use the Stage 1 firmware with TEST mode and verified low-voltage power. Clear the website-only checkbox. | Fresh `health`, matching session, mode TEST, output DISABLED. Turn ON/OFF now writes to `command`. |
| 5 | Click ON. Read Serial Monitor, `command` and `acknowledgements/TEST/<id>`. Wait for the result, then click OFF. | Both round trips have unique IDs matching in the browser, Firebase and Serial Monitor. GPIO stays disabled. |
| 6 | Refresh the website. Test with a signed-out or unassigned user, then remove gateway connectivity on the low-voltage bench. | Refresh adds no command. Unauthorized writes fail. After the heartbeat window, normal control disables. |
| 7 | After the board's relay pin, polarity and boot behavior are verified, use the LIVE firmware and isolated low-voltage contact test. | A new session appears. LIVE acknowledgements carry the ON/OFF GPIO readback. Physical contacts need their own check. |

## 6. Carry the control into your future dashboard

If you are using plain HTML, keep the four files beside `index.html` and link to the page from your dashboard navigation. Both sites can use the same Firebase project. If you embed the card in an existing page, copy the form, card, status fields and their IDs, load the script once as a JavaScript module, and scope the CSS selectors to your card to preserve your design.

In React, Vue or another framework, import the pure functions from `relay-protocol.js`. Reuse your existing initialized Firebase app and signed-in operator. On mount, subscribe to health, command, websiteTest, connection and time offset. When the current command changes, unsubscribe from the previous acknowledgement leaf and subscribe to the new one. On sign-out or unmount, unsubscribe and clear cached identity, state and timers. Bind button disabled states to the same conditions as the reference page. Preserve the one-shot write behavior. Keep device credentials entirely on the ESP32.

**Brief to hand to your website developer**

> Add a mobile-friendly LG001 / RLY1 control card. Use the supplied Firebase v11.10.0 page as the reference. Only assigned operators can send ON or OFF. Take the mode, session, expiry settings and heartbeat from the gateway. Show requested state separately from acknowledged GPIO output. Match the receipt to the complete command identity. Handle disconnect, timeout, rejection, late acknowledgement and page refresh. Include the isolated website-only write test. Keep the current-monitoring page and registry intact. Demonstrate an ON/OFF pair in TEST mode before commissioning LIVE.

## 7. Open it on a phone from any location

Use a dedicated Firebase Hosting site if you already have a published dashboard. In Firebase Console open **Build → Hosting** and add a **new site** in the same project. Choose an available site ID and record it. If your organization already has HTTPS hosting, uploading only the contents of `Website/public` to a new path works too.

Install Node.js 22 LTS and Firebase CLI on the Windows laptop (`npm install -g firebase-tools`). Open Command Prompt inside the extracted `Website` folder. Substitute the actual existing project ID and newly created site ID for the two capitalized values. The alias `relaystage1` matches the included Hosting file.

```text
firebase login
firebase target:apply hosting relaystage1 NEW_SITE_ID --project YOUR_PROJECT_ID
firebase deploy --only hosting:relaystage1 --project YOUR_PROJECT_ID
```

Verify the site ID printed by the CLI before deployment. Open the printed HTTPS Hosting address on your phone using mobile data. If Auth reports an unauthorized domain, add your exact host at **Authentication → Settings → Authorized domains**. Your phone and gateway can use different networks. Once hosted, closing the laptop has no effect on the website. The gateway must still have an approved independent power supply and cellular service.

**References.** [Firebase web setup](https://firebase.google.com/docs/web/alt-setup) · [Browser connection and server clock](https://firebase.google.com/docs/database/web/offline-capabilities) · [RTDB access rules](https://firebase.google.com/docs/database/security/core-syntax) · [Hosting targets](https://firebase.google.com/docs/hosting/multisites).
