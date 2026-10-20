#!/usr/bin/env node
const state = require('../core/state');
const locale = require('../core/locale');
const { runHook } = require('../core/hook-runner');
const raidHook = require('../core/raid-hook');

runHook((p) => {
  if (p && p.session_id) {
    const snap = state.readSnapshot(p.session_id);
    if (snap) {
      snap.summons = Math.max(0, (snap.summons || 0) - 1);
      snap.lastText = locale.t('summon.back', locale.current());
      snap.updated = Date.now();
      state.appendEvent(p.session_id, { t: Date.now(), kind: 'summon_back', text: snap.lastText, ...raidHook.stopFields(p) });
      state.writeSnapshot(p.session_id, snap);
    }
  }
});
