# Traffic Flow Dashboard

Dashboard for the daily traffic flow reports: views by destination, customer and vendor,
an Analytics tab that compares days and flags changes, and 7-day charts.

**This repository holds code only. Traffic data is never stored here** — it stays on each
user's Mac, read from the local reports folder.

## How updates reach the Mac app

The app checks `ui/version.json` in this repository when it starts (and when you press
*Check for updates* in **Data & updates**).

| File | What it is |
|---|---|
| `ui/index.html` | The dashboard page. When `ui` in `version.json` goes up, every app downloads it automatically. |
| `ui/version.json` | `ui` = page version, `shell` = latest app version, `minShell` = oldest app the page works with, `notes` = what changed. |
| `app/` | Source of the Mac app itself (folder watching, data store, updates). A change here means a new app download, published under *Releases*. |

## Setting up the app

1. Download the latest app from *Releases*, unzip, drag it to **Applications**.
2. First launch: **System Settings → Privacy & Security → Open Anyway** (the app is not signed by an Apple developer account).
3. Put the daily `.xlsx` reports in **Documents → Traffic Reports**.
4. In **Data & updates**, enter `AlexCraciun-maker/traffic-flow-dashboard` as the repository.
