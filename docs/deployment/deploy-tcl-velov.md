# Running Transit Tracker Lyon (TCL + Vélo'v)

This guide sets up one Transit Tracker display (Adafruit Matrix Portal S3 with two 64x32 LED panels) that shows **both** Lyon's TCL departures and Vélo'v bike stations. Everything runs in Docker on your own computer.

You choose what each row shows:

```
C3  Gare St-Paul        ((•)) 4min    ← a TCL line at a stop: next departure
C3  Gare St-Paul             14min    ← the same line again: the departure after
[V] Bancel  [P] 5  [bike] 0  [⚡bike] 11    ← a Vélo'v station: free docks, bikes, e-bikes
```

The display has room for 3 rows, or 2 if you add header text. With **time slots** you can show other rows at other times of the day, e.g. your tram in the morning and your Vélo'v station in the evening.

```mermaid
graph LR
    GTFS[(TCL timetables<br/>GTFS ZIP)] --> API(Transit Tracker API<br/>port 3001)
    SIRI[(TCL real-time<br/>SIRI-Lite)] --> RT(gtfsrt-tcl) -->|GTFS-RT| API
    GBFS[(Vélo'v open data<br/>GBFS)] --> API
    API --> PG[(PostgreSQL)]
    API --> REDIS[(Redis)]
    API -->|Wi-Fi, one WebSocket| ESP(Display)
    CONF(Configurator<br/>localhost:8080) -->|USB or Wi-Fi| ESP
    CONF --> API
```

The project is made of four repositories:

