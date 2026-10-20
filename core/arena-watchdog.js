'use strict';
// arena-watchdog — retire an arena server whose plugin install is gone.
//
// Claude Code installs every plugin version in its own cache dir
// (~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/). After an
// update the old dir is tagged `.orphaned_at` and later deleted — but a
// detached serve.js started from it keeps running. Its pid stays alive, so
// arena-status.readLive() keeps reporting it as THE arena and the new version
// never starts its own; once the dir is deleted it answers 404 on / and 500 on
// /state. (Field-tested on Windows 11: the old dir deletes fine while the
// server runs.) The watchdog notices either signal and shuts the server down
// cleanly (marker cleared), so the next SessionStart / statusline /
// `/slime:arena` spawns the current version.

const fs = require('node:fs');
const path = require('node:path');

/**
 * True when the install at `pluginRoot` was removed or tagged orphaned.
 * @param {string} pluginRoot @returns {boolean}
 */
function isOrphaned(pluginRoot) {
  try {
    if (!fs.existsSync(path.join(pluginRoot, 'public', 'index.html'))) return true;
    return fs.existsSync(path.join(pluginRoot, '.orphaned_at'));
  } catch { return false; }
}

/**
 * Poll `isOrphaned` and call `onOrphan` once. The timer is unref'd: it never
 * keeps a process alive on its own.
 * @param {string} pluginRoot @param {() => void} onOrphan @param {number} [everyMs]
 * @returns {NodeJS.Timeout}
 */
function watch(pluginRoot, onOrphan, everyMs = 15000) {
  const t = setInterval(() => {
    if (isOrphaned(pluginRoot)) { clearInterval(t); onOrphan(); }
  }, everyMs);
  t.unref();
  return t;
}

module.exports = { isOrphaned, watch };
