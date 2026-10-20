---
description: Open the Pixel Arena — live battle viewer in your browser
allowed-tools: Bash
---

Start the viewer server in the background if not already running (it also opens the browser), then relay the line it prints.

Run exactly this one line — it is the same on macOS, Linux and Windows (Git Bash, PowerShell or cmd); no `lsof`/`nohup`/`Get-NetTCPConnection` needed:
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/arena-open.js"
```
(`--no-open` = don't open a browser; `--calm` = open the flash-free view.) It prints the live URL, or a clear failure if the server could not start — never claim the arena is live unless it printed the URL.

Show the user the printed line (e.g. "⚔️ Arena live — open http://127.0.0.1:4117").
- Stop it later — macOS/Linux: `kill $(lsof -ti :4117)` · Windows: `Stop-Process -Id (Get-NetTCPConnection -LocalPort 4117 -State Listen).OwningProcess`

Flash-sensitive? Open `http://127.0.0.1:4117/?calm=1` — flashes become fades, shake turns off.
