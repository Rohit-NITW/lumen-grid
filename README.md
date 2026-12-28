# Candela Technologies

Start the December 2026 local review with the [operator and project reading guide](docs/PLATFORM_FIELD_GUIDE.md), [illustrated operator manual](frontend/public/fleet-operator-manual.pdf), [installation and recovery instructions](docs/PLATFORM_FIELD_INSTALL.md), and [current test results](docs/PLATFORM_FIELD_TESTS.md).

For the multi-controller operator interface, start with the [fleet release guide](docs/FLEET_RELEASE.md), [illustrated operator manual](frontend/public/fleet-operator-manual.pdf), and [migration guide](docs/CONTROLLER_MIGRATION.md).

[Calibration workflow and verification](docs/CALIBRATION_WORKFLOW.md) covers choosing a controller and relay, checking affected lights, calibrating with A or mA, and retrieving a saved report.

Start with the [Stage 2 platform guide](PLATFORM_GUIDE.md) for the integrated Candela website, local simulation, commissioning and staging checklist. The [acceptance report](PLATFORM_VERIFICATION.md) records the scope of validation.

A lighting dashboard for a campus or facilities team. An approved admin monitors bulbs and consumption. A moderator reviews admin registrations, creates inventory, and edits the electricity unit cost.

Open [the complete website guide](COMPLETE_WEBSITE.md) for the native LG001 page, local simulated review, calibration, estimated energy and Stage 2 hosting instructions.

## Deploy the inventory portal to Render

