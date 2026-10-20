---
description: Render this session as a 9:16 highlight video (30–45 s MP4 + cover PNG) for Douyin / shorts
argument-hint: "[session-id] [--no-cost] [--private] [--no-music] [--lang zh|en]"
allowed-tools: Bash
---

Run this command (append any arguments the user gave: $ARGUMENTS) and show its output to the user:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/replay.js" --out slime-replay.mp4
```

Then tell the user, in their language: where the MP4 and cover PNG were written; `--private` hides the boss name (it is derived from the project folder) and the cost, `--no-cost` hides only the cost; it needs Chrome and ffmpeg installed and uploads nothing.
