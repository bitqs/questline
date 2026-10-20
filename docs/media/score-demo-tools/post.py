# post.py <recdir> <out.mp4> <out-audio.wav> — loudnorm (2-pass, −14 LUFS) + VFR frames → 30 fps + captions + mux
import sys, json, os, subprocess, re
rec, out_mp4, out_wav = sys.argv[1], sys.argv[2], sys.argv[3]
FF = 'ffmpeg'
# 1. loudness: two-pass loudnorm, linear
src = os.path.join(rec, 'score-mix.wav')
p1 = subprocess.run([FF, '-hide_banner', '-nostats', '-i', src, '-af', 'loudnorm=I=-14:TP=-1:LRA=11:print_format=json', '-f', 'null', '-'], capture_output=True, text=True, encoding='utf-8', errors='replace')
m = json.loads(re.search(r'\{[^{}]*"input_i"[^{}]*\}', p1.stderr, re.S).group(0))
af = (f"loudnorm=I=-14:TP=-1:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
      f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true:print_format=json")
p2 = subprocess.run([FF, '-hide_banner', '-nostats', '-y', '-i', src, '-af', af, '-ar', '48000', '-c:a', 'pcm_s16le', out_wav], capture_output=True, text=True, encoding='utf-8', errors='replace')
m2 = json.loads(re.search(r'\{[^{}]*"output_i"[^{}]*\}', p2.stderr, re.S).group(0))
print('loudnorm in', m['input_i'], 'LUFS TP', m['input_tp'], '→ out', m2['output_i'], 'LUFS TP', m2['output_tp'], 'LRA', m2['output_lra'], 'type', m2['normalization_type'])
# 2. frames → concat list with real durations, cut to [t0, t0+60]
fj = json.load(open(os.path.join(rec, 'frames.json')))
t0, fr = fj['t0'], fj['frames']
DUR = 60.0
lst = []
start = max([i for i, f in enumerate(fr) if f['ts'] <= t0] or [0])
for i in range(start, len(fr)):
    a = max(fr[i]['ts'], t0) if i == start else fr[i]['ts']
    b = fr[i + 1]['ts'] if i + 1 < len(fr) else a + 33
    if (a - t0) / 1000 >= DUR: break
    b = min(b, t0 + DUR * 1000)
    lst.append(f"file '{os.path.abspath(fr[i]['f']).replace(os.sep, '/')}'\nduration {(b - a) / 1000:.4f}")
lst.append(f"file '{os.path.abspath(fr[i]['f']).replace(os.sep, '/')}'")
open(os.path.join(rec, 'list.txt'), 'w', encoding='utf-8').write('\n'.join(lst) + '\n')
# 3. captions from the engine's section log
log = json.load(open(os.path.join(rec, 'score-mix.json'), encoding='utf-8'))['log']
main = [(0.0, '待机：铺底和弦 + 主旋律（C 大调）')]
stings = []
for e in log:
    (stings if e['id'] == 'sting' else main).append((e['t'], e['zh']))
capdir = os.path.join(rec, 'caps'); os.makedirs(capdir, exist_ok=True)
font = 'C\\:/Windows/Fonts/msyhbd.ttc'
def tf(i, txt):
    p = os.path.join(capdir, f'c{i}.txt'); open(p, 'w', encoding='utf-8').write(txt)
    return os.path.abspath(p).replace(os.sep, '/').replace(':', '\\:')
filters = ['[0:v]crop=688:387:296:184,scale=1280:720:flags=lanczos,fps=30']
filters.append(f"drawtext=expansion=none:fontfile='{font}':textfile='{tf('title', 'Slime 自适应配乐 · 全程代码实时生成')}':fontsize=30:fontcolor=white:"
               f"box=1:boxcolor=0x101820@0.72:boxborderw=12:x=24:y=52")
n = 0
for i, (t, txt) in enumerate(main):
    end = main[i + 1][0] if i + 1 < len(main) else DUR
    n += 1
    filters.append(f"drawtext=expansion=none:fontfile='{font}':textfile='{tf(n, txt)}':fontsize=46:fontcolor=white:borderw=3:bordercolor=black:"
                   f"box=1:boxcolor=0x0b0f18@0.78:boxborderw=20:x=(w-text_w)/2:y=h-text_h-46:enable='between(t,{t:.2f},{end:.2f})'")
for t, txt in stings:
    n += 1
    filters.append(f"drawtext=expansion=none:fontfile='{font}':textfile='{tf(n, '+ ' + txt)}':fontsize=38:fontcolor=0xffd35a:borderw=3:bordercolor=black:"
                   f"box=1:boxcolor=0x0b0f18@0.78:boxborderw=14:x=(w-text_w)/2:y=h-text_h-150:enable='between(t,{t:.2f},{t + 2.4:.2f})'")
graph = ','.join(filters) + '[v]'
open(os.path.join(rec, 'graph.txt'), 'w', encoding='utf-8').write(graph)
cmd = [FF, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', os.path.join(rec, 'list.txt'), '-i', out_wav,
       '-/filter_complex', os.path.join(rec, 'graph.txt'), '-map', '[v]', '-map', '1:a', '-t', str(DUR),
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out_mp4]
r = subprocess.run(cmd)
print('mp4', out_mp4, os.path.getsize(out_mp4) // 1024, 'KB', 'rc', r.returncode)
