# Spotbook

Private, mobile-first PWA for keeping track of spots on a map.

- Leaflet map (Dark / Street / Satellite tiles, no API keys), default center Tel Aviv
- Pins color-coded by risk; long-press the map or tap **+ Add Spot** to drop a draggable pin
- Photos compressed in the browser (1920px + 480px thumbnail) and stored on disk
- Filters by risk, type and text; Map / List toggle; bottom-sheet details; fullscreen photo viewer
- SQLite (better-sqlite3) + file storage under `DATA_DIR` (default `./data`)

```bash
npm install
npm start            # http://localhost:3000  (PORT, DATA_DIR env vars)
```

No login is built in: put it behind your hosting platform's private sign-in.

## Deploy on a DigitalOcean Droplet (Ubuntu)

In the Droplet's web console (or over SSH):

```bash
sudo git clone https://github.com/PizzaGod67/Graffiti-.git /opt/spotbook
sudo bash /opt/spotbook/deploy/setup.sh            # or: ... setup.sh your.domain.com
```

It installs Node.js and Caddy, runs Spotbook as a systemd service on 127.0.0.1:3000,
and serves it over HTTPS (needed for GPS) at `https://<droplet-ip>.sslip.io` or your
domain, behind a username/password it prints at the end (`sudo cat /var/lib/spotbook/login.txt`).
Data lives in `/var/lib/spotbook/data`.

To update later: `cd /opt/spotbook && sudo git pull && sudo bash deploy/setup.sh`
