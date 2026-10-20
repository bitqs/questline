// portrait — opt-in AI boss portraits (pure logic, no network).
// The hook only decides whether to *ask*; scripts/portrait.js does the slow
// out-of-band work against a LOCAL image model and caches the PNG at
// SLIME_ROOT/art/<key>.png (+ <key>.json sidecar for the weekly gallery).
// Without a model every boss still gets a deterministic procedural card
// (public/portrait.js draws it from the same key), so nothing here is required.
const fs = require('node:fs');
const path = require('node:path');
const state = require('./state');
const { hash } = require('./mapper');
const { readJson } = require('./safe-io');

/** @typedef {{ provider: string, url: string, size: number, steps: number, allowRemote: boolean }} PortraitConfig */
/** @typedef {{ key: string, name: string, species: string, epithet: string, prompt: string, seed: number }} PortraitSpec */

const KEY_RE = /^[0-9a-f]{8}$/;
const LOCK_TTL_MS = 5 * 60 * 1000;   // a painter still running after 5 min is dead
const FAIL_TTL_MS = 10 * 60 * 1000;  // don't hammer a model that is down

// Species detection — mirrors core/boss.js TYPES_EN / TYPES_ZH (kept literal so
// boss.js needs no export change; boss.test.js pins those tables).
/** @type {Array<[string, RegExp]>} */
const SPECIES_RE = [
  ['Bugbear', /Glitch Slime|错虫史莱姆/],
  ['Colossus', /Forge Slime|重构史莱姆/],
  ['Hydra', /Hydra Slime|九头史莱姆/],
  ['Wraith', /Trial Slime|试炼史莱姆/],
  ['Sphinx', /Scroll Slime|文档史莱姆/],
  ['Golem', /Rock Slime|岩石史莱姆/],
];
const SPECIES = ['Bugbear', 'Colossus', 'Hydra', 'Wraith', 'Sphinx', 'Golem'];

/** Parallel to core/boss.js EPITHETS / EPITHETS_ZH — zh names map back to the
 *  English adjective so the image prompt is always English. */
/** @type {Record<string, string[]>} */
const EPITHETS = {
  Bugbear: ['Rabid', 'Festering', 'Creeping', 'Glitched', 'Howling', 'Venomous', 'Spiteful', 'Crashing'],
  Colossus: ['Ancient', 'Crumbling', 'Towering', 'Rusted', 'Mossbound', 'Forgotten', 'Granite', 'Iron'],
  Hydra: ['Twin-headed', 'Sprouting', 'Ravenous', 'Coiling', 'Emerald', 'Spawning', 'Restless', 'Wild'],
  Wraith: ['Silent', 'Hollow', 'Veiled', 'Moaning', 'Pale', 'Drifting', 'Grim', 'Sleepless'],
  Sphinx: ['Riddling', 'Dusty', 'All-knowing', 'Inkstained', 'Whispering', 'Cryptic', 'Patient', 'Sealed'],
  Golem: ['Nameless', 'Lumbering', 'Mudborn', 'Stitched', 'Waking', 'Blank', 'Heavy', 'Stoneheart'],
};
/** @type {Record<string, string[]>} */
const EPITHETS_ZH = {
  Bugbear: ['狂暴', '溃烂', '潜伏', '错乱', '咆哮', '剧毒', '怨怒', '崩坏'],
  Colossus: ['远古', '崩裂', '擎天', '锈蚀', '苔缚', '遗忘', '花岗', '钢铁'],
  Hydra: ['双首', '增殖', '贪噬', '盘绕', '翠鳞', '滋生', '不眠', '狂野'],
  Wraith: ['无声', '空洞', '蒙面', '哀嚎', '苍白', '游荡', '冷峻', '失眠'],
  Sphinx: ['谜语', '积尘', '全知', '墨染', '低语', '晦涩', '静候', '封印'],
  Golem: ['无名', '蹒跚', '泥生', '缝合', '初醒', '空白', '沉重', '石心'],
};

