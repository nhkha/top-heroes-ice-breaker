# Bí Cảnh Mùa Đông (Winter Maze)

A simulation companion for the winter ice-slide event — track your board state, sync teleports with the real game, and get optimal move hints.

**Live App:** [Bí Cảnh Mùa Đông](https://nhkha.github.io/top-heroes-ice-breaker/)

## Features
- **Flat-Top Hexagonal Board:** Straight-line sliding across Snow/Ice, Rock obstacles, and random-snow Teleports.
- **Optimal Move Hints:** Highlights the recommended next move in green using Beam Search + Lookahead (deterministic, so hints stay stable while the layout is unchanged).
- **Manual Teleport Sync:** When you hit a teleport, click the exact Snow hex where you landed in the real game.
- **Live Board Editing:** Align the simulator with your actual game state — mark hexes as Ice (played) or Snow (not yet played), and reposition the player.
- **Bilingual UI:** Switch between English (`EN`) and Vietnamese (`VI`) anytime.
- **Level Templates:** Built-in levels are loaded automatically from `templates/level_2.json` and `templates/level_6.json`.

## Controls
- **Click to Slide:** Click any highlighted hex on the board.
- **Show All Moves:** Toggle yellow available-move outlines on or off (off by default).
- **Help:** Click the **Help / Hướng Dẫn** button for in-app instructions.

## Repository Structure
- `index.html` — Self-contained web application
- `templates/level_2.json`, `templates/level_6.json` — Built-in level templates loaded automatically on startup
- `.nojekyll` — Disables Jekyll processing on GitHub Pages
- `LICENSE` — MIT License

## Local Development
Because the app fetches level JSON files, serve it over HTTP (not `file://`):

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Admin Mode (Map Authoring)
Admin tools are only visible when the app is opened with `?admin=1` in the URL (e.g. `https://<username>.github.io/top-heroes-ice-breaker/?admin=1`). They include:
- **Draw Map:** Create custom arbitrary-shape hex layouts and set starting points.
- **Export / Import JSON:** Export updated templates to replace the built-in level files.
- **Publish to Repo:** Opens a pre-filled GitHub issue with your templates JSON. Add the `update-templates` label and the [Update Level Templates](.github/workflows/update-templates.yml) workflow will commit the new files into `templates/` automatically — no local commits needed.

**Edit Live Board** is available to all users and allows aligning the board with your real game state mid-run.

## License
Released under the MIT License — see [LICENSE](LICENSE).

---

Made with ❄ by **Krios**
