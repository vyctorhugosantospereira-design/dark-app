# Trilha do episódio: música original (sintetizada aqui) + efeitos + as vozes, com a música abaixando quando alguém fala.
import sys, json, wave, numpy as np
TL = json.load(open(sys.argv[1])); SAIDA = sys.argv[2]
SR = 44100; T = TL["total"] + .2; N = int(SR * T)
mus = np.zeros(N); sfx = np.zeros(N); voz = np.zeros(N)
rng = np.random.default_rng(TL["numero"])
B = .5
def put(buf, sig, t, g=1.):
    i = int(t * SR); j = min(N, i + len(sig))
    if 0 <= i < N and j > i: buf[i:j] += sig[:j - i] * g
def env(n, a=.005, d=.2): t = np.arange(n) / SR; return np.minimum(1, t / a) * np.exp(-t / d)
def tone(f, dur, kind="sine", a=.005, d=.25):
    n = int(dur * SR); t = np.arange(n) / SR; ph = 2 * np.pi * f * t
    w = {"sine": np.sin(ph), "sq": np.sign(np.sin(ph)) * .5 + np.sin(ph) * .5, "tri": 2 / np.pi * np.arcsin(np.sin(ph))}[kind]
    return w * env(n, a, d)
nf = lambda n: 440 * 2 ** ((n - 69) / 12)
def kick(): n = int(.3 * SR); t = np.arange(n) / SR; return np.sin(2 * np.pi * np.cumsum(48 + 120 * np.exp(-t * 30)) / SR) * np.exp(-t * 8)
def snare(): n = int(.2 * SR); t = np.arange(n) / SR; return (rng.standard_normal(n) * .5 + np.sin(2 * np.pi * 190 * t) * .4) * np.exp(-t * 18)
def hat(): n = int(.05 * SR); t = np.arange(n) / SR; x = np.diff(np.r_[0, rng.standard_normal(n)]); return x * np.exp(-t * 70) * .3
def pop(f=900): n = int(.12 * SR); t = np.arange(n) / SR; return np.sin(2 * np.pi * np.cumsum(f * (1 + 2 * np.exp(-t * 40))) / SR) * np.exp(-t * 30) * .6
def ding(f=1568): return (tone(f, .6, "sine", .002, .25) + tone(f * 2.01, .6, "sine", .002, .12) * .4) * .45
def whoosh(dur=.5):
    n = int(dur * SR); x = rng.standard_normal(n); k = np.linspace(0, 1, n); y = np.zeros(n); a = 0.
    c = .02 + .5 * k ** 2
    for i in range(n): a += c[i] * (x[i] - a); y[i] = a
    return y * np.sin(np.pi * k) * .8
def sparkle():
    s = np.zeros(int(1.1 * SR))
    for k, n in enumerate([84, 88, 91, 96, 100]):
        x = tone(nf(n), .6, "sine", .002, .2) * .3; i = int(k * .07 * SR); s[i:i + len(x)] += x[:len(s) - i]
    return s
# progressões (muda por tipo de cena) — tonalidade varia por episódio
tom = int(rng.integers(-3, 3))
PROG = {"alegre": [(60, 64, 67), (55, 59, 62), (57, 60, 64), (53, 57, 60)], "misterio": [(57, 60, 64), (53, 57, 60), (48, 52, 55), (55, 59, 62)],
        "tenso": [(57, 60, 64), (58, 62, 65), (57, 60, 64), (56, 59, 64)], "calmo": [(53, 57, 60, 64), (55, 59, 62, 65), (52, 55, 59, 62), (57, 60, 64, 67)]}
