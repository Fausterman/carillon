# CARILLON — Living Mechanical Sky-Observatory & Acoustic Orrery

Launch worlds into orbit and hear each one chime.

**[Play on Netlify](https://carillon-sky.netlify.app/)** · **[Play on GitHub Pages](https://fausterman.github.io/carillon/)**

CARILLON is a zero-dependency, zero-network interactive astronomical instrument that turns orbital mechanics into tactile, stereo music — combining a custom WebGL2 celestial observatory (with visual-parity Canvas 2D fallback), symplectic Float64 Velocity-Verlet N-body gravity + analytical Keplerian clockwork, and a 100% procedural Web Audio physical-modeling synthesizer.

---

## Play Immediately

- **Live on Netlify (Desktop & iPhone Safari):** [https://carillon-sky.netlify.app/](https://carillon-sky.netlify.app/)
- **Live on GitHub Pages:** [https://fausterman.github.io/carillon/](https://fausterman.github.io/carillon/)
- **Offline Single-File Bundle (Zero Setup):** Open [`dist/carillon.html`](./dist/carillon.html) directly in Chrome or Safari (`~587 KiB`, self-contained classic script bundle, zero external network requests).
- **Local Observatory Server:**
  ```bash
  node serve.mjs
  ```
  Then open `http://127.0.0.1:4173/`.
- **15-Second Vertical Showcase Reel (`1080×1920`, 60 fps):** [`showcase/carillon_reel_1080x1920.mp4`](./showcase/carillon_reel_1080x1920.mp4)

---

## First 60 Seconds with CARILLON

1. **Awaken sound:** Tap or click anywhere in the indigo sky of *Winter Solstice* to awaken Web Audio and hear orbiting worlds chime in C Lydian as they cross the 12 o'clock golden Solstice Meridian.
2. **Sling a world into harmony:** Drag across open sky to see a live predicted Velocity-Verlet trajectory arc and musical note badge, then release. Tap any orbiting world to open the **World Inspector** — switch its voice (`Celesta`, `Harp`, `Brass Bell`, `Glass Bowl`), toggle planetary rings, or snap its orbit to a Kepler harmonic ratio (`1:2`, `2:3`, `3:4`, `4:5`).
3. **Witness the Figure-8 Waltz:** Load preset `3` for an authentic 90°-rotated Chenciner–Montgomery periodic three-body solution weaving an infinity braid through the meridian in a triad.
4. **Flip to Daylight & Save a Postcard:** Switch to **Daylight Atelier** (warm parchment, 16-ray copperplate sun, iron-gall ink), then choose **Save Postcard** to export a framed `1600×1000` engraved astronomical plate PNG.

### Keyboard Shortcuts
- `Space` — Play / Pause
- `1`–`5` — Load presets (*Winter Solstice*, *Kepler's Chord*, *Figure-8 Waltz*, *Binary Hearth*, *Open Sky*)
- `G` — Switch Clockwork ↔ Gravity
- `T` — Switch Midnight ↔ Daylight
- `M` — Sound On / Mute
- `R` — Reverse time
- `A` — Add a world into an open orbital gap
- `C` — Hide / Show controls (Contemplation Mode)
- `E` — Turn Second Line on / off
- `[` / `]` — Turn Second Line by `15°` (`Shift+[` / `Shift+]` for `1°` fine steps)
- `←` / `→` + `Enter` (canvas focused) — Cycle worlds & open Inspector
- `Escape` — Cancel sling or handle drag, close active layer, or exit Contemplation Mode

---

## What's New in v1.1 — Gift & Export

- **Second Line (`E`, `[` / `]`):** Optional rotatable second brass chime line (`15°–345°` clockwise from 12 o'clock, magnetic detents at `90°`, `120°`, `180°`, `240°`, `270°`, `-2 dB` answering velocity) inside the Scale menu (Wide) / More sheet (Compact) plus a direct outer-ring drag handle — rendered across WebGL2, Canvas 2D fallback, and the `1600×1000` Postcard plate while keeping at-rest open-sky space unchanged (`>= 89%`).
- **Playable Greeting Cards & Dedications (`?card=1#sky=...`):** Optional plain-text dedication (up to `72` sanitized Unicode code points, zero `innerHTML`) inside **Share Sky** that engraves onto exported `1600×1000` Postcards and powers shareable **Send as Greeting Card** links with 1-tap **Listen & Open Sky** audio unlock (including iOS Safari). Fully backward-compatible with all v1.0 `#sky=` links.
- **Save Audio (`16s` Stereo WAV):** Deterministic offline 1-tap export (`44.1 kHz`, 16-bit stereo RIFF PCM `.wav`, `50 ms` fade-in + `1.5 s` cosine reverb tail fade-out, `<= 0.98` brick-wall limiter) synthesized from an isolated headless clone of the current sky without interrupting live playback or making network requests.

---

## Architecture & Verification

- **Physics (`src/engine/*`):** Float64 symplectic Velocity-Verlet N-body gravity + Keplerian clockwork + generalized Second Line crossing + hardened `16 KB` URL-hash / JSON blueprint codec.
- **Renderer (`src/render/*`):** GLSL ES `3.00 es` WebGL2 observatory + Canvas 2D fallback + native `1600×1000` engraved Postcard plate exporter.
- **Synthesizer (`src/audio/*`):** Pure-JS Jaffe–Smith Karplus-Strong Harp (`<= 0.46 cents` accuracy), modal Brass Bell, Celesta, Glass Bowl, procedural stereo hall IR reverb, separate orbital drone bus, brick-wall true-peak limiter (`<= 0.98`), and async chunked 16s stereo WAV exporter.
- **Interface (`index.html`, `styles.css`, `src/ui/*`, `src/app.js`):** Zero `innerHTML`, strict CSP, WCAG 2.2 AA contrast across both Midnight Observatory and Daylight Atelier themes, Playable Greeting Card veil, and iOS Safari `playback` AudioSession + safe-area inset support.

```bash
# Run full unit & integration test suite (105 tests, zero external deps)
node --test tests/*.test.mjs

# Rebuild standalone single-file dist/carillon.html
node scripts/bundle.mjs

# Re-render the 15s 1080x1920 vertical showcase reel
node scripts/render_reel.mjs
```
