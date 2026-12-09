#!/usr/bin/env python3
"""Layered skill SFX generator (seeded, reproducible).

Usage:  python3 tools/gen_skill_sfx.py [name ...] [--no-manifest] [--out DIR]
No names -> renders everything. Writes <name>_<n>.ogg (mono, 44.1 kHz, Vorbis q5,
peak about -3 dBFS) into public/assets/sfx and merges the new names into manifest.json
(existing manifest entries are never touched).

Everything is synthesis (filtered / swept noise, sub thumps, granular crackle, inharmonic
bell partials, synthetic reverb) plus layers cut from the existing CC0 .ogg files in the
same folder (pitched / filtered / re-enveloped). No square-wave beeps anywhere.
"""
import os, sys, json, zlib, subprocess
from fractions import Fraction
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve, resample_poly

SR = 44100
SEED = 7019
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SFX_DIR = os.path.join(ROOT, 'public', 'assets', 'sfx')
FFMPEG = '/usr/local/bin/ffmpeg' if os.path.exists('/usr/local/bin/ffmpeg') else 'ffmpeg'
PEAK_DB = -3.0
SRC_RMS = 0.25  # RMS that source slices are matched to before layering
PAD = 0.6  # render this much past the nominal duration so reverb tails exist before truncation


# ----------------------------------------------------------------------------- basics
def tt(n): return np.arange(n) / SR
def nsamp(sec): return int(round(sec * SR))
def db(x): return 10 ** (x / 20)

def rng_for(name, v):
    return np.random.default_rng([SEED, zlib.crc32(name.encode()), v])

def _bq(kind, f, order=2):
    f = np.atleast_1d(np.clip(f, 15, 0.45 * SR)).astype(float)
    return butter(order, f if len(f) > 1 else f[0], kind, fs=SR, output='sos')

def lp(x, f, order=2): return sosfilt(_bq('low', f, order), x)
def hp(x, f, order=2): return sosfilt(_bq('high', f, order), x)
def bp(x, lo, hi, order=2): return sosfilt(_bq('band', [lo, hi], order), x)

def pitch(x, ratio):
    """Varispeed: ratio>1 = higher & shorter."""
    if abs(ratio - 1) < 1e-3: return x.copy()
    fr = Fraction(ratio).limit_denominator(48)
    return resample_poly(x, fr.denominator, fr.numerator)

