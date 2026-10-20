'use strict';
/** @typedef {import('./types').HookPayload} HookPayload */
/** @typedef {(payload: HookPayload) => void} HookHandler */

const state = require('./state');
const { withLock } = require('./lock');

/**
 * Shared fail-soft shell for Claude Code hooks.
 * Hooks are observers: malformed stdin or handler bugs must never block the
 * real session. Keep all business logic in the handler; keep the invariant here.
 * The handler runs under the global state lock (core/lock.js): hook processes
 * fired concurrently by parallel tool calls would otherwise erase each other's
 * read-modify-write updates. The lock wait is bounded (≤100 ms) and fail-open.
 *
 * @param {HookHandler} handler
 * @param {HookPayload | null} [payload]
 * @returns {boolean} true when a payload reached the handler
 */
function withHookPayload(handler, payload) {
  try {
    if (payload === undefined) {
      payload = /** @type {HookPayload | null} */ (state.readStdin());
    }
    if (!payload) return false;
    const p = payload;
    withLock(state.ROOT, () => handler(p));
    return true;
  } catch {
    return false;
  }
}

/** @param {HookHandler} handler */
function runHook(handler) {
  withHookPayload(handler);
  process.exit(0);
}

module.exports = { runHook, withHookPayload };