/** Concrete-object descriptions (Z-Image likes nouns, not moods). */
/** @type {Record<string, string>} */
const LOOK = {
  Bugbear: 'a menacing translucent acid-green slime monster, mechanical beetles and broken circuit boards trapped inside its glossy jelly body, glitching cyan pixel shards breaking off its skin, two furious glowing red eyes, a dark server room with sparking cables behind it',
  Colossus: 'a towering molten-orange slime colossus wearing rusted iron armor plates and a cracked anvil as a crown, glowing lava veins under the jelly, sparks and embers flying, a blacksmith forge with hammers behind it',
  Hydra: 'a three-headed teal slime hydra, each serpent head made of glossy jelly with emerald scales floating inside, coiling tendrils, fangs dripping slime, a misty swamp with glowing mushrooms behind it',
  Wraith: 'a hooded ghostly violet slime wraith, semi-transparent jelly robe, a hollow face with two pale glowing eyes, broken glass hourglasses and iron chains floating around it, a moonlit graveyard of stone tablets behind it',
  Sphinx: 'a golden amber slime sphinx with a pharaoh headdress, ancient rolled parchment scrolls and ink quills orbiting it, ink dripping from its jelly paws, a candle-lit stone library with towering bookshelves behind it',
  Golem: 'a hulking moss-covered stone golem made of grey-green slime with boulders embedded in its jelly, glowing amber rune cracks across its chest, a misty canyon with fallen pillars behind it',
};

/** Same 31-hash as mapper.hash, zero-padded hex — public/portrait.js mirrors it.
 *  @param {string} name @returns {string} */
function keyFor(name) {
  return hash(String(name || '')).toString(16).padStart(8, '0');
}

/** @param {string} name @returns {{ species: string, epithet: string }} */
function classify(name) {
  const n = String(name || '');
  const hit = SPECIES_RE.find(([, re]) => re.test(n));
  // haiku-named / unknown bosses: a stable pick from the name so they still vary
  const species = hit ? hit[0] : SPECIES[hash(n) % SPECIES.length];
  const en = EPITHETS[species];
  let epithet = en.find((e) => n.includes(e)) || '';
  if (!epithet) {
    const zi = EPITHETS_ZH[species].findIndex((e) => n.includes(e));
    epithet = zi >= 0 ? en[zi] : en[hash(n + ':ep') % en.length];
  }
  return { species, epithet };
}

/** Build the painter request for a boss name (deterministic: same name → same
 *  prompt + seed → same picture).
 *  @param {string} name @returns {PortraitSpec} */
function specFor(name) {
  const { species, epithet } = classify(name);
  const prompt = [
    'full-bleed painterly fantasy illustration in the style of premium trading card art, the scene fills the entire image edge to edge',
    `a ${epithet.toLowerCase()} boss monster: ${LOOK[species]}`,
    'centered character portrait, dramatic rim lighting, volumetric light, rich saturated colors, highly detailed, sharp focus',
    'no text, no letters, no words, no watermark, no border, no frame, no card edges, no vignette',
  ].join(', ');
  return { key: keyFor(name), name: String(name || ''), species, epithet, prompt, seed: hash(String(name || '') + ':seed') % 1000000007 };
}

/** Read `portraits` from SLIME_ROOT/config.json. Default OFF → null.
 *  @returns {PortraitConfig | null} */
function readConfig() {
  try {
    const cfg = /** @type {{ portraits?: Record<string, unknown> }} */ (readJson(path.join(state.ROOT, 'config.json'), {}) || {});
    const p = cfg.portraits;
    if (!p || typeof p !== 'object' || p.provider !== 'comfyui') return null;
    const url = typeof p.url === 'string' && p.url ? p.url : 'http://127.0.0.1:8191';
    const allowRemote = p.allowRemote === true;
    if (!allowRemote && !isLoopback(url)) return null; // prompts never leave the machine by default
    const size = Number(p.size);
    const steps = Number(p.steps);
    return {
      provider: 'comfyui', url: url.replace(/\/+$/, ''), allowRemote,
      size: Number.isFinite(size) && size >= 512 && size <= 1536 ? Math.round(size / 64) * 64 : 1024,
      steps: Number.isFinite(steps) && steps >= 4 && steps <= 30 ? Math.round(steps) : 8,
    };
  } catch { return null; }
}

