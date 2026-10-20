---
description: Stream mode — big-type live layout for Douyin / OBS, readable on a phone
allowed-tools: Bash
---

Start the viewer server in the background if not already running (same launcher as `/slime:arena`), then show the stream URLs.

Use `${CLAUDE_PLUGIN_ROOT}` to resolve the Slime plugin root. Pick the launcher for the user's OS — the macOS/Linux line uses `lsof`/`nohup` (POSIX-only); the Windows line is native PowerShell.

**macOS / Linux**
```
(lsof -ti :4117 >/dev/null 2>&1 || nohup node "${CLAUDE_PLUGIN_ROOT}/scripts/serve.js" >/dev/null 2>&1 &) ; echo "Arena live at http://127.0.0.1:4117"
```

**Windows (PowerShell)**
```powershell
if (-not (Get-NetTCPConnection -LocalPort 4117 -State Listen -ErrorAction SilentlyContinue)) { Start-Process node -ArgumentList "$env:CLAUDE_PLUGIN_ROOT\scripts\serve.js" -WindowStyle Hidden }; 'Arena live at http://127.0.0.1:4117'
```

Then show the user (in Chinese when their language is zh — stream mode itself defaults to Chinese):

📺 Stream mode ready — privacy mode is ON by default (paths, file names, task text and cost are hidden; boss names become generic species names).
- Landscape 1920×1080, for window capture: http://127.0.0.1:4117/?stream=1
- Portrait 1080×1920, for phone-first streams: http://127.0.0.1:4117/?stream=1&layout=portrait
- Transparent overlay over your code editor (OBS browser source, 1920×1080): http://127.0.0.1:4117/?stream=1&overlay=1
- Options: `&privacy=0` show real names · `&lang=en` English · `&legend=0` no legend (or `&legend=90` = every 90 s) · `&calm=1` flash-free

Window-capture tip: open it as a chromeless app window, press F11 for fullscreen, then capture that window.
- Windows: `start chrome --app="http://127.0.0.1:4117/?stream=1"`
- macOS: `open -na "Google Chrome" --args --app="http://127.0.0.1:4117/?stream=1"`

Rehearse without a real session: in the page's DevTools console, `SlimeStream.inject({kind:'boss_down', xp:380})` plays a boss-down banner.