| Repository | What it is |
| --- | --- |
| [transit-tracker-lyon-api](https://github.com/tiralmos/transit-tracker-lyon-api) | The API (this repository). Docker files in [`deploy/tcl-velov/`](../../deploy/tcl-velov/). |
| [transit-tracker-lyon-configurator](https://github.com/tiralmos/transit-tracker-lyon-configurator) | The web page that flashes the display, sets its Wi-Fi and chooses its rows. |
| [transit-tracker-lyon-firmware](https://github.com/tiralmos/transit-tracker-lyon-firmware) | The display's firmware, published as GitHub releases. |
| [esphome-transit-tracker-lyon](https://github.com/tiralmos/esphome-transit-tracker-lyon) | The display code the firmware is built from. |

You also need [gtfsrt-tcl](https://github.com/kevinbioj/gtfsrt-tcl), which turns TCL's real-time data into a format the API reads.

> [!NOTE]
> Commands are written for a macOS/Linux terminal. On Windows, use **PowerShell**; where a command differs, the PowerShell version is given right after it.

## 1. Prerequisites

- **Docker** with Compose v2 (`docker compose`). On Windows or macOS, [Docker Desktop](https://www.docker.com/products/docker-desktop/), started.
- **Git**.
- About **5 GB** of free disk space.
- **Google Chrome** or **Microsoft Edge** (the configurator uses Web Serial for USB).
- A free **[data.grandlyon.com](https://data.grandlyon.com)** account (for TCL; Vélo'v needs none). If you followed the TCL guide ([deploy-lyon.md](deploy-lyon.md)), you already have it.
- The computer stays on, on the **same network** as the display (2.4 GHz Wi-Fi).
- A **firmware release** in [transit-tracker-lyon-firmware](https://github.com/tiralmos/transit-tracker-lyon-firmware/releases). See [Publishing the firmware](#publishing-the-firmware).

## 2. Download the repositories

Put the three folders **side by side**:

```shell
mkdir transit-tracker
cd transit-tracker
git clone https://github.com/tiralmos/transit-tracker-lyon-api.git
git clone https://github.com/tiralmos/transit-tracker-lyon-configurator.git
git clone https://github.com/kevinbioj/gtfsrt-tcl.git
```

```
transit-tracker/
├── transit-tracker-lyon-api/
├── transit-tracker-lyon-configurator/
└── gtfsrt-tcl/
```

> [!TIP]
> **Already running the TCL or Vélo'v setup?** Keep your existing folders. In your API folder, point it at the new name and update it:
>
> ```shell
> git remote set-url origin https://github.com/tiralmos/transit-tracker-lyon-api.git
> git pull
> ```
>
> Clone `transit-tracker-lyon-configurator` next to it (or, if your configurator clone is somewhere else, set `CONFIGURATOR_DIR` in step 4). Then **stop the old stacks** so they free ports 3001 and 8080:
>
> ```shell
> cd deploy/lyon  && docker compose down && cd ../..
> cd deploy/velov && docker compose down && cd ../..
> ```
>
> `down` keeps the TCL timetable database: the new stack reuses it, so there's no long re-import. If your Vélo'v stack runs from a separate `bike-tracker-api` clone, run the second `down` there instead.

## 3. Find your computer's address

The display connects to the API at your computer's local IP address, something like `192.168.1.10`:

- Windows (PowerShell): `ipconfig` → **IPv4 Address** of your Wi-Fi or Ethernet adapter (not the `vEthernet (WSL)` one).
- macOS: `ipconfig getifaddr en0`.
- Linux: `hostname -I` (first address).

Reserve it in your router ("DHCP reservation") so it doesn't change.

## 4. Fill in the settings

```shell
cd transit-tracker-lyon-api/deploy/tcl-velov
cp .env.example .env
```

PowerShell:

```powershell
cd transit-tracker-lyon-api\deploy\tcl-velov
Copy-Item .env.example .env
```

Open `.env` in a text editor:

- `GRANDLYON_CREDENTIALS` and `GRANDLYON_BASIC_AUTH`: your data.grandlyon.com login, plain and base64-encoded. **Copy both lines from `deploy/lyon/.env`** if you have it. Otherwise, see step 4 of [deploy-lyon.md](deploy-lyon.md#4-enter-your-credentials) for how to make the base64 value.
- `HOST_IP`: the address from step 3.
- `API_PORT`: `3001` (change it only if another program uses that port).
- `API_PUBLIC_URL` (optional): if you reach the API through a tunnel, e.g. `https://transit-tracker.tiralmos.com`, set it here and the configurator suggests it. Your Cloudflare Tunnel keeps pointing at `http://127.0.0.1:3001`; nothing changes there.

## 5. Start everything

From `deploy/tcl-velov`, build the images (a few minutes the first time):

```shell
docker compose build
```

**Only on a fresh install** (skip this if you stopped the old TCL stack in step 2: its database is reused), create the database and import the TCL timetables. This takes several minutes:

```shell
docker compose run --rm api "pnpm gtfs:db:migrate && node ./dist/cli sync"
```

It worked if the output ends with `Import done` and `Sync of all feeds completed`, with no `Sync of feed "tcl" failed` line (a `401`/`403` there means the `GRANDLYON_BASIC_AUTH` value is wrong). After that, the timetables re-import by themselves every night at 04:00.

Then start everything:

```shell
docker compose up -d
```

Check, in a browser:

1. <http://localhost:3001/feeds> lists both **TCL** and **Vélo'v**.
2. <http://localhost:3001/stations/velov:1024> shows live numbers for a Vélo'v station.
3. `http://<your address>:3001/feeds` works too (from your phone on the same Wi-Fi, ideally). If only step 1 works, allow port 3001 through your computer's firewall.
4. If you use the tunnel: `https://transit-tracker.tiralmos.com/feeds`.

Everything restarts by itself when the computer restarts (as long as Docker Desktop starts with it).

## 6. Put the new firmware on the display

The configurator is at **<http://localhost:8080>** (use `localhost`, not the IP: the browser only allows USB from `localhost`).

**A display that runs the official Transit Tracker firmware** (or a brand new one) needs flashing once over USB:

1. Plug the Matrix Portal into the computer with a USB-C cable.
2. In the configurator, click **Initial setup**.
3. Hold **Boot**, press **Reset**, release both. The panels go dark.
4. Click **Flash firmware**, pick **USB JTAG/serial debug unit**.
5. Then **Continue to Wi-Fi setup** and enter your Wi-Fi.

**A display that runs the earlier Bike Tracker firmware** updates itself to the new release if its **Auto-Update** switch is on (default). It keeps showing its Vélo'v stations until you save rows. To update it right away instead, use **Update firmware** in the configurator.

> [!NOTE]
> The display's network name changes from `bike-tracker-xxxxxx` to `transit-tracker-xxxxxx`. If you added it to Home Assistant, you may need to add it again.

## 7. Choose the rows

1. In the configurator, click **Configure**.
2. **Advanced** tab: check the API server. Use `http://<your address>:3001` on your home network, or your tunnel address (e.g. `https://transit-tracker.tiralmos.com`) if you prefer. Not `localhost`: the display can't reach that.
3. **Rows** tab:
   - **Add a transit line**: pick a line in the list (grouped like on TCL's maps: Metro, Funicular, Tram, TramBus, Trolleybus, Chrono, Bus, Pleine Lune...; or type its number in the search box). It's drawn on the map with all its stops, and its **line diagram** opens: choose the direction, then click **Add** next to your stop. You can also search an address or zoom in on the map and click any stop. You can set a **travel time** for the stop (e.g. 5 minutes of walking), which is taken off the countdown. Click **Save**.
   - On the map, each direction of a line is drawn on its own right-hand side, with small arrows. A **white dot** is a stop served both ways, a **solid dot** a stop served in one direction only (one-way streets), and a **dashed line** a route that only some trips take (short runs, branches). Several lines at once: their shared stops get a black ring.
   - **Add a Vélo'v station**: search a station by name or click it on the map. Click **Save**.
   - Back in the Rows tab, use the arrows to **order** the rows; only the first 3 are shown (greyed rows are not). Type a short **name on the display** if the destination or station name is too long, e.g. "Home" or "Bellecour".
   - The **⧉** button next to a transit row adds the same line again below it; that second row shows the **following** departure.
   - The **Preview** shows what the display will look like, with live data.
   - **Time slots** (top of the tab): the rows you add first are the **Default rows**. Click **Add a time slot**, set **From** and **To** (e.g. 07:00 to 09:00; a slot can cross midnight, like 22:00 to 06:00), then add that slot's rows the same way. The display shows a slot's rows during its times and the default rows the rest of the day. With no default rows, it stays dark outside the slots. Slots can't overlap: a clashing slot turns red and the configuration won't save until you fix it. The slot active right now is marked "now".
   - A row's **name on the display** applies to that line at that stop (or that station) in every slot.
4. **Customize** tab (optional): header text, abbreviations (e.g. "Gare Part-Dieu" → "Part-Dieu"), line colors, and **Brightness**: tick **Set the brightness** and pick a level. The display starts at it after every restart; the buttons on its back still change it until the next restart. Under **Extras**, tick what you want (all off by default):
   - **Disruption alerts**: TCL traffic alerts for your lines (see below).
   - **Vélo'v logo colored by temperature**.
   - **Weather**: icon and temperature on the first Vélo'v row, for the place of that row's station (Lyon center if you have no Vélo'v row).

   The Preview on the Rows tab shows them with live data.
5. Click **Save configuration to device**. Over USB, or over Wi-Fi (see below).

### Editing a display over Wi-Fi

No cable needed once the display runs firmware from December 2026 or later:

1. In **Configure**, click **Change** at the top right, then **Connect via Network**.
2. Click **Find displays on my network** and pick your display (or type its IP address). Keep **Load the display's current settings into the editor** ticked, and click **Connect over Wi-Fi**.
3. The editor now shows what the display has: its rows and time slots, names, Customize options and API address. Change what you want, then **Save configuration to device**.

**Load its settings** (top right, next to the display's address) reloads them at any time; it replaces what is in the editor. The display's orientation isn't stored on it, so the editor keeps its own.

The display shows "Loading..." for a few seconds, then your rows. Departures update in real time; bike numbers about every 30 seconds.

## Managing the displays from the configurator

On the configurator's home page, **Displays** lists the Transit Trackers on your Wi-Fi. Open the configurator on the server itself (<http://localhost:8080>); it doesn't work through a Cloudflare Tunnel, so nobody on the internet can restart or update your displays.

- **Finding them**: the first time, the page scans your network (the one of `HOST_IP` in `.env`, addresses .1 to .254, about 20 seconds) and remembers what it finds. **Scan** looks again. If a display isn't found, type its IP address under **Or add a display by its IP address** (press both buttons on the back of the display to see it on its screen). To have it listed every time, put it in `.env` as `DISPLAY_IPS=192.168.1.20` (several: separated by commas), then `docker compose up -d configurator`.
- **What it shows**: each display gets a live copy of its screen (the same rows, departures, alerts and weather, or its message such as "Loading..."), refreshed every 3 seconds. **Settings on the display** lists its rows for each time slot (the slot showing now is marked), the names you gave them, its options and the API address it uses.
- **Updating the firmware**: the page says whether a newer firmware release exists. **Update firmware** makes the display download it from GitHub and install it right away (even with Auto-Update off); the display shows the progress, restarts, and the page shows the new version. **Check for an update now** does the same when the page thinks it's up to date (for a release published in the last few minutes). **Restart** restarts it.

A display with firmware older than this page can't show its screen or settings yet. **Update firmware** still works on it when it already knows of the new release; otherwise the page restarts it, and it installs the release when it starts (if its Auto-Update switch is on).

## What the display shows

- **Transit row:** line badge in the line's color, destination (or your name), time to departure. The small animated icon and the green time mean real-time data; a grey time is the timetable. "No departures" with `--` means nothing is scheduled soon for that line at that stop.
- **Bike row:** the red Vélo'v logo on the left, then blue **P** = free docks, red bike = mechanical bikes, green bike with a yellow bolt = e-bikes. A count is grey at 0; the whole row is grey when the station is closed. Each number column is only as wide as the biggest number on screen, which leaves more room for the station name.
- **Alerts** (if on): a line with an active TCL alert gets a **!** after its name. Its color tells how bad it is: **red** = the line (or part of it) doesn't run, **yellow** = it runs but is disrupted (detour, delays, stop not served), **light blue** = information (planned works...). About every 45 seconds the alert replaces the destination, in the same color, scrolls once, then the destination comes back. The line name and the minutes stay on screen. TCL's feed has no official category, so the color is picked from the alert's words ("interruption", "ne circule pas", "déviation", "retard"...). TCL often announces a disruption a day or more before it starts: until it starts, the **!** is **green** and the alert scrolls in green, whatever its kind. Once it starts, it takes its usual color. A line with an alert in effect and one coming up shows the color of the one in effect. In the configurator, such alerts are listed as **Upcoming** with their start time, and the map's warning signs only show disruptions in effect.
- **Weather** (if on): on the first Vélo'v row, between the name and the numbers: an icon (sun, moon at night, partly cloudy, clouds, rain, snow, storm, fog) and the temperature. It comes from [Open-Meteo](https://open-meteo.com/) (free, no account) through the API, updated every 10 minutes.
- **Logo by temperature** (if on): the Vélo'v logo and the weather temperature are **icy blue** below 0 °C, **blue** from 0 to 9 °C, **green** from 10 to 19 °C, **orange** from 20 to 27 °C and **red** from 28 °C.

## Updating

```shell
cd transit-tracker-lyon-api && git pull
cd ../transit-tracker-lyon-configurator && git pull
cd ../gtfsrt-tcl && git pull
cd ../transit-tracker-lyon-api/deploy/tcl-velov
docker compose build
docker compose up -d
```

The configurator downloads the newest firmware release each time it starts (`docker compose restart configurator`), and displays with Auto-Update on install new releases themselves.

### Update for editing displays over Wi-Fi (December 2026)

1. On GitHub, merge the pull requests "edit settings over Wi-Fi": **esphome-transit-tracker-lyon** first, then **transit-tracker-lyon-firmware**, **transit-tracker-lyon-configurator** and this guide's (transit-tracker-lyon-api).
2. On the server, run the commands of [Updating](#updating) above.
3. Publish a new firmware release (see [Publishing the firmware](#publishing-the-firmware)), wait for its build, then `docker compose restart configurator`.
4. Configurator → **Displays** → **Update firmware**.
5. Then **Configure** → **Change** → **Connect via Network**, as in [Editing a display over Wi-Fi](#editing-a-display-over-wi-fi).

### Update for the Displays page (December 2026)

1. On GitHub, merge the three pull requests "Displays page" in this order: **esphome-transit-tracker-lyon** first (the firmware is built from its `main` branch), then **transit-tracker-lyon-firmware**, then **transit-tracker-lyon-configurator**. Merge the fourth one (this guide and the compose file, in transit-tracker-lyon-api) too.
2. In `deploy/tcl-velov/.env`, check that `HOST_IP` is your computer's address, and add your display: `DISPLAY_IPS=192.168.1.20` (its real address).
3. On the server, run the commands of [Updating](#updating) above (the `docker compose build` rebuilds the configurator).
4. Publish a new firmware release (the next version after your last one, see [Publishing the firmware](#publishing-the-firmware)) and wait for its build (about 10 minutes), then `docker compose restart configurator`.
5. Open <http://localhost:8080>, then **Displays**. Your display is listed. Click **Update firmware**: this one time, the display may restart instead and update itself as it starts (its current firmware has no update button yet). Give it two minutes.
6. Once it runs the new release, the page shows its screen and its settings. From then on, to update after a new release: **Displays** → **Update firmware**.

### Update for alerts, weather and the logo color (November 2026)

1. On GitHub, merge the four pull requests "alerts, weather and Vélo'v logo color" (API, esphome component, firmware, configurator).
2. On the server, run the commands of [Updating](#updating) above. The `git pull` in `gtfsrt-tcl` matters: it publishes the TCL alerts at `/service-alerts`, which the API now reads.
3. Check, in a browser:
   - <http://localhost:3001/alerts/tcl:C3> (put one of your lines) answers `{"alerts":[...]}`; often an empty list, when nothing is going on.
   - <http://localhost:3001/weather?lat=45.7578&lon=4.832> shows the temperature in Lyon.
4. Publish firmware release **`v2.1.0`** (see [Publishing the firmware](#publishing-the-firmware)) and wait for its build (about 10 minutes).
5. `docker compose restart configurator`, then update the display: it does it by itself within a few hours if **Auto-Update** is on, or right away with **Update firmware** in the configurator.
6. In the configurator, **Customize** → **Extras**: tick what you want, then **Save configuration to device**.

### Update for upcoming alerts (December 2026)

Alerts announced ahead of time now wait for their start date: until then they get a green **!**. The dates come from `gtfsrt-tcl` (its "impact period", which it reads from TCL's alert text), so it needs a `gtfsrt-tcl` from November 8, 2026 or later.

1. On GitHub, merge the three pull requests "upcoming alerts" (API, esphome component, configurator).
2. On the server, run the commands of [Updating](#updating) above.
3. Check <http://localhost:3001/alerts>: each alert now has `"upcoming"` (`true` when it hasn't started) and `"startsAt"`.
4. Publish a new firmware release (the next version after your last one, see [Publishing the firmware](#publishing-the-firmware)), then `docker compose restart configurator` and update the display. Until the display is updated it shows every alert as before, upcoming ones in their usual color.

### Update for the line map in the configurator (November 2026)

The configurator now draws the whole TCL network on its map, with TCL's line logos and colors, and each line follows its real path in the streets. For that, the API imports each line's type (metro, tram, bus...) and the routes its trips take, and downloads the paths of the lines from Grand Lyon's open data (TCL's timetables don't have them). That needs a database change and a new import of the TCL timetables.

1. On GitHub, merge the two pull requests "line map" (API and configurator).
2. On the server, run the commands of [Updating](#updating) above, then, still in `deploy/tcl-velov`:

   ```shell
   docker compose run --rm api "pnpm gtfs:db:migrate && node ./dist/cli sync --force"
   docker compose restart redis api
   ```

   The import takes a few minutes, like the first time, and ends with the line paths (`Line traces updated` in the output). Restarting `redis` clears the API's cache, so nothing from before the import is served.
3. Check, in a browser:
   - <http://localhost:3001/routes> lists the lines with a `"type"` (1 for metro, 0 for tram, 3 for bus, 7 for funicular).
   - <http://localhost:3001/routes/network> answers with every line; most of them have `"fitted":true` (they follow the streets).
   - <http://localhost:3001/routes/tcl:C3/vehicles> (put one of your lines) lists where its vehicles are now, from gtfsrt-tcl's `/vehicle-positions`. The list is empty at night.
   - <http://localhost:3001/alerts> lists every current TCL disruption (often an empty list).
4. Open the configurator, add a transit row: the map shows the network, with a warning sign along disrupted lines and the Vélo'v stations when you zoom in. Click a line to see its stops and its vehicles live, or a station to pick its lines. **Lines near me** lists the stations around you; your browser only shares your location with pages opened on `https://` or `http://localhost`, so on another computer use **Around the map's centre** instead.

If you skip step 2's import, the nightly import does it (the database change makes it import even an unchanged file). Until then the map takes a few more seconds to appear the first time and lines are drawn straight from stop to stop. The line paths are refreshed every week with the nightly import; if Grand Lyon can't be reached, the API keeps the paths it has.

## Troubleshooting

- **"Waiting for time sync"**: the display gets the time from `pool.ntp.org`. Only shown when you have transit rows. Check that your router doesn't block NTP.
- **"Error loading data"** or **"No base URL set"**: the display can't reach the API. Check the address in the Advanced tab and step 5's checks from your phone.
- **"Loading..." forever with transit rows**: the timetables may not be imported. Run the import command from step 5.
- **"No rows configured"**: save rows from the configurator.
- **"Station not found"**: the Vélo'v station no longer exists in the feed; pick it again.
- **"Too many rows to save"**: the display stores about 40 rows in total (all time slots together), and at most 10 per slot. Remove some of the hidden ones.
- **The display stays dark**: no time slot is active and there are no default rows. Add default rows, or check the slot times.
- **Rows from every slot show at once**: the display runs an older firmware. Update it (step 6).
- **No stops on the transit map**: zoom in further (stops appear from street level), or check that the timetable import finished.
- **No alerts ever show**: open `http://localhost:50008/service-alerts.json` on the server. If it is empty, TCL has no alert right now (or your `gtfsrt-tcl` is older than its alerts support: `git pull` it and rebuild). If `/alerts/...` fails, check that `rtServiceAlerts` is in `deploy/tcl-velov/compose.yaml`.
- **No weather**: the API needs internet access to `api.open-meteo.com`. Check `/weather?lat=45.7578&lon=4.832` and `docker compose logs api`.
- **Displays page finds nothing**: check `HOST_IP` in `.env` (the scan uses its network), or add the display by its IP address. Docker Desktop on Windows can reach the display, but your firewall or a guest Wi-Fi that isolates devices can block it. Open `http://<display address>/` in a browser: the display's own page should load.
- **Displays page says the proxy refuses**: you opened the configurator through the tunnel; use <http://localhost:8080> on the server instead.
- **Logs**: `docker compose logs -f api` (or `gtfsrt-tcl`, `configurator`).

## Publishing the firmware

Needed once, and whenever the display code changes. In [transit-tracker-lyon-firmware](https://github.com/tiralmos/transit-tracker-lyon-firmware):

1. **Actions** tab: enable workflows if GitHub asks.
2. **Releases** → **Draft a new release**, create a tag **higher than the last one** (the last one is `v2.0.1`, so `v2.1.0` for alerts and weather), and **Publish release**.
3. The "Release Stock Firmware" workflow builds it in about 10 minutes and attaches `firmware.factory.bin`, `firmware.ota.bin` and `manifest.json`.
4. Restart the configurator so it serves the new release: `docker compose restart configurator`.
5. Install it: configurator → **Displays** → **Update firmware** (or wait: with Auto-Update on, displays install it themselves within a few hours).

The firmware is built from the `main` branch of [esphome-transit-tracker-lyon](https://github.com/tiralmos/esphome-transit-tracker-lyon).
