# CARILLON v1.1 "Gift & Export" — Microcopy Addendum

**Owner:** Grimmtale · **Date:** 2026-12-25 · **Status:** FROZEN FOR BUILD (0 DERIVED keys)
**Extends:** `docs/MICROCOPY_CARILLON.md` (v1.0, 271 keys, **untouched**). **Voice:** `docs/VOICE_TONE_CARILLON.md`. **Card:** `docs/FEATURE_CARD_CARILLON_V1_1.md`.

## How to use this addendum (Jimmy-4, Jimmy-2, Jimmy-3)

1. **Additive only.** Every key below is new and prefixed `arm.`, `gift.`, `card.`, `wav.` (plus `ctl.share.tip_v11` and `postcard.arm`). No v1.0 key is edited, renamed or removed, so every v1.0 test keeps passing. A script confirmed zero collisions with the 271 v1.0 keys.
2. **One superseded tooltip.** Once Share Sky opens the share panel (instead of copying at once), the v1.0 tip "Copy a link to this exact sky. Nothing is uploaded." is no longer accurate. Use `ctl.share.tip_v11` for that button. `ctl.share.tip` stays in the file, unused.
3. **Wire from §V1_1 (JSON) verbatim.** If a table and the JSON disagree, the JSON wins. Merge it into `src/ui/copy.js` as a second frozen object (`STRINGS_V1_1`) or spread it into `STRINGS`; either way the v1.0 object is not edited.
4. **Tables, ARIA column, tokens and tooltips follow the v1.0 conventions** (`—` no separate accessible name, `=` accessible name is the winner text, any other text is `<id>.aria`; tooltips are key-free, the renderer appends ` (Key)`; never echo user text into a toast or ARIA string).
5. **New tokens** (fill rules in §6): `{degrees}`, `{chars}`, `{max}`. Existing tokens still apply: `{percent}`, `{slug}`, `{title}`.
6. **Zero invented strings.** If a surface needs a word that is not here, mark it `DERIVED` and name Grimmtale.

## Register ruling requested (Declo)

`VOICE_TONE_CARILLON.md` rule 1 rations poetry to the five field notes and the postcard colophon. The greeting card is a third engraved surface, so exactly **two** card strings use that register: `card.eyebrow` and `card.fallback_line`. Everything else in v1.1, including every control, toast and ARIA label, stays plain. If Declo declines, the plain alternatives are the Alt B column of those two rows.

---

## 1. F1 — Second Line (the second meridian arm)

