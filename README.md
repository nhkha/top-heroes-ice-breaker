# Hex Ice-Slide Simulator

An interactive hexagonal ice-sliding puzzle companion and move-minimizing optimizer.

**Live App:** `https://<your-username>.github.io/hex-ice-helper/`

## Features
- **Flat-Top Hexagonal Board:** Matches straight-line sliding across Snow/Ice, Rock obstacles, and random-snow Teleports.
- **Live Optimal Move Hints:** Highlights the recommended next direction in green using Beam Search + Lookahead.
- **Manual Teleport Sync:** Enabled by default so you can click the exact Snow hex where you landed in the actual game.
- **Bilingual UI:** Switch between English (`EN`) and Vietnamese (`VI`) anytime.
- **Level Templates:** Pre-loaded levels stored in `templates/levels.json`.

## Controls
- **Click to Slide:** Click any reachable hex path or use the 6-direction pad.
- **Keyboard Shortcuts:** `Q` (NW), `W` (N), `E` (NE), `A` (SW), `S` (S), `D` (SE).
- **Show All Moves:** Toggle yellow available-move outlines on or off to keep only the green hint visible.

## Repository Structure
- `index.html` — Self-contained web application
- `templates/levels.json` — Saved level templates loaded automatically on startup
- `.nojekyll` — Disables Jekyll processing on GitHub Pages

## Admin Mode (Map Authoring)
Append `?admin=1` to the live URL to unlock:
- **Draw Map:** Create custom arbitrary-shape hex layouts and set starting points.
- **Edit Live Board:** Adjust Snow, Ice, Rock, Teleport, or Player position mid-game.
- **Export / Import JSON:** Export updated templates to replace `templates/levels.json`.
