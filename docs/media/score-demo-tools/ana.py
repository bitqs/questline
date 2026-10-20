# ana.py <dir> — section loudness / band balance of the score render + SFX-vs-music gap (BS.1770 K-weighting @48k)
import sys, json, numpy as np
from scipy.io import wavfile
from scipy.signal import lfilter, welch
d = sys.argv[1]
def load(n):
    sr, x = wavfile.read(f'{d}/score-{n}.wav'); return sr, x.astype(np.float64) / 32768.0
sr, mix = load('mix')
log = json.load(open(f'{d}/score-mix.json', encoding='utf-8'))['log']
def kw(x):
    x = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    return lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], x, axis=0)
def lufs(x):
    if len(x) == 0: return -99
    z = np.mean(kw(x) ** 2, axis=0).sum(); return -0.691 + 10 * np.log10(z + 1e-12)
bounds = [0] + [e['t'] for e in log if e['id'] != 'sting'] + [len(mix) / sr]
names = ['idle0'] + [e['id'] for e in log if e['id'] != 'sting']
bands = [(20, 90), (90, 300), (300, 1000), (1000, 4000), (4000, 10000), (10000, 20000)]
print('section      start  LUFS   ' + '  '.join(f'{a}-{b}' for a, b in bands))
for i, nm in enumerate(names):
    a, b = int(bounds[i] * sr), int(bounds[i + 1] * sr)
    seg = mix[a:b]
    if b - a < sr: continue
    f, p = welch(seg.mean(axis=1), sr, nperseg=8192)
    tot = p.sum()
    sh = [10 * np.log10(p[(f >= lo) & (f < hi)].sum() / tot + 1e-12) for lo, hi in bands]
    print(f'{nm:11s} {bounds[i]:6.1f} {lufs(seg):6.1f}  ' + '  '.join(f'{v:7.1f}' for v in sh))
try:
    _, mus = load('music'); _, sfx = load('sfx')
    tl = json.load(open(f'{d}/timeline.json', encoding='utf-8'))
    gaps = []
    for e in tl:
        if e['d']['kind'] not in ('resolve', 'minion_down', 'boss_broken'): continue
        t = e['t']; a = int(t * sr)
        m = max(lufs(sfx[a + k: a + k + int(0.4 * sr)]) for k in range(0, int(0.3 * sr), int(0.05 * sr)))   # momentary max of the hit
        bed = lufs(mus[max(0, a - int(1.5 * sr)): a + int(1.5 * sr)])                                          # short-term music
        gaps.append(bed - m)
    g = np.array(gaps)
    print(f'SFX hits: {len(g)}  music-minus-hit (LU): min {g.min():.1f}  median {np.median(g):.1f}  max {g.max():.1f}')
except FileNotFoundError:
    pass