1. In Google Cloud Console, select the Firebase project that owns your hardware database. Under **IAM & Admin → Service Accounts**, create a dedicated reader account and grant **Firebase Realtime Database Viewer** (`roles/firebasedatabase.viewer`). Under the account’s **Keys → Add key → Create new key**, download a JSON key. Keep it private. Existing hardware writers and Firebase rules can stay as configured. [Firebase IAM roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product) · [Authenticated database reads](https://firebase.google.com/docs/database/rest/auth)
2. Commit the project changes, including the new files and `render.yaml`, and push to a Git repository you control. Keep the JSON key outside the repository. The project ignores local environment files, database files, and dependencies.
3. In Render, choose **New → Blueprint**, connect the repository and select the deployment branch. The Blueprint defines one Docker web service and one PostgreSQL database in Singapore. The frontend and API share one HTTPS address. [Render Blueprints](https://render.com/docs/infrastructure-as-code)
4. Fill in the three prompted secrets below. Set a different password for each account (10–72 bytes). Render supplies the private database connection string and generates the session signing secret.

   | Render environment variable | Value |
   | --- | --- |
   | `FIREBASE_SERVICE_ACCOUNT_JSON` | Complete contents of the downloaded JSON file, including its braces. Paste the JSON as the value without additional surrounding quotes. |
   | `MODERATOR_PASSWORD` | Your chosen first moderator password |
   | `ADMIN_PASSWORD` | Your chosen first admin password |

5. Review the plans and select **Deploy Blueprint**. The included free plans suit a trial. Free web services sleep after 15 minutes without inbound traffic, which pauses polling. Free Render Postgres expires after 30 days. For ongoing monitoring, select an always-on web instance and a persistent paid database plan before the trial expires. [Render free services](https://render.com/docs/free)
6. Open the web service URL shown by Render. Visiting `/api/health` should show `status: ok` and `database: postgresql`. This checks the app’s database connection. Perform the bulb check below to verify Firebase access separately.

### First sign-ins

| Role | Path on your service URL | Initial email | Password |
| --- | --- | --- | --- |
| Moderator | `/moderator/login` | `moderator@candela.example` | `MODERATOR_PASSWORD` |
| Admin | `/login` | `admin@candela.example` | `ADMIN_PASSWORD` |

These addresses are application login IDs. You can replace them with addresses you control using `MODERATOR_EMAIL` and `ADMIN_EMAIL` before the first deployment. Startup applies schema migrations and creates the two approved accounts and the initial ₹8.00/kWh tariff. Redeploying preserves existing passwords. Further admins request access at `/register`. The moderator accepts or rejects them in **Admin requests**.

### Connect a bulb

1. Sign in as moderator and open **Manage inventory**.
2. Choose **Add location**, then **Add division** inside that location. For example, create the location **NITW** and the division **Administrative Block**.
3. Select **Add bulb**, select that location and division, then enter the bulb name, rated wattage and exact hardware ID. IDs such as `LG001` and `LG002` are unique across all locations. Add `LG001` to check the device in the supplied samples.
4. Under **Locations**, open the location, division and wattage. The bulb row shows the reported state, current in amps, and the hardware timestamp. Click the bulb ID to see reading history. The backend checks registered bulbs every 15 seconds after the preceding scan finishes. Visible dashboard pages refresh every 30 seconds.
5. Add a bulb such as `LG003` before its hardware is online. Its inventory remains visible with `-` for missing readings. Once the matching device writes a sample, the dashboard picks it up automatically.

The Blueprint already contains your existing Firebase database URL. The reader fetches only `devices/<exact bulb ID>/readings` and checks the case-sensitive `deviceId` inside each sample. A gateway registration alone supplies no readings. The inventory reader only reads this branch. The optional Stage 2 service also exchanges waveform receipts and TEST commands through its own Firebase branches. All accounts, approval history, inventory, tariffs and the local reporting history live in PostgreSQL.

Example hardware record at `devices/LG001/readings/-P7WAcAGxTCUJtqZ6anN`:

```json
{"current": 0.45, "deviceId": "LG001", "simulated": true, "status": "ON", "timestamp": 1795853026002}
```

This record displays **On**, **0.450 A** and **Simulated**, with the timestamp displayed in India Standard Time. Missing status, current, energy, cost and time each display a dash. Actual zero measurements display zero. For status-only bulbs, the app estimates kWh from rated watts and elapsed ON hours. For legacy periodic samples, the preceding status applies until the next timestamp. Silent OFF periods contribute zero. The 10-second ON gap limit applies to legacy samples. New s19c gateway events support longer runs. A consecutive ON and OFF from the same session and simulation mode must have known event times, an OFF reporting previousStatus ON, and elapsed event time agreeing with gateway uptime within two seconds. The closing OFF carries the estimated kWh. An unmatched ON remains pending. The importer rechecks each bulb’s Firebase history to recover late uploads. Totals can therefore be partial. Estimates include simulated reports, and daily totals split at IST midnight. Bulbs with metered energy history use their meter records throughout to avoid double counting. If future firmware supplies `interval_kwh` or `cumulative_kwh`, the dashboard calculates period consumption and cost at the configured rate. The first cumulative measurement sets a baseline. Historical charts use the selected dates, while reported status always uses the latest sample.

If a bulb stays blank, open its details. A Firebase access error is shown separately from a missing reading. Check the reader role, database URL, exact device path and embedded device ID. **Settings → Edit unit cost** changes the tariff.

## Local development

Use Node 22.13 or newer. Install packages with `npm ci`. For live mode, configure the root `.env` from `.env.example`, set `DEMO_MODE=false`, and supply the PostgreSQL connection, a random session secret, both bootstrap passwords, Firebase URL and reader JSON. Use a single-quoted, one-line JSON value in a local dotenv file to preserve the private key’s escaped newlines. Render accepts the original JSON directly. With a running PostgreSQL database:

```sh
npm run build
npm start
```

Open `http://localhost:4000`. For local hot reload, run `npm run dev`. The embedded PostgreSQL option uses a separate directory for live and demo data. On a local workstation you may configure Firebase after setting up inventory. Restart the backend after adding its credentials.

For an isolated sample workspace in a fresh checkout, `npm run setup:demo` creates a demo environment, then `npm run dev` starts PostgreSQL, Express and Vite. Open `http://localhost:5173`. The demo sign-in buttons populate sample credentials. Production always uses Firebase mode.

Install the Stage 2 test dependencies with `npm ci --prefix stage2/Backend`. Run `npm run build` followed by `npm test` for the migration and API tests. The test runner starts its own temporary PostgreSQL cluster. Docker Compose is also supported for local development with `docker compose up --build` and the variables in `.env.example`.