_cache = {}
def load(name):
    if name not in _cache:
        p = os.path.join(SFX_DIR, name + '.ogg')
        raw = subprocess.run([FFMPEG, '-v', 'error', '-i', p, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'],
                             capture_output=True, check=True).stdout
        _cache[name] = np.frombuffer(raw, dtype='<f4').astype(np.float64)
    return _cache[name]

def src(name, start, dur, ratio=1.0, fade=0.004):
    """Slice of an existing CC0 sound; dur is output seconds; ratio = varispeed pitch factor."""
    x = load(name)
    a = int(start * SR); b = a + int(dur * ratio * SR)
    s = x[a:b].copy()
    N = nsamp(dur)
    if len(s) < 16: return np.zeros(N)
    s = pitch(s, ratio)
    s = s[:N] if len(s) >= N else np.pad(s, (0, N - len(s)))   # always exactly dur long
    f = min(nsamp(fade), len(s) // 3)
    if f > 0:
        s[:f] *= np.linspace(0, 1, f); s[-f:] *= np.linspace(1, 0, f)
    # loudness-match slices (RMS, with a peak ceiling) so variations that pick different source files stay balanced
    r = np.sqrt(np.mean(s ** 2)) + 1e-12; pk = np.max(np.abs(s)) + 1e-12
    return s * min(SRC_RMS / r, 3.0 / pk)

def place(buf, x, at=0.0, gain=1.0):
    i = max(0, int(round(at * SR)))
    if i >= len(buf): return buf
    m = min(len(x), len(buf) - i)
    buf[i:i + m] += x[:m] * gain
    return buf

def norm(x, peak=1.0):
    pk = np.max(np.abs(x)); return x * (peak / pk) if pk > 0 else x

def rms_norm(x, target=0.1):
    r = np.sqrt(np.mean(x ** 2)) + 1e-12; return x * (target / r)

def ad(n, att, tau):
    """Soft attack (att sec, raised-cosine) then exponential decay (tau sec)."""
    t = tt(n)
    a = np.where(t < att, 0.5 - 0.5 * np.cos(np.pi * np.clip(t / max(att, 1e-6), 0, 1)), 1.0)
    return a * np.exp(-np.maximum(t - att, 0) / tau)

def hump(n, peak=0.35, k=7.0):
    """Asymmetric swell with its max at `peak` (0..1 of the length)."""
    x = np.linspace(1e-6, 1 - 1e-6, n)
    e = x ** (peak * k) * (1 - x) ** ((1 - peak) * k)
    return e / e.max()

def swell(n, power=2.0): return np.linspace(0, 1, n) ** power

def sat(x, drive=1.5): return np.tanh(drive * x) / np.tanh(drive)


# ----------------------------------------------------------------------------- generators
def white(n, rng): return rng.standard_normal(n)

def swept(n, fc_t, rng, width=0.55, lo=90, hi=14000, nb=26, q=0.5):
    """Noise whose spectral centre follows fc_t (Hz per sample) -> whooshes, risers, blasts."""
    w0 = white(n, rng); out = np.zeros(n); lf = np.log2(np.maximum(fc_t, 20))
    for c in np.geomspace(lo, hi, nb):
        y = sosfilt(_bq('band', [c * 2 ** (-q / 2), c * 2 ** (q / 2)]), w0)
        y /= (np.std(y) + 1e-12)
        out += y * np.exp(-0.5 * ((np.log2(c) - lf) / width) ** 2)
    return out / np.sqrt(nb * 0.25)

def curve(n, pts):
    """Piecewise log-frequency curve through (pos 0..1, Hz) points, smoothed."""
    p = np.array([a for a, _ in pts]); f = np.log2([b for _, b in pts])
    x = np.linspace(0, 1, n); y = np.interp(x, p, f)
    k = max(3, n // 40); y = np.convolve(np.pad(y, k, mode='edge'), np.ones(2 * k + 1) / (2 * k + 1), 'valid')
    return 2 ** y

def glide(f_t, harm=(1.0, 0.4, 0.2), phase0=0.0):
    ph = 2 * np.pi * np.cumsum(f_t) / SR + phase0
    y = np.zeros(len(f_t))
    for h, a in enumerate(harm, 1):
        y += a * np.sin(h * ph) * (h * f_t < 0.42 * SR)
    return y

def thump(n, f0, f1, tp=0.05, ta=0.15, drive=1.6, att=0.002):
    """Sub thump: pitch-dropping sine (+ saturation so it reads on small speakers)."""
    t = tt(n); f = f1 + (f0 - f1) * np.exp(-t / tp)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * ad(n, att, ta)
    return sat(y, drive)

def snap(n, rng, lo=1800, tau=0.0025):
    """Hard transient crack: high-passed noise with a very fast decay."""
    return hp(white(n, rng), lo) * np.exp(-tt(n) / tau)

def poisson_times(count, span, tau, rng):
    """Event times in [0,span) with density ~ exp(-t/tau) (tau=None -> uniform)."""
    u = rng.random(count)
    if tau is None: return np.sort(u * span)
    return np.sort(-tau * np.log(1 - u * (1 - np.exp(-span / tau))))

def grains(n, times, rng, dmin, dmax, amp_pow=2.5, hp_diff=True, amps=None):
    """Granular crackle / debris: short decaying noise grains, optionally differentiated (brighter)."""
    out = np.zeros(n)
    for i, t0 in enumerate(times):
        d = np.exp(rng.uniform(np.log(dmin), np.log(dmax)))
        L = int(min(d * 7, 0.25) * SR) + 4
        g = white(L, rng) * np.exp(-tt(L) / d)
        if hp_diff: g = np.diff(g, prepend=0.0)
        a = (rng.random() ** amp_pow if amps is None else amps[i]) * rng.uniform(0.4, 1)
        s = int(t0 * SR)
        if s >= n: continue
        m = min(L, n - s); out[s:s + m] += g[:m] * a
    return lp(out, 10000) if hp_diff else out

def pings(n, times, freqs, taus, amps):
    """Sine 'ping' grains (glass / ice / sparkle)."""
    out = np.zeros(n)
    for t0, f, d, a in zip(times, freqs, taus, amps):
        L = int(min(d * 8, 0.6) * SR); s = int(t0 * SR)
        if s >= n or L < 8: continue
        t = tt(L); g = np.sin(2 * np.pi * f * t) * np.exp(-t / d) * a
        g[:12] *= np.linspace(0, 1, 12)
        m = min(L, n - s); out[s:s + m] += g[:m]
    return out

BAR = [1.0, 2.756, 5.404, 8.933, 13.34]      # free-bar / bell-ish inharmonic ratios
GLASS = [1.0, 2.32, 4.25, 6.63, 9.38]         # glassy / crystal
MARIMBA = [1.0, 3.93, 9.9]

def bell(n, f0, rng, ratios=BAR, tau=0.5, att=0.001, amps=None, shimmer=1.2):
    """Inharmonic struck bell; each partial is a slightly detuned pair (beating = shimmer)."""
    t = tt(n); y = np.zeros(n)
    amps = amps if amps is not None else [1.0 / (1 + 0.55 * k) ** 1.3 for k in range(len(ratios))]
    for k, (r, a) in enumerate(zip(ratios, amps)):
        f = f0 * r
        if f > 0.42 * SR: continue
        d = tau / (1 + 0.8 * k)
        for dt in (-shimmer, shimmer):
            y += a * 0.5 * np.sin(2 * np.pi * (f + dt * (1 + k * 0.3) * rng.uniform(0.6, 1.4)) * t + rng.uniform(0, 6.28)) * np.exp(-t / d)
    return y * (0.5 - 0.5 * np.cos(np.pi * np.clip(t / max(att, 1e-4), 0, 1)))

def verb(x, rt=0.4, wet=0.25, rng=None, damp=5000, pre=0.004, bright_decay=0.55):
    """Synthetic reverb: decaying noise IR, highs die faster than lows, a few early taps."""
    rng = rng or np.random.default_rng(1)
    n = int(rt * 1.1 * SR); t = tt(n)
    base = white(n, rng)
    lo = lp(base, 900) * np.exp(-t * 6.9 / rt)
    mid = lp(base, damp) * np.exp(-t * 6.9 / (rt * bright_decay))
    ir = 0.6 * lo + mid
    for d, a in ((0.007, 0.8), (0.013, 0.6), (0.021, 0.45), (0.034, 0.3)):
        ir[int(d * SR) % n] += a * 1.5
    ir[:int(pre * SR)] = 0
    ir /= np.sqrt(np.sum(ir ** 2)) + 1e-12
    y = fftconvolve(x, ir)[:len(x)]
    return x + 2.0 * wet * y

def finish(x, dur, drive=1.35, fade_in=0.002, fade_out=0.008, taper=0.16, lowcut=18, air=15000):
    """Truncate to dur, DC-block, soft-saturate for punch, taper tail, fade, peak-normalise to PEAK_DB."""
    n = nsamp(dur); x = x[:n].copy()
    if len(x) < n: x = np.pad(x, (0, n - len(x)))
    x = lp(sosfilt(_bq('high', lowcut, 2), x), air, 2)   # tame fizz above `air`
    # scale to the 99.5th-percentile level, then soft-clip: lets a few spikes saturate (punch) instead of
    # one click setting the level for the whole sound
    x = sat(x / (np.percentile(np.abs(x), 99.5) + 1e-12), drive)
    k = int(taper * n); x[n - k:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, k))
    fi, fo = nsamp(fade_in), nsamp(fade_out)
    x[:fi] *= np.linspace(0, 1, fi); x[-fo:] *= np.linspace(1, 0, fo)
    # drop dead air: cut where the sound has been below -55 dB for good (keep 20 ms), then re-fade
    live = np.nonzero(np.abs(x) > np.max(np.abs(x)) * db(-55))[0]
    end = min(len(x), max(int(live[-1]) + nsamp(0.02), nsamp(0.25)))
    x = x[:end].copy(); x[-fo:] *= np.linspace(1, 0, fo)
    return norm(x, db(PEAK_DB))

def buf(dur): return np.zeros(nsamp(dur + PAD))


# ----------------------------------------------------------------------------- sounds
# each: fn(rng, v) -> (audio, duration_seconds)

def whoosh_light(rng, v):
    dur = [0.30, 0.36, 0.27][v]; n = nsamp(dur); b = buf(dur)
    pk = rng.uniform(0.32, 0.45)
    f = curve(n, [(0, rng.uniform(500, 800)), (pk, rng.uniform(3200, 4800)), (1, rng.uniform(900, 1500))])
    air = swept(n, f, rng, width=0.5) * hump(n, pk, 5.5)
    body = swept(n, f * 0.35, rng, width=0.6) * hump(n, pk + 0.03, 4.5)
    place(b, air, 0, 1.0); place(b, body, 0, 0.55)
    s = src('swing_%d' % [2, 5, 3][v], 0, dur * 0.8, rng.uniform(0.7, 0.85))
    place(b, hp(s, 450) * 0.5, dur * pk * 0.55, 0.45)
    place(b, hp(white(nsamp(0.05), rng), 5000) * ad(nsamp(0.05), 0.004, 0.02), dur * pk * 0.9, 0.12)
    return finish(verb(b, 0.18, 0.08, rng, 7000), dur), dur

def whoosh_heavy(rng, v):
    dur = [0.48, 0.42, 0.5][v]; n = nsamp(dur); b = buf(dur)
    pk = rng.uniform(0.38, 0.5)
    f = curve(n, [(0, rng.uniform(120, 200)), (pk, rng.uniform(900, 1500)), (1, rng.uniform(180, 320))])
    body = swept(n, f, rng, width=0.6, lo=60) * hump(n, pk, 5.0)
    air = swept(n, f * 3.0, rng, width=0.5) * hump(n, pk - 0.04, 6.0)
    place(b, body, 0, 1.0); place(b, air, 0, 0.55)
    s = src('swing_heavy_%d' % (v + 1), 0, dur * 0.7, rng.uniform(0.55, 0.7))
    place(b, lp(s, 3500) * 1.0, dur * pk * 0.45, 0.8)
    fsub = curve(n, [(0, 55), (pk, 85), (1, 48)])
    place(b, glide(fsub, (1, 0.25)) * hump(n, pk, 3.5), 0, 0.3)
    return finish(verb(b, 0.25, 0.1, rng, 4500), dur, drive=1.5), dur

def _hit_body(rng, v, flesh=True, dur=0.4, ratio=1.0):
    name = ('hit_flesh_%d' if flesh else 'hit_metal_%d') % (v + 1 if flesh else [1, 2, 3][v])
    return src(name, 0.04 if flesh else 0.0, dur, ratio)

def impact_heavy(rng, v):
    dur = [0.7, 0.6, 0.8][v]; n = nsamp(dur); b = buf(dur)
    place(b, thump(nsamp(0.5), rng.uniform(100, 130), rng.uniform(42, 52), 0.045, 0.16, 1.9), 0, 0.7)
    place(b, snap(nsamp(0.03), rng, 2500, 0.003), 0, 0.9)
    body = _hit_body(rng, v, flesh=True, dur=0.35, ratio=rng.uniform(0.72, 0.9))
    place(b, lp(body, 6000), 0, 1.8)
    place(b, _hit_body(rng, v, flesh=False, dur=0.25, ratio=rng.uniform(1.1, 1.4)) * ad(nsamp(0.25), 0.001, 0.05), 0.002, 0.28)
    thwack = lp(hp(white(nsamp(0.15), rng), 250), 2500) * ad(nsamp(0.15), 0.001, 0.035)
    place(b, thwack, 0, 1.6)
    ts = poisson_times(40, 0.4, 0.12, rng) + 0.03
    place(b, hp(grains(nsamp(0.5), ts, rng, 0.003, 0.02), 900), 0, 0.6)
    return finish(verb(b, 0.3, 0.14, rng, 4000), dur, drive=1.6), dur

def impact_magic(rng, v):
    dur = [0.6, 0.5, 0.7][v]; n = nsamp(dur); b = buf(dur)
    place(b, thump(nsamp(0.4), 95, rng.uniform(52, 62), 0.05, 0.12, 1.7), 0, 0.45)
    nb = nsamp(0.28)
    burst = swept(nb, curve(nb, [(0, 9000), (0.25, 3500), (1, 700)]), rng, width=0.5) * ad(nb, 0.001, 0.07)
    place(b, burst, 0, 1.7)
    place(b, snap(nsamp(0.02), rng, 3500, 0.002), 0, 0.6)
    f0 = [520, 610, 466][v]
    place(b, bell(nsamp(0.5), f0 * 2, rng, GLASS, tau=0.22, shimmer=2.5), 0, 0.9)
    place(b, bell(nsamp(0.4), f0 * 3.01, rng, GLASS, tau=0.14), 0.01, 0.3)
    sp = poisson_times(30, 0.35, 0.12, rng) + 0.02
    place(b, pings(nsamp(0.6), sp, rng.uniform(3000, 9500, 30), rng.uniform(0.01, 0.05, 30), rng.uniform(0.05, 0.3, 30)), 0, 0.8)
    place(b, lp(src('cast_%d' % (v % 3 + 1), 0.9, 0.35, 1.2), 5000) * ad(nsamp(0.35), 0.003, 0.1), 0, 0.35)
    return finish(verb(b, 0.45, 0.22, rng, 6500), dur), dur

def slam_earth(rng, v):
    dur = [0.85, 0.75, 0.9][v]; n = nsamp(dur); b = buf(dur)
    place(b, thump(nsamp(0.8), rng.uniform(70, 85), rng.uniform(30, 36), 0.07, 0.3, 2.3), 0, 1.0)
    place(b, snap(nsamp(0.03), rng, 1200, 0.004), 0, 0.7)
    rumble = lp(white(nsamp(0.8), rng), rng.uniform(150, 220), 3) * ad(nsamp(0.8), 0.004, 0.22)
    place(b, rumble, 0, 2.0)
    th = lp(src('thunder', 1.0 + v * 1.7, 0.7, 0.6), 320, 2)
    place(b, th * ad(nsamp(0.7), 0.01, 0.25), 0, 0.8)
    crack = bp(white(nsamp(0.2), rng), 200, 2500) * ad(nsamp(0.2), 0.001, 0.05)
    place(b, crack, 0, 1.4)
    ts = poisson_times(110, 0.7, 0.2, rng) + 0.04
    deb = grains(nsamp(0.8), ts, rng, 0.004, 0.03, 2.0, hp_diff=False)
    place(b, bp(deb, 150, 3500), 0.0, 2.4)
    place(b, lp(_hit_body(rng, v, True, 0.4, rng.uniform(0.55, 0.65)), 2500), 0, 1.0)
    return finish(verb(b, 0.5, 0.16, rng, 2800), dur, drive=1.9, lowcut=15), dur

def dash_burst(rng, v):
    dur = [0.32, 0.38, 0.28][v]; n = nsamp(dur); b = buf(dur)
    f = curve(n, [(0, rng.uniform(6500, 8500)), (0.35, rng.uniform(2500, 3500)), (1, rng.uniform(500, 800))])
    air = swept(n, f, rng, width=0.55) * ad(n, 0.003, dur * 0.35)
    place(b, air, 0, 1.5)
    f2 = curve(n, [(0, 700), (0.2, 300), (1, 140)])
    place(b, swept(n, f2, rng, width=0.7, lo=60) * ad(n, 0.004, dur * 0.4), 0, 0.4)
    place(b, thump(nsamp(0.2), 150, 58, 0.03, 0.07, 1.8), 0, 0.65)
    place(b, snap(nsamp(0.02), rng, 3000, 0.002), 0, 0.5)
    place(b, hp(src('roll_%d' % (v + 1), 0, dur * 0.7, 1.4), 600) * ad(nsamp(dur * 0.7), 0.002, 0.08), 0, 0.5)
    place(b, hp(src('swing_heavy_%d' % (v + 2), 0, 0.2, 0.9), 900), 0.02, 0.6)
    return finish(verb(b, 0.2, 0.08, rng, 6000), dur, drive=1.5), dur

def _crackle(n, rng, density, tau, lo=1200, hi=9000, power=2.5, gain=1.0, start=0.0):
    ts = poisson_times(int(density), (n / SR) - start, tau, rng) + start
    return bp(grains(n, ts, rng, 0.0006, 0.006, power), lo, hi) * gain

def fire_cast(rng, v):
    dur = [0.85, 0.7, 0.9][v]; n = nsamp(dur); b = buf(dur)
    pk = rng.uniform(0.25, 0.35)
    f = curve(n, [(0, 250), (pk, rng.uniform(1100, 1700)), (1, 500)])
    roar = swept(n, f, rng, width=0.7, lo=80, hi=6000) * hump(n, pk, 3.0)
    place(b, roar, 0, 1.2)
    place(b, thump(nsamp(0.3), 120, 62, 0.04, 0.1, 1.5), dur * pk * 0.7, 0.8)   # ignition whump
    place(b, lp(src('cast_fire', 0.35 + 0.15 * v, dur * 0.9, rng.uniform(1.0, 1.25)), 6000), 0, 0.7)
    place(b, _crackle(n, rng, 140, 0.45, gain=2.2, start=0.03), 0, 1.0)
    siz = hp(white(n, rng), 5500) * (0.5 + 0.5 * np.abs(sosfilt(_bq('low', 40), white(n, rng)) * 12)) * hump(n, 0.55, 3)
    place(b, siz, 0, 0.35)
    place(b, snap(nsamp(0.03), rng, 2500, 0.004), dur * pk * 0.75, 0.4)
    return finish(verb(b, 0.3, 0.1, rng, 5500), dur), dur

def fire_impact(rng, v):
    dur = [0.75, 0.65, 0.8][v]; n = nsamp(dur); b = buf(dur)
    place(b, thump(nsamp(0.5), 115, 44, 0.05, 0.17, 1.9), 0, 0.9)
    nb = nsamp(0.45)
    blast = swept(nb, curve(nb, [(0, 5000), (0.15, 2500), (1, 280)]), rng, width=0.7, lo=80) * ad(nb, 0.001, 0.12)
    place(b, blast, 0, 1.5)
    place(b, snap(nsamp(0.03), rng, 2000, 0.003), 0, 0.8)
    place(b, lp(_hit_body(rng, v, True, 0.35, rng.uniform(0.8, 1.0)), 4500), 0.0, 0.55)
    place(b, _crackle(n, rng, 150, 0.35, gain=1.6, start=0.02), 0, 1.0)
    siz = hp(white(n, rng), 6000) * ad(n, 0.01, 0.3)
    place(b, siz, 0.03, 0.12)
    place(b, lp(src('cast_fire', 0.8, 0.5, 1.0), 2500) * ad(nsamp(0.5), 0.01, 0.15), 0.0, 0.5)
    return finish(verb(b, 0.32, 0.12, rng, 5000), dur, drive=1.6), dur

def frost_cast(rng, v):
    dur = [0.8, 0.7, 0.9][v]; n = nsamp(dur); b = buf(dur)
    base = [1760, 1976, 1568][v]
    notes = [1, 1.25, 1.5, 2.0, 2.5][:4 + (v == 2)]
    for i, r in enumerate(notes):
        place(b, bell(nsamp(0.55), base * r * rng.uniform(0.99, 1.01), rng, GLASS, tau=0.2, shimmer=3), 0.04 + i * 0.075, 0.95 - 0.07 * i)
    f = curve(n, [(0, 4000), (0.6, 11000), (1, 8000)])
    place(b, swept(n, f, rng, width=0.6, lo=800) * hump(n, 0.5, 3.5), 0, 0.3)
    place(b, lp(swept(n, curve(n, [(0, 300), (0.4, 700), (1, 350)]), rng, width=0.8) * hump(n, 0.4, 3), 2500), 0, 0.9)
    sp = poisson_times(50, dur * 0.9, 0.5, rng)
    place(b, pings(nsamp(dur + 0.4), sp, rng.uniform(4500, 11000, 50), rng.uniform(0.006, 0.03, 50), rng.uniform(0.05, 0.3, 50)), 0, 0.45)
    place(b, hp(src('cast_frost', 0.5 + 0.2 * v, dur * 0.8, 1.15), 2500) * ad(nsamp(dur * 0.8), 0.15, 0.4), 0, 0.2)
    place(b, snap(nsamp(0.02), rng, 6000, 0.0015), 0.03, 0.3)
    return finish(verb(b, 0.45, 0.25, rng, 7000, bright_decay=0.6), dur, drive=1.2), dur

def frost_shatter(rng, v):
    dur = [0.7, 0.55, 0.8][v]; n = nsamp(dur); b = buf(dur)
    place(b, snap(nsamp(0.04), rng, 3500, 0.004), 0, 1.3)
    place(b, thump(nsamp(0.3), 125, 62, 0.035, 0.09, 1.7), 0, 0.7)
    place(b, hp(_hit_body(rng, v, False, 0.3, rng.uniform(1.4, 1.8)), 2500) * ad(nsamp(0.3), 0.001, 0.07), 0, 0.6)
    k = 90
    ts = poisson_times(k, dur * 0.85, 0.16, rng) + 0.005
    fr = np.exp(rng.uniform(np.log(1800), np.log(11500), k))
    place(b, pings(nsamp(dur + 0.5), ts, fr, rng.uniform(0.008, 0.07, k) * (4000 / fr) ** 0.4, rng.uniform(0.05, 0.4, k) ** 1.5 * 1.8), 0, 1.0)
    ts2 = poisson_times(60, dur * 0.8, 0.2, rng) + 0.01
    place(b, bp(grains(n, ts2, rng, 0.001, 0.01), 2500, 11000), 0, 0.9)
    place(b, swept(nsamp(0.3), curve(nsamp(0.3), [(0, 9000), (1, 2500)]), rng, width=0.6) * ad(nsamp(0.3), 0.001, 0.05), 0, 0.6)
    return finish(verb(b, 0.3, 0.18, rng, 9500, bright_decay=0.8), dur, drive=1.3), dur

def storm_cast(rng, v):
    dur = [0.85, 0.7, 0.9][v]; n = nsamp(dur); b = buf(dur)
    f = curve(n, [(0, 250), (0.7, rng.uniform(1800, 2600)), (1, 1500)])
    place(b, swept(n, f, rng, width=0.7) * swell(n, 1.6) * ad(n, 0.05, 5.0), 0, 1.0)
    th = lp(src('thunder', 3.0 + 1.3 * v, dur, 0.9), 450, 2)
    place(b, th * (0.3 + 0.7 * swell(len(th), 1.4)), 0, 1.5)
    place(b, lp(src('cast_storm', 0.1, dur * 0.95, 1.1), 7000), 0, 0.6)
    ts = np.sort(np.concatenate([poisson_times(60, dur, None, rng) * 0.7 + dur * 0.3, poisson_times(35, dur * 0.3, None, rng)]))
    cr = grains(n, ts, rng, 0.0005, 0.004, 1.6) * (0.2 + 0.8 * swell(n, 1.5))
    place(b, bp(cr, 1500, 10000), 0, 2.2)
    zap_t = rng.uniform(0.45, 0.65) * dur
    z = swept(nsamp(0.12), curve(nsamp(0.12), [(0, 7000), (1, 1500)]), rng, width=0.5) * ad(nsamp(0.12), 0.0005, 0.03)
    place(b, z, zap_t, 0.9)
    place(b, thump(nsamp(0.3), 90, 50, 0.05, 0.1, 1.4), dur * 0.8, 0.6)
    return finish(verb(b, 0.35, 0.12, rng, 6000), dur), dur

def lightning_strike(rng, v):
    dur = [0.85, 0.7, 0.9][v]; n = nsamp(dur); b = buf(dur)
    place(b, snap(nsamp(0.05), rng, 1500, 0.006), 0, 3.0)
    place(b, snap(nsamp(0.02), rng, 6000, 0.001), 0, 1.2)
    # electric buzz: noise AM'd at mains-ish rate with jitter
    L = nsamp(0.22); t = tt(L)
    am = 0.5 + 0.5 * np.sign(np.sin(2 * np.pi * (95 + 25 * v) * t + 3 * np.sin(2 * np.pi * 7 * t))) * 0.6
    buz = bp(white(L, rng), 800, 7000) * am * ad(L, 0.001, 0.06)
    place(b, buz, 0.005, 2.5)
    cr = grains(n, poisson_times(90, 0.5, 0.1, rng), rng, 0.0004, 0.004, 1.5)
    place(b, bp(cr, 1500, 11000), 0, 3.0)
    place(b, thump(nsamp(0.6), 110, 42, 0.06, 0.2, 2.0), 0.01, 0.55)
    th = lp(src('thunder', 0.8 + 2.1 * v, 0.7, 0.8), 600, 2)
    place(b, th * ad(nsamp(0.7), 0.04, 0.25), 0.02, 0.8)
    place(b, swept(nsamp(0.3), curve(nsamp(0.3), [(0, 8000), (1, 600)]), rng, width=0.6) * ad(nsamp(0.3), 0.001, 0.06), 0, 1.8)
    return finish(verb(b, 0.45, 0.16, rng, 5000), dur, drive=1.7), dur

def holy_cast(rng, v):
    dur = [0.9, 0.8, 0.85][v]; n = nsamp(dur); b = buf(dur)
    root = [659.3, 587.3, 698.5][v]
    seq = [1, 1.5, 2, 3, 4][:4 + (v == 0)]
    for i, r in enumerate(seq):
        place(b, bell(nsamp(0.8), root * r, rng, BAR, tau=0.7, att=0.008, shimmer=1.5), 0.02 + i * 0.09, 0.9 - 0.07 * i)
    # soft choir-ish pad from formant-filtered noise swell
    pad = np.zeros(n); w = white(n, rng)
    for fc, a in ((700, 1.0), (1200, 0.6), (2800, 0.3)):
        pad += bp(w, fc * 0.9, fc * 1.1, 2) * a
    place(b, pad * hump(n, 0.5, 3.0) * 0.8, 0, 1.2)
    place(b, swept(n, curve(n, [(0, 3000), (0.6, 9500), (1, 6000)]), rng, width=0.5, lo=1500) * hump(n, 0.45, 4.0), 0, 0.2)
    sp = poisson_times(45, dur, None, rng)
    place(b, pings(nsamp(dur + 0.5), sp, root * np.array([4, 6, 8]).take(rng.integers(0, 3, 45)) * rng.uniform(0.995, 1.005, 45),
                   rng.uniform(0.05, 0.25, 45), rng.uniform(0.03, 0.14, 45)), 0, 0.5)
    place(b, lp(src('cast_holy', 0.0, dur, 1.0), 3500) * hump(nsamp(dur), 0.45, 3), 0, 0.5)
    return finish(verb(b, 0.55, 0.3, rng, 8000, bright_decay=0.7), dur, drive=1.2), dur

def holy_impact(rng, v):
    dur = [0.8, 0.65, 0.9][v]; n = nsamp(dur); b = buf(dur)
    root = [784, 880, 698.5][v]
    place(b, thump(nsamp(0.4), 100, 55, 0.04, 0.12, 1.6), 0, 0.5)
    place(b, snap(nsamp(0.02), rng, 4000, 0.002), 0, 0.7)
    place(b, bell(nsamp(0.8), root, rng, BAR, tau=0.9, att=0.001, shimmer=1.8), 0, 1.0)
    place(b, bell(nsamp(0.6), root * 1.5, rng, BAR, tau=0.5, shimmer=1.2), 0.04, 0.55)
    place(b, bell(nsamp(0.6), root * 2, rng, GLASS, tau=0.5, shimmer=1.2), 0.08, 0.45)
    nb = nsamp(0.3)
    place(b, swept(nb, curve(nb, [(0, 1500), (0.4, 9000), (1, 5000)]), rng, width=0.5, lo=800) * ad(nb, 0.01, 0.07), 0, 0.8)
    place(b, lp(_hit_body(rng, v, True, 0.3, 1.0), 3500), 0, 0.5)
    sp = poisson_times(40, dur * 0.8, 0.3, rng)
    place(b, pings(nsamp(dur + 0.5), sp, root * rng.choice([4, 6, 8, 10], 40), rng.uniform(0.05, 0.25, 40), rng.uniform(0.03, 0.12, 40)), 0, 0.6)
    return finish(verb(b, 0.5, 0.26, rng, 8000, bright_decay=0.7), dur, drive=1.3), dur

def _whisper(n, rng, f_start, f_end, flutter=9.0):
    """Breathy whisper: noise through gliding formants with random AM flutter."""
    w = white(n, rng); out = np.zeros(n)
    for i, (fa, fb, a) in enumerate(((520, 380, 1.0), (1500, 900, 0.7), (2600, 2200, 0.35))):
        fa, fb = fa * f_start, fb * f_end
        # glide by crossfading two bandpasses
        A = bp(w, fa * 0.85, fa * 1.15, 2); B = bp(w, fb * 0.85, fb * 1.15, 2)
        x = np.linspace(0, 1, n); out += (A * (1 - x) + B * x) * a
    am = 0.55 + 0.45 * lp(white(n, rng), flutter, 2) / (np.std(lp(white(n, rng), flutter, 2)) + 1e-9) * 0.5
    return out * np.clip(am, 0.1, 1.5)

def shadow_cast(rng, v):
    dur = [0.9, 0.8, 0.85][v]; n = nsamp(dur); b = buf(dur)
    wh = _whisper(n, rng, 1.0, rng.uniform(0.7, 0.9)) * hump(n, 0.5, 3.5)
    place(b, wh, 0, 6.0)
    wail = lp(src('wraith_wail_%d' % (v + 1), 0.2 + 0.2 * v, dur, rng.uniform(0.55, 0.7)), 1600)
    place(b, wail * hump(len(wail), 0.5, 3.0), 0, 2.0)
    place(b, lp(src('cast_shadow', 0.4, dur, 0.8), 3000) * hump(nsamp(dur), 0.5, 3.0), 0, 1.2)
    fd = curve(n, [(0, 50), (0.5, 64), (1, 46)])
    place(b, glide(fd, (1, 0.5, 0.25)) * hump(n, 0.45, 3.0), 0, 0.3)
    rv = swept(n, curve(n, [(0, 600), (0.5, 4000), (1, 8000)]), rng, width=0.6) * swell(n, 2.5) * np.linspace(1, 0.1, n)
    place(b, rv, 0, 0.8)
    place(b, thump(nsamp(0.3), 70, 40, 0.05, 0.1, 1.3), dur * 0.62, 0.5)
    return finish(verb(b, 0.6, 0.3, rng, 3500, bright_decay=0.5), dur, drive=1.15), dur

def shadow_impact(rng, v):
    dur = [0.75, 0.6, 0.8][v]; n = nsamp(dur); b = buf(dur)
    pre = 0.1
    nb = nsamp(pre)
    place(b, swept(nb, curve(nb, [(0, 400), (1, 3500)]), rng, width=0.6) * swell(nb, 2.0), 0, 0.9)  # inhale
    t0 = pre
    place(b, thump(nsamp(0.6), 85, 36, 0.06, 0.22, 2.0), t0, 0.6)
    place(b, snap(nsamp(0.03), rng, 900, 0.004), t0, 0.6)
    place(b, lp(_hit_body(rng, v, True, 0.35, rng.uniform(0.6, 0.75)), 2200), t0, 1.4)
    place(b, lp(white(nsamp(0.4), rng), 700, 3) * ad(nsamp(0.4), 0.002, 0.1), t0, 1.0)
    wh = _whisper(nsamp(dur - t0), rng, 1.0, 0.8) * ad(nsamp(dur - t0), 0.03, 0.25)
    place(b, wh, t0, 9.0)
    place(b, lp(src('wraith_wail_%d' % (v + 2), 0.5, 0.6, rng.uniform(0.5, 0.6)), 1500) * ad(nsamp(0.6), 0.03, 0.25), t0, 1.6)
    place(b, hp(grains(nsamp(0.5), poisson_times(30, 0.4, 0.15, rng), rng, 0.002, 0.01), 1200), t0, 0.4)
    return finish(verb(b, 0.55, 0.3, rng, 3200, bright_decay=0.5), dur, drive=1.4), dur

def nature_cast(rng, v):
    dur = [0.8, 0.7, 0.9][v]; n = nsamp(dur); b = buf(dur)
    # leaf rustle: dense small grains in a band, swelling
    ts = poisson_times(380, dur, None, rng)
    leaf = bp(grains(n, ts, rng, 0.0015, 0.008, 1.2), 2500, 8500) * hump(n, 0.5, 3.0)
    place(b, leaf, 0, 2.2)
    # creaking wood / vines: resonant sweeps
    for i in range(2):
        L = nsamp(0.4); f0 = rng.uniform(250, 450) * (i + 1)
        creak = swept(L, curve(L, [(0, f0), (1, f0 * rng.uniform(1.4, 2.0))]), rng, width=0.25, q=0.3) * ad(L, 0.04, 0.12)
        place(b, creak, 0.05 + 0.2 * i, 0.9)
    wind = swept(n, curve(n, [(0, 400), (0.5, 1500), (1, 600)]), rng, width=0.8) * hump(n, 0.45, 3.0)
    place(b, wind, 0, 0.7)
    place(b, thump(nsamp(0.3), 150, 78, 0.04, 0.09, 1.4), 0.02, 0.7)  # earthy knock
    for i, r in enumerate([1, 1.5, 2.25, 3][:3 + (v == 2)]):
        f = [392, 440, 349][v] * r
        place(b, bell(nsamp(0.4), f, rng, MARIMBA, tau=0.16, shimmer=0.3), 0.1 + i * 0.1, 0.55)
    place(b, lp(src('cast_2', 0.5, dur * 0.9, 1.0), 4000) * hump(nsamp(dur * 0.9), 0.5, 3), 0, 0.35)
    return finish(verb(b, 0.35, 0.16, rng, 6000), dur, drive=1.2), dur

def buff_up(rng, v):
    dur = [0.7, 0.6, 0.8][v]; n = nsamp(dur); b = buf(dur)
    root = [523.3, 587.3, 493.9][v]
    for i, r in enumerate([1, 1.5, 2, 3]):
        place(b, bell(nsamp(0.5), root * r, rng, BAR, tau=0.4, att=0.003, shimmer=2.0), 0.05 + i * 0.08, 0.6)
    f = curve(n, [(0, 400), (0.7, 7500), (1, 9000)])
    place(b, swept(n, f, rng, width=0.5) * swell(n, 1.4) * ad(n, 0.02, 3.0), 0, 0.9)
    fh = curve(n, [(0, 110), (0.7, 330), (1, 360)])
    hum = glide(fh, (1, 0.5, 0.35, 0.2)) * (0.6 + 0.4 * np.sin(2 * np.pi * 14 * tt(n)))
    place(b, lp(hum, 3000) * swell(n, 1.6) * ad(n, 0.01, 2.5), 0, 0.5)
    place(b, thump(nsamp(0.25), 100, 70, 0.04, 0.09, 1.4), dur * 0.62, 0.7)
    sp = poisson_times(40, dur * 0.7, None, rng) + dur * 0.3
    place(b, pings(nsamp(dur + 0.5), sp, rng.uniform(3500, 9000, 40), rng.uniform(0.02, 0.08, 40), rng.uniform(0.05, 0.25, 40)), 0, 0.6)
    return finish(verb(b, 0.35, 0.2, rng, 8000), dur, drive=1.2), dur

def heal_glow(rng, v):
    dur = [0.9, 0.8, 0.85][v]; n = nsamp(dur); b = buf(dur)
    root = [523.3, 440, 587.3][v]
    for i, r in enumerate([1, 1.25, 1.5, 2][:3 + (v != 1)]):
        w = bell(nsamp(0.8), root * r, rng, [1, 2.0, 3.0, 4.2], tau=0.55, att=0.07, shimmer=0.9, amps=[1, 0.35, 0.15, 0.06])
        place(b, lp(w, 4500), 0.03 + i * 0.12, 0.55 - 0.05 * i)
    pad = np.zeros(n); w0 = white(n, rng)
    for fc, a in ((450, 1.0), (900, 0.5), (1800, 0.2)):
        pad += bp(w0, fc * 0.92, fc * 1.08, 2) * a
    place(b, pad * hump(n, 0.55, 3.0), 0, 1.0)
    place(b, swept(n, curve(n, [(0, 2500), (1, 8000)]), rng, width=0.5, lo=1000) * hump(n, 0.6, 3.0), 0, 0.35)
    sp = poisson_times(35, dur, None, rng)
    place(b, pings(nsamp(dur + 0.5), sp, root * rng.choice([3, 4, 6, 8], 35), rng.uniform(0.05, 0.2, 35), rng.uniform(0.03, 0.12, 35)), 0, 0.6)
    place(b, lp(src('cast_holy', 0.3, dur, 0.85), 3500) * hump(nsamp(dur), 0.5, 3), 0, 0.4)
    return finish(verb(b, 0.6, 0.32, rng, 6500, bright_decay=0.7), dur, drive=1.1, fade_in=0.004, taper=0.2), dur

def summon_rise(rng, v):
    dur = [0.9, 0.85, 0.9][v]; n = nsamp(dur); b = buf(dur)
    f = curve(n, [(0, 70), (0.8, 600), (1, 800)])
    place(b, swept(n, f, rng, width=0.7, lo=40) * swell(n, 1.8), 0, 1.3)
    fd = curve(n, [(0, 38), (0.75, 85), (1, 85)])
    place(b, glide(fd, (1, 0.5, 0.3)) * swell(n, 2.0), 0, 0.8)
    wl = lp(src('wraith_wail_%d' % (v + 1), 0.8 + 0.3 * v, dur * 0.8, rng.uniform(0.6, 0.8)), 1800)
    place(b, wl * swell(len(wl), 1.8), 0.05, 1.6)
    ts = poisson_times(70, dur * 0.7, None, rng) * 1.0
    dg = grains(n, ts, rng, 0.004, 0.025, 1.5, hp_diff=False) * (0.2 + swell(n, 1.3))
    place(b, bp(dg, 120, 2500), 0, 1.0)
    place(b, swept(n, curve(n, [(0, 300), (0.78, 6000), (1, 6000)]), rng, width=0.6) * swell(n, 2.2) * (np.linspace(0, 1, n) < 0.78), 0, 0.9)
    tp = dur * 0.78
    place(b, thump(nsamp(0.4), 100, 38, 0.06, 0.15, 1.9), tp, 1.2)
    place(b, snap(nsamp(0.03), rng, 1500, 0.004), tp, 0.7)
    nb = nsamp(0.2)
    place(b, swept(nb, curve(nb, [(0, 6000), (1, 800)]), rng, width=0.6) * ad(nb, 0.001, 0.05), tp, 0.7)
    return finish(verb(b, 0.4, 0.2, rng, 3800, bright_decay=0.5), dur, drive=1.5), dur

def trap_set(rng, v):
    dur = [0.5, 0.45, 0.55][v]; n = nsamp(dur); b = buf(dur)
    clicks = [0.0, 0.07 + 0.01 * v, 0.17][:3]
    for i, c in enumerate(clicks):
        s = hp(src('hit_metal_%d' % ((v + i) % 3 + 1), 0.0, 0.06, rng.uniform(1.6, 2.4)), 1500)
        place(b, s * ad(len(s), 0.0005, 0.02), c, 1.3 - 0.2 * i)
        place(b, snap(nsamp(0.012), rng, 3500, 0.0015), c, 0.8)
    # chain / metal rattle
    ts = poisson_times(26, 0.28, 0.12, rng) + 0.1
    ch = bp(grains(n, ts, rng, 0.002, 0.012, 1.4), 1800, 7500)
    place(b, ch, 0, 1.6)
    place(b, bp(src('equip_metal_%d' % (v + 1), 0.0, 0.3, 1.2), 1500, 9000) * ad(nsamp(0.3), 0.003, 0.08), 0.08, 1.3)
    # wood/dirt thunk to bed it
    st = src('step_wood_%d' % (v + 1), 0, 0.2, 0.8)
    place(b, lp(st, 2200), 0.26, 0.9)
    place(b, thump(nsamp(0.2), 130, 65, 0.03, 0.07, 1.4), 0.26, 0.3)
    place(b, lp(white(nsamp(0.12), rng), 900) * ad(nsamp(0.12), 0.002, 0.03), 0.26, 0.4)
    return finish(verb(b, 0.15, 0.08, rng, 6000), dur, drive=1.4), dur

def arrow_volley(rng, v):
    dur = [0.9, 0.85, 0.9][v]; n = nsamp(dur); b = buf(dur)
    k = 6 + v
    for i in range(k):
        t0 = rng.uniform(0, 0.2)
        s = src('bow_release_%d' % (rng.integers(1, 4)), 0.0, 0.3, rng.uniform(0.9, 1.25))
        place(b, s, t0, rng.uniform(0.35, 0.7))
    place(b, thump(nsamp(0.2), 120, 70, 0.03, 0.06, 1.2), 0, 0.4)
    # arrows in flight: narrow high swishes falling in pitch
    for i in range(k):
        t0 = rng.uniform(0.12, 0.4); L = nsamp(rng.uniform(0.25, 0.4))
        f0 = rng.uniform(3500, 5500)
        s = swept(L, curve(L, [(0, f0), (0.5, f0 * 0.75), (1, f0 * 0.5)]), rng, width=0.3, q=0.35) * hump(L, 0.35, 4)
        place(b, s, t0, 0.35)
    # landing thuds
    for i in range(k - 1):
        t0 = rng.uniform(0.55, 0.8)
        s = src('arrow_hit_%d' % (rng.integers(1, 4)), 0, 0.25, rng.uniform(0.85, 1.15))
        place(b, s, t0, rng.uniform(0.35, 0.8))
        place(b, thump(nsamp(0.1), 140, 80, 0.02, 0.04, 1.2), t0, 0.15)
    return finish(verb(b, 0.25, 0.1, rng, 6000), dur, drive=1.4), dur

def beam_loop(rng, v):
    """Exactly periodic (every component is built circularly), so it loops with no seam."""
    dur = 1.5; n = nsamp(dur)
    df = 1.0 / dur
    X = np.zeros(n // 2 + 1, complex)
    f = np.arange(len(X)) * df
    mag = np.zeros(len(X))
    # shaped noise body: 150-3500 Hz with gentle tilt
    sel = (f > 120) & (f < 6000)
    mag[sel] = 1.0 / np.sqrt(f[sel]) * (1 + 1.5 * np.exp(-0.5 * ((np.log2(f[sel] / 900)) / 1.0) ** 2))
    X = mag * np.exp(1j * rng.uniform(0, 2 * np.pi, len(X)))
    body = np.fft.irfft(X, n)
    body /= np.std(body)
    t = tt(n)
    # humming core: harmonics of 60 Hz (90 whole cycles in 1.5 s), integer-cycle AM + frequency wobble
    hum = np.zeros(n)
    for h, a in ((1, 1.0), (2, 0.8), (3, 0.5), (4, 0.4), (6, 0.25), (8, 0.15)):
        ph = rng.uniform(0, 6.28)
        hum += a * np.sin(2 * np.pi * 60 * h * t + ph + 0.8 * np.sin(2 * np.pi * 4 * t + h))
    hum = lp(hum, 1800)
    # circular filter helper: run filter on 3 repeats, keep the middle
    def circ(fn, x): return fn(np.tile(x, 3))[n:2 * n]
    shimmer_am = 1 + 0.35 * np.sin(2 * np.pi * 12 * t) + 0.2 * np.sin(2 * np.pi * 23 * t + 1)
    hiss = circ(lambda x: hp(x, 3500), rng.standard_normal(n)) * shimmer_am
    # circular crackle
    ts = rng.uniform(0, dur, 110)
    ck = np.zeros(n)
    for t0 in ts:
        L = int(rng.uniform(0.0006, 0.004) * SR * 6)
        g = np.diff(white(L, rng) * np.exp(-np.arange(L) / (L / 6)), prepend=0) * rng.random() ** 2
        idx = (int(t0 * SR) + np.arange(L)) % n
        ck[idx] += g
    ck = circ(lambda x: bp(x, 1500, 9000), ck)
    sub = np.sin(2 * np.pi * 45 * t + 0.3 * np.sin(2 * np.pi * 2 * t)) * 0.8
    x = body * 0.9 + hum * 0.5 + hiss * 0.18 + ck * 1.6 + sub * 0.45
    # circular reverb-ish thickening
    ir_n = nsamp(0.12); ir = rng.standard_normal(ir_n) * np.exp(-tt(ir_n) / 0.03)
    ir /= np.sqrt(np.sum(ir ** 2)); Y = np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(ir, n), n)
    x = x + 0.4 * Y
    x = sosfilt(_bq('high', 40, 2), np.tile(x, 3))[n:2 * n]
    x = sat(x / np.max(np.abs(x)), 1.3)
    return norm(x, db(PEAK_DB)), dur

def charge_up(rng, v):
    dur = 0.6; n = nsamp(dur); b = buf(dur)
    ex = [2.2, 1.6, 3.0][v]
    x = np.linspace(0, 1, n) ** ex
    f = 150 * (9000 / 150) ** x
    place(b, swept(n, f, rng, width=0.6) * swell(n, 1.5), 0, 1.0)
    ft = 90 * (700 / 90) ** (np.linspace(0, 1, n) ** 1.6)
    tone = glide(ft, (1, 0.5, 0.3, 0.15)) * (0.7 + 0.3 * np.sin(2 * np.pi * (10 + 6 * np.linspace(0, 1, n)) * tt(n) * 1.0))
    place(b, lp(tone, 4000) * swell(n, 1.6), 0, 0.6)
    fs = curve(n, [(0, 40), (1, 130)])
    place(b, glide(fs, (1, 0.5)) * swell(n, 2.0), 0, 0.6)
    ts = poisson_times(80, dur, None, rng)
    ts = dur * (ts / dur) ** 0.45  # density rises toward the end
    place(b, bp(grains(n, ts, rng, 0.0005, 0.004, 1.5) * swell(n, 1.2), 2000, 11000), 0, 1.2)
    place(b, hp(src('cast_%d' % (v + 1), 0.3, dur, 1.0), 800) * swell(nsamp(dur), 2.0), 0, 0.5)
    return finish(verb(b, 0.15, 0.08, rng, 7000), dur, drive=1.3, taper=0.05, fade_out=0.012), dur

def boss_warn(rng, v):
    dur = 0.8; n = nsamp(dur); b = buf(dur)
    pk = [0.62, 0.55, 0.7][v]
    env = hump(n, pk, 4.5)
    f1 = curve(n, [(0, 41), (pk, 52), (1, 44)])
    low = glide(f1, (1, 0.7, 0.4, 0.2)) + 0.6 * glide(f1 * 1.414 * rng.uniform(0.99, 1.01), (1, 0.4))
    place(b, low * env, 0, 0.55)
    # dark brassy bowed metal: filtered detuned saws (low-passed, so not beepy)
    t = tt(n); saw = np.zeros(n)
    for d in (-0.012, 0, 0.012):
        saw += signal_saw(55 * (1 + d) * (1 + 0.01 * np.sin(2 * np.pi * 5 * t)), n)
    place(b, lp(saw, 420 + 500 * v, 2) * env, 0, 0.5)
    ga = lp(src('ghoul_groan_%d' % (v + 1), 0.0, dur, rng.uniform(0.45, 0.55)), 900)
    place(b, ga * env, 0.02, 1.8)
    th = lp(src('thunder', 4.0 + v * 1.1, dur, 0.5), 250, 2)
    place(b, th * env, 0, 1.4)
    place(b, swept(n, curve(n, [(0, 200), (pk, 1500), (1, 300)]), rng, width=0.8) * env, 0, 0.4)
    place(b, thump(nsamp(0.3), 70, 36, 0.05, 0.12, 1.6), dur * pk, 0.7)
    return finish(verb(b, 0.4, 0.2, rng, 2500, bright_decay=0.5), dur, drive=1.3, taper=0.1), dur

def signal_saw(f_t, n):
    ph = np.cumsum(f_t) / SR
    y = np.zeros(n)
    for h in range(1, 14):  # band-limited additive saw
        y += np.sin(2 * np.pi * h * ph) / h * (h * f_t < 0.42 * SR)
    return y

def boss_slam(rng, v):
    dur = [0.9, 0.85, 0.9][v]; n = nsamp(dur); b = buf(dur)
    place(b, thump(nsamp(0.9), 65, rng.uniform(26, 32), 0.09, 0.4, 2.5), 0, 1.0)
    place(b, snap(nsamp(0.05), rng, 1000, 0.006), 0, 1.5)
    place(b, lp(white(nsamp(0.8), rng), 180, 3) * ad(nsamp(0.8), 0.005, 0.28), 0, 1.3)
    th = lp(src('thunder', 1.2 + 1.9 * v, 0.9, 0.5), 280, 2)
    place(b, th * ad(nsamp(0.9), 0.015, 0.35), 0, 0.8)
    place(b, lp(src('hit_metal_%d' % (v + 4), 0.0, 0.6, 0.5), 3500) * ad(nsamp(0.6), 0.002, 0.2), 0.005, 1.6)
    place(b, lp(_hit_body(rng, v, True, 0.4, 0.55), 4000), 0, 1.6)
    place(b, bp(white(nsamp(0.25), rng), 200, 3000) * ad(nsamp(0.25), 0.001, 0.06), 0, 2.0)
    # debris rain
    ts = poisson_times(170, 0.85, 0.3, rng) + 0.05
    deb = grains(nsamp(0.9), ts, rng, 0.003, 0.03, 2.0, hp_diff=False)
    place(b, bp(deb, 200, 4500), 0, 3.2)
    ts2 = poisson_times(50, 0.8, 0.3, rng) + 0.1
    place(b, hp(grains(nsamp(0.9), ts2, rng, 0.001, 0.008, 1.5), 2500), 0, 1.2)
    return finish(verb(b, 0.7, 0.18, rng, 2800, bright_decay=0.45), dur, drive=2.0, lowcut=15, taper=0.2), dur

def chain_finisher(rng, v):
    dur = [0.9, 0.85, 0.9][v]; n = nsamp(dur); b = buf(dur)
    pre = 0.07
    nb = nsamp(pre + 0.05)
    place(b, swept(nb, curve(nb, [(0, 1000), (1, 6500)]), rng, width=0.5) * swell(nb, 1.8), 0, 0.6)
    t0 = pre
    place(b, thump(nsamp(0.6), 125, 44, 0.05, 0.2, 2.0), t0, 0.75)
    place(b, snap(nsamp(0.04), rng, 2500, 0.004), t0, 1.0)
    place(b, lp(_hit_body(rng, v, True, 0.4, rng.uniform(0.8, 0.95)), 6000), t0, 0.9)
    place(b, _hit_body(rng, v, False, 0.4, rng.uniform(0.9, 1.1)) * ad(nsamp(0.4), 0.001, 0.12), t0, 0.5)
    place(b, bp(white(nsamp(0.2), rng), 250, 3000) * ad(nsamp(0.2), 0.001, 0.04), t0, 0.7)
    root = [880, 988, 784][v]
    place(b, bell(nsamp(0.8), root, rng, BAR, tau=0.7, shimmer=2.0), t0, 0.7)
    place(b, bell(nsamp(0.7), root * 1.5, rng, BAR, tau=0.5, shimmer=2.0), t0 + 0.03, 0.4)
    place(b, bell(nsamp(0.7), root * 2.0, rng, GLASS, tau=0.5, shimmer=2.0), t0 + 0.06, 0.4)
    place(b, hp(white(nsamp(0.7), rng), 6500) * ad(nsamp(0.7), 0.004, 0.2), t0, 0.35)  # cymbal-ish shimmer
    nb2 = nsamp(0.5)
    place(b, swept(nb2, curve(nb2, [(0, 3000), (1, 11000)]), rng, width=0.5) * ad(nb2, 0.05, 0.18), t0, 0.5)
    sp = poisson_times(40, 0.65, 0.3, rng)
    place(b, pings(nsamp(dur + 0.5), sp + t0, root * rng.choice([3, 4, 6, 8], 40), rng.uniform(0.04, 0.2, 40), rng.uniform(0.03, 0.12, 40)), 0, 0.7)
    place(b, grains(n, poisson_times(35, 0.4, 0.12, rng) + t0, rng, 0.003, 0.02), 0, 0.18)
    return finish(verb(b, 0.5, 0.22, rng, 8500, bright_decay=0.7), dur, drive=1.6), dur

def counter_parry(rng, v):
    dur = [0.6, 0.55, 0.65][v]; n = nsamp(dur); b = buf(dur)
    t0 = 0.035
    nb = nsamp(0.1)
    place(b, hp(swept(nb, curve(nb, [(0, 2000), (0.7, 6000), (1, 3000)]), rng, width=0.5) * hump(nb, 0.7, 4), 600), 0, 0.7)
    f0 = [1500, 1750, 1320][v]
    place(b, bell(nsamp(0.6), f0, rng, [1, 2.76, 5.40, 8.93, 11.8], tau=0.35, att=0.0006, shimmer=3.0,
                  amps=[1, 0.8, 0.55, 0.35, 0.2]), t0, 0.9)
    place(b, bell(nsamp(0.4), f0 * 0.5, rng, [1, 2.76, 5.4], tau=0.15, att=0.0006, shimmer=1.5), t0, 0.5)
    p = src('parry_%d' % (v + 1), 0.05, 0.4, rng.uniform(1.0, 1.15))
    place(b, hp(p, 900), t0, 0.7)
    s = src('hit_metal_%d' % (v + 1), 0.0, 0.2, rng.uniform(1.2, 1.5))
    place(b, hp(s, 1200) * ad(len(s), 0.0005, 0.06), t0, 0.5)
    place(b, snap(nsamp(0.02), rng, 5000, 0.0015), t0, 1.0)
    place(b, thump(nsamp(0.15), 180, 90, 0.025, 0.05, 1.3), t0, 0.5)
    place(b, hp(grains(nsamp(0.3), poisson_times(18, 0.25, 0.08, rng), rng, 0.0004, 0.003), 3000), t0, 0.7)
    return finish(verb(b, 0.25, 0.12, rng, 9000, bright_decay=0.8), dur, drive=1.4), dur


# name -> (variations, fn)
SOUNDS = {
    'whoosh_light': (3, whoosh_light), 'whoosh_heavy': (3, whoosh_heavy),
    'impact_heavy': (3, impact_heavy), 'impact_magic': (3, impact_magic),
    'slam_earth': (3, slam_earth), 'dash_burst': (3, dash_burst),
    'fire_cast': (3, fire_cast), 'fire_impact': (3, fire_impact),
    'frost_cast': (3, frost_cast), 'frost_shatter': (3, frost_shatter),
    'storm_cast': (3, storm_cast), 'lightning_strike': (3, lightning_strike),
    'holy_cast': (3, holy_cast), 'holy_impact': (3, holy_impact),
    'shadow_cast': (3, shadow_cast), 'shadow_impact': (3, shadow_impact),
    'nature_cast': (3, nature_cast), 'buff_up': (3, buff_up), 'heal_glow': (3, heal_glow),
    'summon_rise': (3, summon_rise), 'trap_set': (3, trap_set), 'arrow_volley': (3, arrow_volley),
    'beam_loop': (1, beam_loop), 'charge_up': (3, charge_up), 'boss_warn': (3, boss_warn),
    'boss_slam': (3, boss_slam), 'chain_finisher': (3, chain_finisher), 'counter_parry': (3, counter_parry),
}


# ----------------------------------------------------------------------------- io
def _encode(x, path):
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
    subprocess.run([FFMPEG, '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-c:a', 'libvorbis', '-q:a', '5', '-ar', str(SR), '-fflags', '+bitexact', '-flags:a', '+bitexact', path], input=pcm, check=True)

def _decoded_peak(path):
    raw = subprocess.run([FFMPEG, '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'],
                         capture_output=True, check=True).stdout
    return np.max(np.abs(np.frombuffer(raw, dtype='<f4')))

def encode(x, path):
    """Vorbis can overshoot on sharp transients; re-encode with less gain until the decoded peak is ~PEAK_DB."""
    g = 1.0
    for _ in range(6):
        _encode(x * g, path)
        pk = _decoded_peak(path)
        if pk <= db(PEAK_DB + 0.4): break
        g *= db(PEAK_DB) / pk
    return 20 * np.log10(pk)

def main(argv):
    out = SFX_DIR; update_manifest = True; names = []
    it = iter(argv)
    for a in it:
        if a == '--out': out = next(it)
        elif a == '--no-manifest': update_manifest = False
        else: names.append(a)
    names = names or list(SOUNDS)
    os.makedirs(out, exist_ok=True)
    made = {}
    for name in names:
        nv, fn = SOUNDS[name]
        files = []
        for v in range(nv):
            x, dur = fn(rng_for(name, v), v)
            fname = '%s_%d.ogg' % (name, v + 1)
            pk = encode(x, os.path.join(out, fname)); files.append(fname)
            print('%-18s %-22s %.2fs decoded peak %.1f dBFS' % (name, fname, len(x) / SR, pk))
        made[name] = files
    if update_manifest:
        mp = os.path.join(out, 'manifest.json')
        m = json.load(open(mp)) if os.path.exists(mp) else {}
        for k, files in made.items():
            if k not in m: m[k] = files          # never rewrite existing entries
        json.dump(m, open(mp, 'w'), indent=1)
        open(mp, 'a').write('\n')

if __name__ == '__main__':
    main(sys.argv[1:])
