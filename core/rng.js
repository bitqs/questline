'use strict';
// rng — well-mixed deterministic draws for drop gates (loot, eggs, chests).
// mapper.hash is a plain ×31 polynomial: seeds that differ only in a trailing
// counter ("sid:41", "sid:42") hash to CONSECUTIVE integers, so a
// `hash % 10000 < threshold` gate fired in long runs or not at all (measured:
// 79.5% of sessions saw zero loot in 200 hits while ~10% saw a drop on nearly
// every hit). A murmur3 fmix32 finalizer on top makes neighbouring seeds
// independent while staying pure, Math.random()-free and replay-stable.
// mapper.hash itself is untouched: boss file paths, names and forms key on it.
const { hash } = require('./mapper');

/** murmur3 32-bit finalizer (full avalanche). @param {number} h @returns {number} uint32 */
function fmix32(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Uniform uint32 for a seed: same seed → same value. @param {unknown} seed @returns {number} */
function u32(seed) {
  return fmix32(hash(String(seed)));
}

module.exports = { fmix32, u32 };