In the UI the arm is **the second line** (the 12 o'clock one is never named). "Meridian", "arm", "echo", "theta" never reach users. The default state is Off.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `arm.toggle.label` | Second Line | Echo Line | Second Chime Line | Second Line |
| `arm.toggle.tip` | Add a second line across the sky. Worlds ring when they cross it. | Worlds ring on a second line, too. | Add a second place where worlds ring | — |
| `arm.toggle.on` | On | Yes | Shown | = |
| `arm.toggle.off` | Off | No | Hidden | = |
| `arm.angle.label` | Angle | Position | Turn | Angle of the second line |
| `arm.angle.tip` | Where the second line sits, measured clockwise from the top | How far round from the top it sits | Turn the second line to a new place | — |
| `arm.angle.180.label` | 180° | locked | locked | 180°, straight across |
| `arm.angle.180.tip` | Straight across from the top | Opposite the top line | Directly opposite | — |
| `arm.angle.120.label` | 120° | locked | locked | 120°, a third of the way round |
| `arm.angle.120.tip` | A third of the way round | A third of a turn from the top | Two lines, a third of a turn apart | — |
| `arm.angle.90.label` | 90° | locked | locked | 90°, a quarter of the way round |
| `arm.angle.90.tip` | A quarter of the way round | A quarter turn from the top | At right angles to the top | — |
| `arm.readout.value` | {degrees}° | {degrees} degrees | At {degrees}° | {degrees} degrees |
| `arm.handle.aria` | Second line angle | Turn the second line | Second line handle | — |
| `arm.handle.tip` | Drag to turn the second line | Turn the second line | Grab and turn | — |
| `arm.handle.valuetext` | {degrees} degrees clockwise from the top | {degrees} degrees from the top | At {degrees} degrees | = |
| `arm.live.on` | Second line on at {degrees} degrees. | Second line added at {degrees} degrees. | Second line on, {degrees} degrees from the top. | = |
| `arm.live.off` | Second line off. | Second line removed. | Second line hidden. | = |
| `arm.live.angle` | Second line at {degrees} degrees. | Moved to {degrees} degrees. | Second line now at {degrees} degrees. | = |
| `arm.live.detent` | Clicked into place at {degrees} degrees. | Second line held at {degrees} degrees. | Second line locked at {degrees} degrees. | = |
| `arm.live.limit` | Second line stops at {degrees} degrees, clear of the top line. | It can’t go closer than {degrees} degrees to the top. | That’s as far as it goes: {degrees} degrees. | = |
| `postcard.arm` | Second line at {degrees}° | Second line set at {degrees}° | Echo line, {degrees}° | — |

Behavior notes (Muse owns layout; Jimmy owns timing):
- The handle is a slider (`role="slider"`, `aria-label` = `arm.handle.aria`, `aria-valuetext` = `arm.handle.valuetext`, `aria-valuemin="15"`, `aria-valuemax="345"`). The three angle stops (`180°`, `120°`, `90°`) are a radiogroup labelled `arm.angle.label`; the stop matching the current angle is checked, none is checked at a custom angle.
- Announce `arm.live.angle` once when a drag ends or a keyboard step lands, never per frame. Use `arm.live.detent` instead when the final angle is a detent (`90°`, `120°`, `180°`, `240°`, `270°`). Use `arm.live.limit` when a drag or key press is clamped at `15°` or `345°`; `{degrees}` is the clamped value.
- `postcard.arm` is an optional colophon line. Render it only if Muse's plate has a slot for it, and only while the second line is on. If not rendered, ignore the key.

## 2. F2 — Share panel & dedication

The Share Sky button opens one small panel (popover on Wide, bottom sheet on Compact) with: dedication field, greeting-card switch, Copy Link, Save Audio (F3), Close. The v1.0 copy-fallback box is reused for plain links; the card link gets its own title.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `ctl.share.tip_v11` | Share this sky as a link or a greeting card. Nothing is uploaded. | Copy a link or make a greeting card. Nothing is uploaded. | Send this sky to someone. Nothing is uploaded. | — |
| `gift.panel.title` | Share this sky | Send this sky | Share Sky | = |
| `gift.close.label` | Close | Done | Back to the sky | Close share panel |
| `gift.dedication.label` | Dedication | Add a dedication | A note to go with it | Dedication, optional, up to {max} characters |
| `gift.dedication.placeholder` | For Marie, Winter Solstice | For someone you love | To whoever opens this | — |
| `gift.dedication.count` | {chars} of {max} | {chars}/{max} | {chars} of {max} used | {chars} of {max} characters used |
| `gift.dedication.hint` | Shown on the greeting card and printed on the postcard. Anyone with the link can read it. | Appears on your postcard and greeting card. Anyone with the link can read it. | Plain text only. It travels inside the link, so anyone with the link can read it. | = |
| `gift.dedication.cleaned` | Line breaks and hidden characters were removed. | We took out line breaks and hidden characters. | Plain text only: extra characters were removed. | = |
| `gift.dedication.limit` | That’s the limit: {max} characters. | {max} characters is the most it can hold. | The dedication is full at {max} characters. | = |
| `gift.card.label` | Send as Greeting Card | Make it a Card | Greeting Card Link | Send as Greeting Card |
| `gift.card.tip` | The link opens on a card with your dedication and a Listen button. | The link opens on a card, then the sky. | It opens on a card first, so sound starts with one tap. | — |
| `gift.card.on` | On | Yes | Card | = |
| `gift.card.off` | Off | No | Plain link | = |
| `gift.copy.label` | Copy Link | Copy Sky Link | Get Link | Copy Link to this sky |
| `gift.copy.card.aria` | Copy Link, opens as a greeting card | Copy Link to this greeting card | Copy Link, the card link | — |
| `gift.copy.tip` | Copy the link to send | Copy this sky’s link | Get a link to share | — |
| `gift.toast.card_copied` | Greeting card link copied. | Card link copied. Paste it anywhere. | Copied. This link opens on a card. | = |
| `gift.fallback.title` | Copy this card link | Your greeting card link | Card link ready to copy | = |
| `gift.fallback.field` | Card link | Link to this card | Link | Card link, selected for copying |

Rules:
- A plain link copied successfully uses the v1.0 `toast.share_copied` (`Sky link copied.`). A card link uses `gift.toast.card_copied`. A blocked copy uses v1.0 `share.fallback.title`, `.body`, `.field`, `.done` for plain links and `gift.fallback.title` + `gift.fallback.field` (with v1.0 `share.fallback.body` and `.done`) for card links.
- The field accepts up to `{max}` characters (code points). Typing past the limit is simply refused; announce `gift.dedication.limit` once, not on every key press. The count shows from the first character.
- When sanitizing removes anything from pasted text (line breaks, zero-width or direction-control characters), show `gift.dedication.cleaned` under the field. It stays until the next edit.
- `gift.dedication.hint` is always visible: it is the honesty line (the dedication travels inside the link). Do not hide it behind a tooltip.
- Never echo the dedication into a toast, ARIA label or live message. It is shown only as the field value, on the card, and on the postcard, always as plain text.

## 3. F2 — Greeting card veil (`?card=1`)

Dialog (`role="dialog"`, `aria-modal="true"`, named by `card.dialog.aria`). Order on the card: wordmark (`app.title`), eyebrow, sky title (the existing `postcard.title.*` rule), dedication or fallback line, Listen button, quiet link, footer.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `card.dialog.aria` | Greeting card. Choose how to open this sky. | A greeting card with a sky inside. | Greeting card from CARILLON | — |
| `card.eyebrow` | A sky, sent to you | Someone sent you a sky | A gift of sound and sky | — |
| `card.fallback_line` | A small sky, wound like a clock. | Worlds turn here. Each one rings as it passes. | Nothing to do but listen. | — |
| `card.dedication.aria` | Dedication | Message from the sender | Note | — |
| `card.listen.label` | Listen & Open Sky | Listen and Open Sky | Open with Sound | Listen & Open Sky, turns the sound on |
| `card.listen.tip` | Turns the sound on and opens the sky | Sound on, sky open | Opens the sky with sound | — |
| `card.silent.label` | Open without sound | Open silently | Skip the sound | = |
| `card.footer` | Plays right here in your browser. Nothing is uploaded. | Everything happens on this page. Nothing is uploaded. | No sign-up, no tracking, nothing uploaded. | — |
| `card.live.opened` | Sky opened. Sound on. | Greeting card opened with sound. | Opened. You can hear the sky now. | = |
| `card.live.opened_silent` | Sky opened. Sound off. | Greeting card opened without sound. | Opened quietly. | = |

Rules:
- `card.dedication.aria` is the accessible name of the dedication block (`role="group"`); the dedication text itself is the content and is read as plain text.
- Show `card.fallback_line` whenever the dedication is empty after sanitizing. Never show both.
- `card.listen.label` unlocks sound and opens the sky; `card.silent.label` opens it without unlocking. The footer is a single quiet line at the card's base, not a link.
- `card.live.opened` / `card.live.opened_silent` replace v1.0 `live.sound_on` for this one gesture (do not announce both). An invalid or rejected `#sky=` on a card link still shows v1.0 `error.link_invalid`, after the card opens.
- `Escape`, `Enter` and `Space` behavior is Muse's call. Whichever action they take, announce the matching `card.live.*` string.

## 4. F3 — Save Audio (16 s WAV)

The plain label is **Save Audio**, matching `Save Postcard`. The file type appears in the tooltip, not the label. (The card's working name "Export Audio" is Alt B.)

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `wav.export.label` | Save Audio | Export Audio | Make Sound File | Save Audio, a 16 second sound file |
| `wav.export.tip` | Save 16 seconds of this sky as a sound file (WAV) | Download 16 seconds of this sky as audio | Keep the sound of this sky as a WAV file | — |
| `wav.rendering.label` | Recording | Making Audio | Saving | Recording audio, this takes a moment |
| `wav.rendering.tip` | Recording 16 seconds. This takes a moment. | Making your audio. This takes a moment. | One moment while the sky is recorded. | — |
| `wav.progress.aria` | Recording audio, {percent} percent done | Audio {percent} percent ready | {percent} percent recorded | = |
| `wav.silent.tip` | Nothing is ringing, so the audio would be silent | No world is ringing right now | Unmute or add a world to hear it | — |
| `wav.toast.saved` | Audio saved: 16 seconds of your sky. | Audio saved. | Saved. 16 seconds of your sky, ready to play. | = |
| `wav.toast.saved_silent` | Audio saved, but nothing was ringing, so it’s silent. | Saved, but it’s silent. No world was ringing. | Silent audio saved. Unmute or add a world and try again. | = |
| `wav.error` | The audio couldn’t be made. Please try again. | Couldn’t save the audio. Try once more. | The audio didn’t save. Please try again. | = |
| `wav.live.start` | Recording audio. This takes a few seconds. | Making your audio file. | Recording started. | = |
| `wav.live.done` | Audio saved. Check your downloads. | Audio file saved. | Saved. | = |
| `wav.filename` | carillon-{slug}-16s.wav | carillon-{slug}.wav | carillon-sky-16s.wav | — |

Rules:
- While recording, the button shows `wav.rendering.label`, is `aria-disabled="true"` plus `aria-busy="true"`, and its tooltip is `wav.rendering.tip`. Announce `wav.live.start` once. Use `wav.progress.aria` only if the renderer reports progress.
- If every world is muted or none is ringing before export, the tooltip is `wav.silent.tip` (the button still works). On finish, show `wav.toast.saved_silent` instead of `wav.toast.saved`. Export is independent of the global `Muted` switch.
- On success: toast (4 s) plus `wav.live.done` in the live region. On failure: `wav.error` as an error toast (8 s, Dismiss) and re-enable the button.
- `{slug}` follows the v1.0 rule (`keplers-chord`, or `sky` for a shared or edited sky).

## 5. Voice and glossary additions

| Say | Never say | Note |
|---|---|---|
| **second line** | meridian arm, Arm B, echo arm, counter-meridian | The top line is never named in the UI; "the top" is enough. |
| **greeting card**, **card** | invitation veil, landing page, interstitial | The page the recipient opens. |
| **dedication** | message, caption, inscription | The sender's line. |
| **Save Audio** | export, render, bounce | Matches `Save Postcard`. The tooltip may say "sound file (WAV)". |
| **recording** | rendering, encoding, processing | What the button does while it works. |

Misreading checks for v1.1:

| Line | Strongest misreading | Resolution |
|---|---|---|
| `gift.dedication.placeholder` | "I must write a name." | Label says optional; placeholder is only an example. |
| `Send as Greeting Card` | "Sends an email or message for me." | The tooltip says "The link opens on a card"; the action is `Copy Link`, never "Send". |
| Dedication field | "Only the recipient sees it." | `gift.dedication.hint` states anyone with the link can read it. |
| `Listen & Open Sky` | "Starts a download or recording." | The ARIA and tooltip say it turns the sound on and opens the sky. |
| `Save Audio` | "Saves what I'm hearing right now." | The tooltip says "16 seconds of this sky". |
| `card.footer` | "Uploaded to someone's server." | States nothing is uploaded; true (zero network). |

## 6. Token fill rules (new tokens)

| Token | Fill rule |
|---|---|
| `{degrees}` | integer degrees clockwise from the top (12 o'clock), `15` to `345`, no decimals |
| `{chars}` | current dedication length in Unicode code points after sanitizing, integer |
| `{max}` | `72` for the dedication |
| `{percent}`, `{slug}`, `{title}` | as in v1.0 §14 |

## V1_1. STRINGS (authoritative JSON, 0 DERIVED)

```json
{
  "arm.toggle.label": "Second Line",
  "arm.toggle.label.aria": "Second Line",
  "arm.toggle.tip": "Add a second line across the sky. Worlds ring when they cross it.",
  "arm.toggle.on": "On",
  "arm.toggle.off": "Off",
  "arm.angle.label": "Angle",
  "arm.angle.label.aria": "Angle of the second line",
  "arm.angle.tip": "Where the second line sits, measured clockwise from the top",
  "arm.angle.180.label": "180°",
  "arm.angle.180.label.aria": "180°, straight across",
  "arm.angle.180.tip": "Straight across from the top",
  "arm.angle.120.label": "120°",
  "arm.angle.120.label.aria": "120°, a third of the way round",
  "arm.angle.120.tip": "A third of the way round",
  "arm.angle.90.label": "90°",
  "arm.angle.90.label.aria": "90°, a quarter of the way round",
  "arm.angle.90.tip": "A quarter of the way round",
  "arm.readout.value": "{degrees}°",
  "arm.readout.value.aria": "{degrees} degrees",
  "arm.handle.aria": "Second line angle",
  "arm.handle.tip": "Drag to turn the second line",
  "arm.handle.valuetext": "{degrees} degrees clockwise from the top",
  "arm.live.on": "Second line on at {degrees} degrees.",
  "arm.live.off": "Second line off.",
  "arm.live.angle": "Second line at {degrees} degrees.",
  "arm.live.detent": "Clicked into place at {degrees} degrees.",
  "arm.live.limit": "Second line stops at {degrees} degrees, clear of the top line.",
  "postcard.arm": "Second line at {degrees}°",
  "ctl.share.tip_v11": "Share this sky as a link or a greeting card. Nothing is uploaded.",
  "gift.panel.title": "Share this sky",
  "gift.close.label": "Close",
  "gift.close.label.aria": "Close share panel",
  "gift.dedication.label": "Dedication",
  "gift.dedication.label.aria": "Dedication, optional, up to {max} characters",
  "gift.dedication.placeholder": "For Marie, Winter Solstice",
  "gift.dedication.count": "{chars} of {max}",
  "gift.dedication.count.aria": "{chars} of {max} characters used",
  "gift.dedication.hint": "Shown on the greeting card and printed on the postcard. Anyone with the link can read it.",
  "gift.dedication.cleaned": "Line breaks and hidden characters were removed.",
  "gift.dedication.limit": "That’s the limit: {max} characters.",
  "gift.card.label": "Send as Greeting Card",
  "gift.card.label.aria": "Send as Greeting Card",
  "gift.card.tip": "The link opens on a card with your dedication and a Listen button.",
  "gift.card.on": "On",
  "gift.card.off": "Off",
  "gift.copy.label": "Copy Link",
  "gift.copy.label.aria": "Copy Link to this sky",
  "gift.copy.card.aria": "Copy Link, opens as a greeting card",
  "gift.copy.tip": "Copy the link to send",
  "gift.toast.card_copied": "Greeting card link copied.",
  "gift.fallback.title": "Copy this card link",
  "gift.fallback.field": "Card link",
  "gift.fallback.field.aria": "Card link, selected for copying",
  "card.dialog.aria": "Greeting card. Choose how to open this sky.",
  "card.eyebrow": "A sky, sent to you",
  "card.fallback_line": "A small sky, wound like a clock.",
  "card.dedication.aria": "Dedication",
  "card.listen.label": "Listen & Open Sky",
  "card.listen.label.aria": "Listen & Open Sky, turns the sound on",
  "card.listen.tip": "Turns the sound on and opens the sky",
  "card.silent.label": "Open without sound",
  "card.footer": "Plays right here in your browser. Nothing is uploaded.",
  "card.live.opened": "Sky opened. Sound on.",
  "card.live.opened_silent": "Sky opened. Sound off.",
  "wav.export.label": "Save Audio",
  "wav.export.label.aria": "Save Audio, a 16 second sound file",
  "wav.export.tip": "Save 16 seconds of this sky as a sound file (WAV)",
  "wav.rendering.label": "Recording",
  "wav.rendering.label.aria": "Recording audio, this takes a moment",
  "wav.rendering.tip": "Recording 16 seconds. This takes a moment.",
  "wav.progress.aria": "Recording audio, {percent} percent done",
  "wav.silent.tip": "Nothing is ringing, so the audio would be silent",
  "wav.toast.saved": "Audio saved: 16 seconds of your sky.",
  "wav.toast.saved_silent": "Audio saved, but nothing was ringing, so it’s silent.",
  "wav.error": "The audio couldn’t be made. Please try again.",
  "wav.live.start": "Recording audio. This takes a few seconds.",
  "wav.live.done": "Audio saved. Check your downloads.",
  "wav.filename": "carillon-{slug}-16s.wav"
}
```

---

## Handoff Packet — Grimmtale → Declo (routes to Jimmy-4, Jimmy-2, Jimmy-3, Cerberus-1/2, Muse-1/2)

- **Decisions made:**
  - **E1 Plain names.** The arm is "Second Line" (never meridian, arm or echo). The three stops show degrees (`180°`, `120°`, `90°`) with plain tips ("Straight across from the top", "A third of the way round", "A quarter of the way round"), because "Opposite, Triad, Quarter" needs thinking about.
  - **E2 Save Audio, not Export Audio.** Matches `Save Postcard`; "sound file (WAV)" lives in the tooltip. "Export Audio" is Alt B.
  - **E3 One honest line on dedications.** `gift.dedication.hint` says anyone with the link can read it. The dedication travels inside the URL, so hiding that would be a misreading.
  - **E4 Share Sky tooltip superseded.** `ctl.share.tip_v11` replaces the v1.0 tip once Share opens a panel. The v1.0 key stays, untouched.
  - **E5 Silent export.** Export still works when nothing rings and says so (`wav.silent.tip`, `wav.toast.saved_silent`). Export ignores the global `Muted` switch.
  - **E6 Card veil.** `card.listen.label` is `Listen & Open Sky` (as briefed); the quiet link is `Open without sound`; a one-line footer states nothing is uploaded.
- **Assumptions:** Share Sky opens a panel holding dedication, card switch, Copy Link and Save Audio (Muse may rearrange; the keys do not depend on layout). Dedication length is counted in code points after sanitizing. `Escape`/`Enter`/`Space` on the card map to the `card.live.*` strings by whichever action they take. `postcard.arm` is optional.
- **Variants provided:** 3 per string (winner + Alt B plainest + Alt C warmest); 63 string rows, 78 JSON keys. Locked geometry values (`180°`, `120°`, `90°`) show `locked`.
- **Localization flags:** English only. `card.fallback_line` ("wound like a clock") and `card.eyebrow` are idiom-sensitive; the `&` in `Listen & Open Sky` should be spelled out in any translation.
- **AI-pattern audit:** Scripted check over all 63 rows (winners, alts and ARIA): zero `!`, zero em or en dashes, zero banned words (meridian, theta, echo arm, unlock, blueprint, AI, tapestry), tokens whitelisted (`{degrees}`, `{chars}`, `{max}`, `{percent}`, `{slug}`, `{title}`), tips ≤ 72 characters, toasts ≤ 80, every `.label` accessible name starts with its visible text. Zero collisions with the 271 v1.0 keys; the v1.0 file is unmodified.
- **Open questions / lessons:**
  1. **Declo:** approve the two-string poetic-register extension for the card veil (`card.eyebrow`, `card.fallback_line`), or swap in Alt B. `VOICE_TONE_CARILLON.md` rule 1 should then gain one line naming the card; I did not edit it (out of this brief's file list).
  2. **Muse-1:** confirm where the angle stops, the card switch and Save Audio sit inside the share panel and Compact More sheet. If a control has no home, tell me and I drop its strings.
  3. **Jimmy-4:** `gift.copy.label` keeps one visible label in both modes; swap the ARIA to `gift.copy.card.aria` when the card switch is on.
  4. **Lesson candidate (Trigger, Scope, Rule, Evidence):** when a feature changes what an existing button does, ship a new tooltip key instead of editing the frozen one, so old tests keep passing and the stale line is visibly retired. Evidence: `ctl.share.tip` → `ctl.share.tip_v11`.
- **Next action + owner:** **Declo** routes §V1_1 (78 keys) to **Jimmy-4** (copy module, share panel, card veil, Save Audio), **Jimmy-2** (`postcard.arm`, dedication on plate), **Jimmy-3** (`wav.*` live strings), and the key list to **Cerberus-1/2** for exact-string checks; **Muse-1** answers the layout question above.