def acorde(prog, t): return [n + tom for n in PROG[prog][int(t // 2) % 4]]
def pad(t0, t1, prog, g=.1):
    for bar in np.arange(t0, t1, 2.):
        dur = min(2., t1 - bar); n_ = int(dur * SR); tt = np.arange(n_) / SR
        for n in acorde(prog, bar - t0):
            w = (np.sin(2 * np.pi * nf(n) * tt) + .5 * np.sin(2 * np.pi * nf(n) * 1.003 * tt)) * np.minimum(1, tt / .3) * np.minimum(1, (dur - tt) / .3)
            put(mus, w, bar, g / 3)
def arp(t0, t1, prog, g=.12, kind="tri"):
    for i, t in enumerate(np.arange(t0, t1, B / 2)):
        ch = acorde(prog, t - t0); put(mus, tone(nf(ch[i % len(ch)] + 12 + (12 if i % 8 == 7 else 0)), .3, kind, .003, .16), t, g)
def bass(t0, t1, prog, g=.35, pat=(1, 0, 0, 1, 0, 0, 1, 0)):
    for i, t in enumerate(np.arange(t0, t1, B / 2)):
        if pat[i % 8]: put(mus, tone(nf(acorde(prog, t - t0)[0] - 24), .24, "tri", .004, .16), t, g)
def bateria(t0, t1, g=1., cheia=True):
    for i, t in enumerate(np.arange(t0, t1, B / 2)):
        s = i % 8
        if s in (0, 4) or (cheia and s == 7 and i % 16 == 15): put(mus, kick(), t, .8 * g)
        if s in (2, 6): put(mus, snare(), t, .35 * g)
        put(mus, hat(), t, (.45 if cheia else .25) * g)
for c in TL["cenas"]:
    a, b, tp = c["t0"], c["t1"], c["tipo"]
    if tp == "abertura": pad(a, b, "alegre", .14); arp(a + .5, b, "alegre", .13); put(sfx, sparkle(), a + 1.4, .8)
    elif tp == "fim": pad(a, b, "calmo", .16); arp(a + .3, b - .6, "calmo", .1); put(sfx, sparkle(), a + .4, .8)
    elif tp == "chat": pad(a, b, "alegre", .06); bass(a, b, "alegre", .28); bateria(a, b, .7, False); arp(a, b, "alegre", .07)
    elif tp == "call" or c.get("lugar") == "festa": pad(a, b, "alegre", .05); bass(a, b, "alegre", .42, (1, 0, 1, 1, 0, 1, 1, 0)); bateria(a, b, 1.); arp(a, b, "alegre", .09, "sq")
    elif tp == "coins":
        pad(a, b, "alegre", .06); bass(a, b, "alegre", .35); bateria(a, b, .9); arp(a, b, "alegre", .1, "sq")
        for k in range(int((b - a) / .6)): put(sfx, ding(1568 * (1 + .06 * (k % 5))), a + .4 + k * .6, .25)
    elif tp == "treta": pad(a, b, "tenso", .1); bass(a, b, "tenso", .4, (1, 0, 0, 0, 1, 0, 0, 0)); bateria(a, b, .8, False)
    elif tp == "noite": pad(a, b, "calmo", .14); arp(a, b, "calmo", .07)
    else: pad(a, b, "misterio", .1); arp(a, b, "misterio", .1); bass(a, b, "misterio", .25)
    if tp != "abertura": put(sfx, whoosh(.5), a - .45, .5)
    for f in c["falas"]:
        if tp == "chat": put(sfx, pop(1000 if f["quem"] != "Dark" else 750), f["t0"] - .05, .5)
        with wave.open(f["arq"]) as w: x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16) / 32768.; sr = w.getframerate()
        x = np.interp(np.arange(int(len(x) * SR / sr)) * sr / SR, np.arange(len(x)), x)  # 24k → 44.1k
        put(voz, x, f["t0"], 1.)
# a música abaixa quando tem voz
k = int(.12 * SR); ev = np.convolve(np.abs(voz), np.ones(k) / k, "same"); duck = 1 - .7 * np.clip(ev / .04, 0, 1)
mix = mus * duck * .55 + sfx * .7 + voz * 1.0
t = np.arange(N) / SR; mix *= np.where(t > T - .9, np.clip((T - t) / .7, 0, 1), 1)
mix = np.tanh(mix * 1.1) / np.tanh(1.1); mix /= max(1e-9, np.abs(mix).max()) / .9
st = np.stack([mix, mix], 1)
with wave.open(SAIDA, "wb") as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st * 32767).astype(np.int16).tobytes())
print("trilha ok", round(T, 1), "s")