/** @param {string} url @returns {boolean} */
function isLoopback(url) {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:')
      && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]');
  } catch { return false; }
}

function artDir() { return path.join(state.ROOT, 'art'); }
/** @param {string} key @param {string} ext */
function artPath(key, ext) { return path.join(artDir(), `${key}.${ext}`); }

/** @param {string} p @param {number} ttl @param {number} now */
function fresh(p, ttl, now) {
  try { return now - fs.statSync(p).mtimeMs < ttl; } catch { return false; }
}

/** Should the hook spawn the painter for this boss? Cheap: config read + 3 stats.
 *  @param {string} name @param {number} [now] @returns {boolean} */
function wantsRequest(name, now = Date.now()) {
  if (!name || !readConfig()) return false;
  const key = keyFor(name);
  if (fs.existsSync(artPath(key, 'png'))) return false;
  if (fresh(artPath(key, 'lock'), LOCK_TTL_MS, now)) return false;
  if (fresh(artPath(key, 'fail'), FAIL_TTL_MS, now)) return false;
  return true;
}

/** ComfyUI API graph for Z-Image Turbo (8 steps, cfg 1, res_multistep, shift 3),
 *  scaled to 768 and returned as a temp preview (nothing lands in the user's
 *  ComfyUI output folder).
 *  @param {PortraitSpec} spec @param {PortraitConfig} cfg @returns {Record<string, unknown>} */
function comfyGraph(spec, cfg) {
  return {
    1: { class_type: 'UNETLoader', inputs: { unet_name: 'z_image_turbo_bf16.safetensors', weight_dtype: 'default' } },
    2: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen_3_4b_fp8_mixed.safetensors', type: 'lumina2', device: 'default' } },
    3: { class_type: 'VAELoader', inputs: { vae_name: 'ae.safetensors' } },
    4: { class_type: 'CLIPTextEncode', inputs: { text: spec.prompt, clip: ['2', 0] } },
    5: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['4', 0] } },
    6: { class_type: 'EmptySD3LatentImage', inputs: { width: cfg.size, height: cfg.size, batch_size: 1 } },
    7: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3 } },
    8: { class_type: 'KSampler', inputs: { model: ['7', 0], seed: spec.seed, steps: cfg.steps, cfg: 1, sampler_name: 'res_multistep',
      scheduler: 'simple', positive: ['4', 0], negative: ['5', 0], latent_image: ['6', 0], denoise: 1 } },
    9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
    10: { class_type: 'ImageScale', inputs: { image: ['9', 0], upscale_method: 'lanczos', width: 768, height: 768, crop: 'center' } },
    11: { class_type: 'PreviewImage', inputs: { images: ['10', 0] } },
  };
}

/** This week's painted bosses (sidecars), newest first. Read-only; serve.js uses it.
 *  @param {number} [days] @param {number} [now] @returns {Array<{ key: string, name: string, species: string, epithet: string, created: number, defeated?: boolean, tier?: string }>} */
function gallery(days = 7, now = Date.now()) {
  /** @type {Array<{ key: string, name: string, species: string, epithet: string, created: number }>} */
  const out = [];
  try {
    for (const f of fs.readdirSync(artDir())) {
      const m = /^([0-9a-f]{8})\.json$/.exec(f);
      if (!m || !fs.existsSync(artPath(m[1], 'png'))) continue;
      const s = /** @type {Record<string, unknown> | null} */ (readJson(artPath(m[1], 'json'), null));
      if (!s || typeof s.name !== 'string') continue;
      const created = Number(s.created) || 0;
      if (now - created > days * 86400000) continue;
      out.push({ ...s, key: m[1], name: s.name, species: String(s.species || ''), epithet: String(s.epithet || ''), created });
    }
  } catch {}
  return out.sort((a, b) => b.created - a.created).slice(0, 24);
}

module.exports = { KEY_RE, keyFor, classify, specFor, readConfig, isLoopback, artDir, artPath, wantsRequest, comfyGraph, gallery, LOOK, SPECIES };
