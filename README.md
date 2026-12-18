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
