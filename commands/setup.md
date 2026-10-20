---
description: Install the Slime statusline HUD — combine it with your own statusline, replace it, skip, or restore
allowed-tools: Bash
---

Help the user enable the Slime HUD. Claude Code only. Never edit `settings.json` by hand — the script below does it safely (stable path, original saved, Windows-safe quoting).

1. Show the current state (verbatim, it is already in the user's language):

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/setup-statusline.js"
   ```

2. Decide with the user:
   - **No statusline yet** → run `replace` (nothing to lose).
   - **They already have their own statusline** → recommend **`combine`**: their line stays exactly as it is (same command, same colours) and the Slime HUD is added as a row below it. Alternatives: `replace` (Slime only; theirs is saved), `skip` (leave everything, stop the reminder).
   - **Slime is already installed** → nothing to do; offer `restore` if they want their original statusline back.

3. Apply the choice and show the output:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/setup-statusline.js" <combine|replace|skip|restore>
   ```

4. The statusline refreshes by itself within a few seconds (Claude Code re-runs a changed statusLine command immediately); if it does not, restart Claude Code. Avoid suggesting `/statusline` — it regenerates the statusLine config and would overwrite Slime's.

Notes:
- `settings.json` points at `~/.claude/slime/bin/statusline.js`, a tiny shim that finds the current Slime version on every run — plugin updates can no longer leave a blank or broken statusline, and if Slime is uninstalled or disabled the shim shows the user's original statusline.
- The user's original statusLine is saved in `~/.claude/slime/config.json` → `statusline.original`; `restore` puts it back.
- The session-start hook auto-installs the HUD only when no statusline exists (opt out: `"autoHud": false` in `~/.claude/slime/config.json`).
