# CARILLON — Microcopy Pack

**Owner:** Grimmtale · **Date:** 2026-12-24 · **Status:** FROZEN FOR BUILD (Cycle 2 ratified against `UX_SPEC_CARILLON.md` & `DECLO_RULINGS_C2.md` — zero DERIVED leftovers)
**Voice:** `docs/VOICE_TONE_CARILLON.md` · **Quality Bar:** plain words for every control; poetry only in field notes and postcard colophon.

## How to use this pack (Jimmy)

1. **Every user-visible and ARIA string is in section 16 (`STRINGS`, JSON).** Wire it verbatim from there. If the tables below and the JSON ever disagree, the JSON wins and Grimmtale fixes the table.
2. **Zero invented strings.** If a surface needs a word that is not in this pack, do not write it: label it `DERIVED`, list it in your Handoff Packet and name Grimmtale. It stays unfrozen until ratified.
3. **Tables show 3 variants per string.** `★ Winner` is the shipped one. `Alt B` / `Alt C` are the runners-up, kept so alternatives can be swapped in without a new round. Locked names (from the Feature Card) show `locked` in the alts.
4. **ARIA column:** `—` = no separate accessible name (the visible text is the name). `=` = identical to the winner text (use it as `aria-label`/live text). Any other text is the exact `aria-label` and is emitted in JSON as `<id>.aria`.
5. **Tokens** are the only dynamic parts. Allowed tokens: `{n}` `{count}` `{index}` `{note}` `{noteSpoken}` `{shape}` `{scale}` `{title}` `{date}` `{seconds}` `{percent}` `{value}` `{max}` `{ratios}` `{slug}` `{yyyy}` `{mm}` `{dd}`. Fill rules are in section 14.
6. **Tooltips** are the `.tip` strings. The renderer appends the keyboard hint as ` (Key)` from Muse's shortcut map and sets `aria-keyshortcuts`. Never type a key name into a string.
7. **Never echo user input** (link contents, file contents, imported titles) into any string.

---

## 1. App identity & whispers

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `app.title` | CARILLON | Carillon | The Carillon | — |
| `app.document_title` | CARILLON: a sky you can play | CARILLON · A Living Orrery | CARILLON: play the planets | — |
| `app.subtitle` | A sky you can play | Launch worlds. Hear them ring. | A brass observatory that plays music | — |
| `app.meta_description` | Launch worlds into orbit and hear each one chime. A sky you can play, right in your browser. | An orrery you can play. Launch worlds, hear them chime, save the sky as a postcard. | Brass, starlight and music. Launch worlds and hear them ring. | — |
| `app.noscript` | CARILLON needs JavaScript to run. Please turn it on and reload. | This page needs JavaScript to play. Turn it on, then reload. | CARILLON can’t start without JavaScript. Turn it on and reload. | — |
| `whisper.audio_unlock` | Tap or click anywhere to turn the sound on. | Tap or click to wake the sound. | Sound is waiting. Tap or click to begin. | = |
| `whisper.drag_launch` | Drag across the sky and let go to launch a world. | Drag, then let go. A world is born. | Pull across the sky. Let go to launch. | = |
| `whisper.drag_launch_keys` | Or press A to add a world. | Keyboard: press A to add a world. | Prefer keys? Press A to add a world. | = |
| `empty.invitation` | Drag anywhere to place a world. | The sky is empty. Drag to place a world. | Nothing here yet. Drag anywhere to place a world. | = |
| `notice.canvas_fallback` | This device draws a simpler sky. Everything still plays. | Using the simpler sky view. Everything still plays. | Your device is using the simple sky view. Nothing is lost. | = |
| `notice.no_audio` | Sound isn’t available in this browser. The sky still moves. | This browser can’t play sound. The sky still moves. | No sound here, but the sky still moves. | = |

Behavior notes (Muse owns layout and timing):
- `whisper.audio_unlock` shows from first paint until the first gesture unlocks audio. The unlocking click must **not** also launch a world (Argus C1-SB-03).
- `whisper.drag_launch` + `whisper.drag_launch_keys` appear once, after sound unlocks, and disappear permanently after the first launched world. Never show alongside `empty.invitation`.
- `empty.invitation` shows only when zero worlds are orbiting (Open Sky cleared). It is not a toast; it sits in the sky and fades when a world is placed.
- `notice.canvas_fallback` and `notice.no_audio` show once per page load, 6 s, quiet toast style. `notice.no_audio` also serves as the tooltip when the Sound control is `aria-disabled`.

## 2. Landmarks, sheets & canvas (ARIA only)

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `sky.canvas.aria` | The sky. Drag across it to launch a world, or select a world to adjust it. | Interactive sky. Drag to launch a world, select a world to adjust it. | The sky: drag to launch, select a world to adjust. | — |
| `sky.roledescription` | sky | playable sky | interactive sky | — |
| `nav.top.aria` | Sky, sharing, and appearance | Sky, saving, and theme | Sky and observatory controls | — |
| `nav.dock.aria` | Playback and sound | Time, sound and sharing | Bottom controls | — |
| `toast.region.aria` | Messages | Notices | Status messages | — |
| `sheet.more.aria` | More controls | Extra sky and sound controls | Sky and sound options | — |
| `sheet.close.aria` | Close | Close panel | Close controls | — |

## 3. Playback controls

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `ctl.play.label` | Play | Resume | Start | Play |
| `ctl.play.tip` | Start the sky moving | Let time run | Set the worlds in motion | — |
| `ctl.pause.label` | Pause | Hold | Stop | Pause |
| `ctl.pause.tip` | Freeze the sky | Hold time still | Stop time for a moment | — |
| `ctl.speed.label` | Speed | Time Speed | Pace | Speed |
| `ctl.speed.tip` | How fast the sky moves | How quickly time passes | Slow it down or speed it up | — |
| `ctl.speed.0_25.label` | 0.25× | locked | locked | 0.25×, quarter speed |
| `ctl.speed.0_5.label` | 0.5× | locked | locked | 0.5×, half speed |
| `ctl.speed.1.label` | 1× | locked | locked | 1×, normal speed |
| `ctl.speed.2.label` | 2× | locked | locked | 2×, double speed |
| `ctl.speed.4.label` | 4× | locked | locked | 4×, four times speed |
| `ctl.reverse.label` | Reverse | Backwards | Rewind | Reverse time |
| `ctl.reverse.tip` | Run time backwards | Play the sky in reverse | Watch the orbits unwind | — |

`ctl.reverse` is a toggle (`aria-pressed`). `Play`/`Pause` is one button whose label, tip and ARIA swap with state.

## 4. Orbit style (Clockwork / Gravity) & theme

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `ctl.mode.label` | Orbit style | Motion | Physics | Orbit style |
| `ctl.mode.clockwork.label` | Clockwork | locked | locked | Clockwork: orbits repeat exactly |
| `ctl.mode.clockwork.tip` | Orbits repeat exactly, like a music box. | Perfect, repeating orbits. | Orbits keep perfect time forever. | — |
| `ctl.mode.clockwork.tip_unavailable` | This sky needs Gravity to keep its shape. | This sky only moves in Gravity. | Clockwork isn’t available for this sky. | — |
| `ctl.mode.gravity.label` | Gravity | locked | locked | Gravity: worlds pull on each other |
| `ctl.mode.gravity.tip` | Worlds pull on each other. Orbits can drift and merge. | Real gravity. Worlds tug at each other. | Worlds attract, drift and sometimes collide. | — |
| `ctl.theme.label` | Theme | Look | Light | Theme |
| `ctl.theme.midnight.label` | Midnight | locked | locked | Midnight theme |
| `ctl.theme.midnight.tip` | Dark sky, brass light | A deep blue night | Dark and quiet | — |
| `ctl.theme.daylight.label` | Daylight | locked | locked | Daylight theme |
| `ctl.theme.daylight.tip` | Warm paper, sepia ink | A bright, papery day | Light and warm | — |

Both pairs are segmented controls (radio semantics): the active option has `aria-checked="true"` / `aria-pressed="true"`. On *Figure-8 Waltz*, Clockwork is `aria-disabled="true"` and uses `ctl.mode.clockwork.tip_unavailable` (Declo D-3).

## 5. Scale & sound

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `ctl.scale.label` | Scale | Notes | Mood | Scale |
| `ctl.scale.tip` | Which notes your worlds can ring | Which notes the sky plays | Choose the musical mood | — |
| `scale.lydian.label` | C Lydian | locked | locked | C Lydian, bright and open |
| `scale.lydian.hint` | Bright and open | Light and floating | Clear and hopeful | — |
| `scale.dorian.label` | D Dorian | locked | locked | D Dorian, warm and wistful |
| `scale.dorian.hint` | Warm and wistful | Soft and a little sad | Calm and thoughtful | — |
| `scale.pentatonic.label` | G Pentatonic | locked | locked | G Pentatonic, simple and friendly |
| `scale.pentatonic.hint` | Simple and friendly | Easy on the ear | Open, with no wrong notes | — |
| `scale.hirajoshi.label` | Hirajoshi | locked | locked | Hirajoshi, still and dreamy |
| `scale.hirajoshi.hint` | Still and dreamy | Quiet and a little mysterious | Hushed and Japanese-garden calm | — |
| `scale.just.label` | Just Intonation | locked | locked | Just Intonation, pure and bell-like |
| `scale.just.hint` | Pure and bell-like | Perfectly in tune | Clean, ringing intervals | — |
| `ctl.sound.on.label` | Sound On | Sound: On | Sounding | Sound On, activate to mute |
| `ctl.sound.on.tip` | Mute all sound | Silence the sky | Turn the sound off | — |
| `ctl.sound.off.label` | Muted | Sound Off | Silent | Muted, activate to turn the sound on |
| `ctl.sound.off.tip` | Turn the sound on | Let the sky ring again | Hear the sky | — |
| `ctl.volume.label` | Volume | Loudness | Level | Volume |
| `ctl.volume.tip` | How loud the sky sounds | Master volume | Turn the sky up or down | — |
| `ctl.volume.valuetext` | {percent} percent | {percent}% | Volume {percent} percent | = |

Scale ids (`lydian`, `dorian`, `pentatonic`, `hirajoshi`, `just`) are locked. Hints show beside each name in the Scale menu. `Sound On`/`Muted`: before the first gesture, the control reads `Muted` (the audio-unlock whisper explains it).

## 6. Actions

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `ctl.add.label` | Add World | Place World | New World | Add World |
| `ctl.add.tip` | Drop a new world into the sky | Place a world in orbit for you | Add one more world to the sky | — |
| `ctl.add.tip_full` | The sky is full: 24 worlds | No room left: 24 worlds | Remove a world to add another | — |
| `ctl.add.aria_full` | Add World, unavailable: the sky is full | Add World, disabled: 24 worlds in the sky | Add World, no room left | — |
| `ctl.reset.label` | Reset Sky | Start Over | Restore Sky | Reset Sky |
| `ctl.reset.tip` | Put the sky back as it started | Start this sky over | Return to the opening sky | — |
| `ctl.save.label` | Save Postcard | Make Postcard | Download Postcard | Save Postcard |
| `ctl.save.tip` | Download a picture of this sky | Save this sky as a picture | Keep this sky as a postcard | — |
| `ctl.share.label` | Share Sky | Copy Sky Link | Send Sky | Share Sky |
| `ctl.share.tip` | Copy a link to this exact sky. Nothing is uploaded. | Copy a link that opens this exact sky. | Get a link to this sky. Nothing leaves your device. | — |
| `ctl.hide.label` | Hide Controls | Just the Sky | Clear View | Hide Controls |
| `ctl.hide.tip` | Clear the screen so only the sky shows | Hide everything but the sky | Hide the buttons and enjoy the sky | — |
| `ctl.show.label` | Show Controls | Bring Back Controls | Controls | Show Controls |
| `ctl.show.tip` | Bring the controls back | Show the buttons again | Show everything again | — |
| `ctl.preset.label` | Sky | Choose a Sky | Start From | Sky: choose a sky |
| `ctl.preset.tip` | Choose a sky to start from | Pick a ready-made sky | Switch to a different sky | — |
| `ctl.more.label` | More | More Controls | Options | More controls |
| `ctl.more.tip` | Theme, speed, scale, and sharing controls | Open extra sky and sound controls | More controls for sound and sky | — |

`ctl.more.label` emits `ctl.more.label`, `ctl.more.label.aria`, and `ctl.more.tip` (Compact dock 4th slot, matching every `ctl.*` entry).

## 7. The five skies (presets)

Titles are locked canonical names. Notes are ≤ 14 words, plain physics-true images (Grimmtale's only poetic surface besides the postcard). The note shows under the preset name in the Sky menu and doubles as the postcard epigraph while the sky is unedited.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `preset.winter_solstice.title` | Winter Solstice | locked | locked | Winter Solstice |
| `preset.winter_solstice.note` | The year’s longest night, and every world keeping time through it. | The shortest day, rung slowly, with every world keeping time. | Slow worlds circling a low gold sun on the longest night. | — |
| `preset.keplers_chord.title` | Kepler’s Chord | locked | locked | Kepler’s Chord |
| `preset.keplers_chord.note` | Each orbit twice the last. Kepler dreamed in ratios like this. | Three worlds in step, each lap twice as long as the one before. | A 1:2:4 chord, the way Kepler hoped the sky would sound. | — |
| `preset.figure8_waltz.title` | Figure-8 Waltz | locked | locked | Figure-8 Waltz |
| `preset.figure8_waltz.note` | Three equal worlds, one figure-eight, and no one ever leads. | Three equal worlds trace one figure-eight, each following the last. | A three-body dance so balanced it looks like a drawing. | — |
| `preset.binary_hearth.title` | Binary Hearth | locked | locked | Binary Hearth |
| `preset.binary_hearth.note` | Two suns share one fire, and a ringed world circles them both. | Twin suns burn close while a ringed world keeps to the outer dark. | A ringed world, two suns, and one slow, shared warmth. | — |
| `preset.open_sky.title` | Open Sky | locked | locked | Open Sky |
| `preset.open_sky.note` | One quiet star. Everything else is yours to place. | A lone star, a clear sky, and nothing decided yet. | One star. Empty sky. Begin wherever you like. | — |

Preset ids for code: `winter_solstice`, `keplers_chord`, `figure8_waltz`, `binary_hearth`, `open_sky`.

## 8. Launch badge (shown while dragging)

The badge reads `{note} · {shape}` (middle dot with a space either side), e.g. `D4 · Gentle oval`, or `sling.cancel` alone when inside the cancel dead-zone (`< 16 px` mouse / `< 24 px` touch). No eccentricity number is ever shown. Eccentricity `e` thresholds: `e < 0.1` Round; `< 0.4` Gentle; `< 0.7` Long; `< 1` Very long; `≥ 1` or unbound: Flies away; enters `1.35 * R_star`: `sling.shape.plunge`.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `sling.shape.round` | Round orbit | Nearly circular | A circle | = |
| `sling.shape.gentle` | Gentle oval | Slight oval | Soft ellipse | = |
| `sling.shape.long` | Long oval | Stretched oval | Egg-shaped | = |
| `sling.shape.very_long` | Very long oval | Comet-like orbit | Stretched thin | = |
| `sling.shape.escape` | Flies away | Won’t come back | Leaves the sky | = |
| `sling.shape.plunge` | Hits the star | Falls into the star | Meets the star | = |
| `sling.cancel` | Let go to cancel | Release to cancel | Too close, won’t launch | = |
| `sling.badge.aria` | Note {noteSpoken}, {shape} | Launch note {noteSpoken}, {shape} | {noteSpoken}, {shape} | — |

## 9. World Inspector

Heading `World {index}` (1-based, in order of arrival) if the central star is selectable it reads `Star`. All sliders and toggles carry the visible label as the first words of the accessible name.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `inspector.title` | World {index} | This World | Selected World | World {index} inspector |
| `inspector.title_star` | Star | The Star | Central Star | Star inspector |
| `inspector.close.label` | Close | Done | Back to the sky | Close inspector |
| `inspector.mass.label` | Mass | Weight | Heft | Mass |
| `inspector.mass.tip` | How heavy this world is. It matters most in Gravity mode. | How much this world weighs. Heavier worlds pull harder. | Heavier worlds tug harder on their neighbors. | — |
| `inspector.mass.min` | Light | Small | Feather | = |
| `inspector.mass.max` | Heavy | Large | Stone | = |
| `inspector.mass.valuetext` | {value} of {max} | Mass {value} of {max} | {value} out of {max} | = |
| `inspector.voice.label` | Instrument | Voice | Sound | Instrument |
| `inspector.voice.tip` | The sound this world makes when it rings | Which instrument this world plays | How this world rings | — |
| `voice.celesta.label` | Celesta | locked | locked | Celesta, soft and music-box bright |
| `voice.celesta.hint` | Soft and music-box bright | Gentle and glittering | Light and tinkling | — |
| `voice.harp.label` | Harp | locked | locked | Harp, plucked and warm |
| `voice.harp.hint` | Plucked and warm | Round and gentle | Warm strings | — |
| `voice.brass_bell.label` | Brass Bell | locked | locked | Brass Bell, deep and ringing |
| `voice.brass_bell.hint` | Deep and ringing | Rich and resonant | Low and long | — |
| `voice.glass_bowl.label` | Glass Bowl | locked | locked | Glass Bowl, pure and shimmering |
| `voice.glass_bowl.hint` | Pure and shimmering | Clear and singing | Smooth and airy | — |
| `inspector.rings.label` | Rings | Add Rings | Ring System | Rings |
| `inspector.rings.tip` | Give this world rings, or take them away | Show or hide this world’s rings | Toggle the rings around this world | — |
| `inspector.rings.on` | On | Yes | Shown | = |
| `inspector.rings.off` | Off | No | Hidden | = |
| `inspector.tune.label` | Tune Orbit | Match Beat | Lock Rhythm | Tune Orbit |
| `inspector.tune.tip` | Lock this orbit to a beat that lines up with the innermost world | Snap this orbit to a steady beat with the innermost world | Make this world’s chimes line up with the innermost world’s | — |
| `inspector.tune.tip_reference` | Other worlds tune to this one | This is the reference world. Others tune to it. | This world sets the beat for the rest | — |
| `inspector.tune.1_2.label` | 1:2 | locked | locked | 1:2, tune orbit 1 to 2 |
| `inspector.tune.2_3.label` | 2:3 | locked | locked | 2:3, tune orbit 2 to 3 |
| `inspector.tune.3_4.label` | 3:4 | locked | locked | 3:4, tune orbit 3 to 4 |
| `inspector.tune.4_5.label` | 4:5 | locked | locked | 4:5, tune orbit 4 to 5 |
| `inspector.tune.free.label` | Free | None | Untuned | Free, orbit not tuned |
| `inspector.solo.label` | Solo | Only This | Hear Alone | Solo |
| `inspector.solo.tip` | Hear only this world | Silence every other world | Play this world on its own | — |
| `inspector.mute.label` | Mute | Silence | Hush | Mute |
| `inspector.mute.tip` | Silence this world | Make this world quiet | Stop this world from ringing | — |
| `inspector.remove.label` | Remove World | Delete World | Take Away | Remove World |
| `inspector.remove.tip` | Take this world out of the sky | Remove this world for good | Send this world away | — |
| `inspector.period.label` | Period | Lap Time | One Lap | Period |
| `inspector.period.tip` | Time for one full lap | How long one orbit takes | Seconds per lap | — |
| `inspector.period.value` | {seconds} s | {seconds} sec | {seconds}s | {seconds} seconds |
| `inspector.note.label` | Note | Pitch | Rings As | Note |
| `inspector.note.tip` | The note this world rings | The pitch of this world’s chime | Its note in the current scale | — |
| `inspector.note.value` | {note} | Rings {note} | Pitch {note} | {noteSpoken} |
| `solo.chip.label` | Solo On | One World Solo | Soloing | Solo On, only one world is sounding |
| `solo.chip.tip` | Only one world is making sound | Every other world is silent | One world is playing alone | — |
| `solo.chip.clear` | Clear Solo | Hear All | Unsolo | Clear Solo, hear every world again |

`inspector.tune.free` is locked (`Free · 1:2 · 2:3 · 3:4 · 4:5`, Declo D-10). `inspector.tune.tip_reference` shows when Tune Orbit is `aria-disabled="true"` on the innermost world. `inspector.title_star` is retained in JSON for future compatibility (central stars are non-selectable in v1, Declo R4). The Solo chip (`solo.chip.*`) shows whenever the inspector is closed and at least one world is soloed (Argus C1-SF-07). Per-world solo/mute state uses native `aria-pressed` semantics.

## 10. Messages (toasts, errors, live announcements)

Visible toasts also feed the polite live region (`role="status"`); errors use `role="alert"`. Dwell: status 4 s, with action 8 s, errors 8 s with `toast.dismiss` button.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `toast.dismiss.label` | Dismiss | Close | Got it | Dismiss message |
| `toast.undo.label` | Undo | Put it back | Restore | Undo |
| `toast.sky_full` | Sky full. 24 worlds is the limit. | The sky holds 24 worlds at most. | Sky full: 24 worlds. | = |
| `toast.share_copied` | Sky link copied. | Link copied. Paste it anywhere. | Copied. Send it to a friend. | = |
| `share.fallback.title` | Copy this link | Your sky link | Link ready to copy | = |
| `share.fallback.body` | Copying isn’t allowed here. Select the link below and copy it yourself. | This page can’t copy for you. Select the link and copy it by hand. | Your browser blocked copying. Select the link below and copy it. | = |
| `share.fallback.field` | Sky link | Link to this sky | Link | Sky link, selected for copying |
| `share.fallback.done` | Done | Close | Finished | Close link box |
| `toast.postcard_saved` | Postcard saved. | Postcard saved to your downloads. | Saved. Your postcard is ready. | = |
| `toast.postcard_failed` | The postcard couldn’t be made. Please try again. | Couldn’t save the postcard. Try once more. | The postcard didn’t save. Please try again. | = |
| `error.link_invalid` | That sky link couldn’t be opened. Here’s Winter Solstice instead. | This link doesn’t open a sky, so Winter Solstice is showing. | Link not recognized. Showing Winter Solstice. | = |
| `error.sky_file_invalid` | That file isn’t a CARILLON sky, so nothing changed. | Couldn’t read that file as a sky. Nothing changed. | This isn’t a sky file. Your sky is untouched. | = |
| `error.sky_too_big` | That sky has more than 24 worlds, so it can’t be opened. | Too many worlds in that sky. The limit is 24. | That sky is too crowded to open. The limit is 24 worlds. | = |
| `toast.world_removed` | World removed. | Removed. | The world is gone. | = |
| `toast.worlds_merged` | Two worlds merged into one. | Two worlds met and became one. | A collision. Two worlds are now one. | = |
| `toast.world_escaped` | A world flew too far away and was removed. | A world left the sky and was removed. | One world drifted out of reach and was removed. | = |
| `toast.reset_done` | Sky reset to {title}. | {title} is back as it started. | Back to the start of {title}. | = |
| `toast.preset_loaded` | {title} loaded. | Now showing {title}. | Switched to {title}. | = |
| `toast.sky_file_loaded` | Sky opened. | Sky loaded. | Your sky is ready. | = |

Rules:
- Show `toast.reset_done`, `toast.preset_loaded`, and `toast.sky_file_loaded` with an `Undo` action **only when the sky had been changed** since it loaded (Argus C1-SB-04, `UX_SPEC §7.5`); `toast.world_removed` always offers `Undo`. Untouched skies get no Undo.
- `error.link_invalid` fires for a bad `#sky=` hash (always falls back to Winter Solstice). `error.sky_file_invalid` fires for a rejected file or pasted sky data (nothing changes). `error.sky_too_big` replaces either when the only fault is more than 24 worlds.
- `toast.world_escaped` fires when an unbound world exceeds `3 * worldExtent` and is pruned (Declo D-4).

## 11. Sky import, file drop & Postcard preview

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `ctl.import.label` | Load Sky File | Open Sky File | Import Sky | Load Sky File |
| `ctl.import.tip` | Open a CARILLON sky file | Load a sky you were sent as a file | Bring a saved sky back | — |
| `drop.overlay` | Drop a sky file to open it | Drop sky file here | Let go to open this sky file | = |
| `postcard.preview.title` | Your postcard | Postcard preview | Here’s your postcard | Postcard preview |
| `postcard.preview.download` | Download | Save | Download Postcard | Download postcard |
| `postcard.preview.close` | Close | Back | Not now | Close preview |
| `postcard.preview.alt` | Postcard of {title}, tuned in {scale} | Your sky, {title}, in {scale} | Preview of {title} in {scale} | = |

## 12. Postcard plate (1600×1000 colophon)

Four lines on the plate, in this order, under the engraved sky: **title, tuning, date, signature.** An epigraph (the field note) sits under the title only when the sky is an unedited preset. The ratio line is optional (see note).

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `postcard.title.preset` | {title} | {title}, as found | {title}, Original | — |
| `postcard.title.edited` | {title}, Revisited | {title}, Reimagined | Your {title} | — |
| `postcard.title.shared_many` | A Sky of {n} Worlds | Sky of {n} Worlds | {n} Worlds, One Sky | — |
| `postcard.title.shared_one` | A Sky of One World | One World, One Sky | A Single World | — |
| `postcard.title.shared_none` | An Empty Sky | A Quiet Sky | Sky at Rest | — |
| `postcard.tuning` | Tuned in {scale} | Tuning: {scale} | Set to {scale} | — |
| `postcard.ratios` | Orbits in ratio {ratios} | Ratio {ratios} | Keeping time {ratios} | — |
| `postcard.date` | Struck on {date} | Drawn on {date} | Dated {date} | — |
| `postcard.signature` | Composed in CARILLON | Made in CARILLON | CARILLON, a living orrery | — |
| `postcard.filename` | carillon-{slug}-{yyyy}-{mm}-{dd}.png | carillon-{slug}.png | carillon-sky-{yyyy}{mm}{dd}.png | — |

Title choice: the title is `postcard.title.preset` for an untouched preset; `postcard.title.edited` after any change from a preset; `postcard.title.shared_*` for a sky opened from a link/file with no preset id (use `{n}` = world count, excluding the central star). The epigraph is `preset.<id>.note`. `postcard.ratios` renders only if every body is snapped to a ratio and the measured width is `≤ 520 px` (`UX_SPEC §13.2`); otherwise omit the line. `{ratios}` joins with a spaced colon, e.g. `1 : 2 : 4`. `{slug}`: lowercase title, apostrophes dropped, spaces to hyphens (`keplers-chord`, `figure-8-waltz`), or `sky` for shared skies.

## 13. Live announcements (screen-reader only, `aria-live="polite"`)

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `live.world_added` | World added. Note {noteSpoken}. {count} in the sky. | Added a world on {noteSpoken}. {count} in the sky. | New world, {noteSpoken}. {count} in total. | = |
| `live.world_selected` | World {index}. Note {noteSpoken}. | Selected World {index}, {noteSpoken}. | World {index}, {noteSpoken}. | = |
| `live.world_removed` | World removed. {count} left in the sky. | Removed. {count} remain. | One world gone. {count} left. | = |
| `live.sky_restored` | Sky restored. | Previous sky restored. | Undone. Sky restored. | = |
| `live.mode_clockwork` | Clockwork. Orbits repeat exactly. | Clockwork on. | Orbit style: Clockwork. | = |
| `live.mode_gravity` | Gravity. Worlds pull on each other. | Gravity on. | Orbit style: Gravity. | = |
| `live.theme_midnight` | Midnight theme. | Switched to Midnight. | Midnight. | = |
| `live.theme_daylight` | Daylight theme. | Switched to Daylight. | Daylight. | = |
| `live.sound_on` | Sound on. | Sound is on. | Sound enabled. | = |
| `live.sound_off` | Sound muted. | Sound is off. | Muted. | = |
| `live.controls_hidden` | Controls hidden. | Only the sky is showing. | Clear view on. | = |
| `live.controls_shown` | Controls shown. | Controls are back. | Controls on. | = |
| `live.preset_loaded` | {title} loaded. {note} | {title}. {note} | Now showing {title}. {note} | = |
| `live.paused` | Paused. | Sky paused. | Time held still. | = |
| `live.playing` | Playing. | Sky moving. | Time running. | = |
| `live.reversed` | Time running backwards. | Reversed. | Orbits unwinding. | = |
| `live.forward` | Time running forwards. | Forward again. | Orbits moving on. | = |
| `count.worlds.zero` | No worlds | Empty sky | 0 worlds | = |
| `count.worlds.one` | 1 world | One world | A single world | = |
| `count.worlds.other` | {n} worlds | {n} in the sky | {n} worlds in orbit | = |

In `live.world_added`/`live.world_removed`, `{count}` is the filled `count.worlds.*` string (e.g. `7 worlds`). In `live.preset_loaded`, `{note}` is the field note.

## 14. Token fill rules (so no string is derived)

| Token | Fill rule |
|---|---|
| `{n}` | integer, digits, no grouping |
| `{count}` | filled `count.worlds.*` string |
| `{index}` | 1-based order the world arrived in this sky |
| `{note}` | scientific pitch name with ASCII `#`: `C4`, `D#5`, `A3` |
| `{noteSpoken}` | letter, then ` sharp` if `#`, then a space and the octave: `C sharp 4`, `A 3` |
| `{shape}` | filled `sling.shape.*` string |
| `{scale}` | the scale's `.label` (`C Lydian`, `Just Intonation`, …) |
| `{title}` | preset title from section 7 (or computed `postcard.title.*` for `postcard.preview.alt`), never user-supplied text |
| `{date}` | day without leading zero, English month name, four-digit year: `24 December 2026`; use a fixed month array, not locale formatting |
| `{seconds}` | one decimal place: `4.2` |
| `{percent}` | integer 0 to 100 |
| `{value}`, `{max}` | integers as the slider exposes them (e.g. `40`, `100`) |
| `{ratios}` | whole-number periods joined with ` : `, e.g. `1 : 2 : 4` |
| `{slug}`, `{yyyy}`, `{mm}`, `{dd}` | filename only: see section 12; zero-padded date parts |

## 15. Showcase reel captions (Orpheus, 1080×1920, ~15 s)

Three beats, ≤ 8 words each, plain verbs, phone-legible (large type, safe zones per the Channel Brief). Wordmark `CARILLON` closes the reel and is not a caption.

| ID | ★ Winner | Alt B | Alt C | ARIA |
|---|---|---|---|---|
| `reel.beat1.hook` | Drag. Let go. A world is born. | Drag across the sky. Let go. | One drag. One new world. | — |
| `reel.beat2.payoff` | Every world rings as it crosses. | Hear each world as it passes. | They chime in tune. Always. | — |
| `reel.beat3.close` | Your sky, saved as a postcard. | Keep your sky. Send it on. | Compose a sky. Keep it. | — |

## 16. STRINGS (authoritative JSON, wire verbatim)

```json
{
  "app.title": "CARILLON",
  "app.document_title": "CARILLON: a sky you can play",
  "app.subtitle": "A sky you can play",
  "app.meta_description": "Launch worlds into orbit and hear each one chime. A sky you can play, right in your browser.",
  "app.noscript": "CARILLON needs JavaScript to run. Please turn it on and reload.",
  "whisper.audio_unlock": "Tap or click anywhere to turn the sound on.",
  "whisper.drag_launch": "Drag across the sky and let go to launch a world.",
  "whisper.drag_launch_keys": "Or press A to add a world.",
  "empty.invitation": "Drag anywhere to place a world.",
  "notice.canvas_fallback": "This device draws a simpler sky. Everything still plays.",
  "notice.no_audio": "Sound isn’t available in this browser. The sky still moves.",
  "sky.canvas.aria": "The sky. Drag across it to launch a world, or select a world to adjust it.",
  "sky.roledescription": "sky",
  "nav.top.aria": "Sky, sharing, and appearance",
  "nav.dock.aria": "Playback and sound",
  "toast.region.aria": "Messages",
  "sheet.more.aria": "More controls",
  "sheet.close.aria": "Close",
  "ctl.play.label": "Play",
  "ctl.play.label.aria": "Play",
  "ctl.play.tip": "Start the sky moving",
  "ctl.pause.label": "Pause",
  "ctl.pause.label.aria": "Pause",
  "ctl.pause.tip": "Freeze the sky",
  "ctl.speed.label": "Speed",
  "ctl.speed.label.aria": "Speed",
  "ctl.speed.tip": "How fast the sky moves",
  "ctl.speed.0_25.label": "0.25×",
  "ctl.speed.0_25.label.aria": "0.25×, quarter speed",
  "ctl.speed.0_5.label": "0.5×",
  "ctl.speed.0_5.label.aria": "0.5×, half speed",
  "ctl.speed.1.label": "1×",
  "ctl.speed.1.label.aria": "1×, normal speed",
  "ctl.speed.2.label": "2×",
  "ctl.speed.2.label.aria": "2×, double speed",
  "ctl.speed.4.label": "4×",
  "ctl.speed.4.label.aria": "4×, four times speed",
  "ctl.reverse.label": "Reverse",
  "ctl.reverse.label.aria": "Reverse time",
  "ctl.reverse.tip": "Run time backwards",
  "ctl.mode.label": "Orbit style",
  "ctl.mode.label.aria": "Orbit style",
  "ctl.mode.clockwork.label": "Clockwork",
  "ctl.mode.clockwork.label.aria": "Clockwork: orbits repeat exactly",
  "ctl.mode.clockwork.tip": "Orbits repeat exactly, like a music box.",
  "ctl.mode.clockwork.tip_unavailable": "This sky needs Gravity to keep its shape.",
  "ctl.mode.gravity.label": "Gravity",
  "ctl.mode.gravity.label.aria": "Gravity: worlds pull on each other",
  "ctl.mode.gravity.tip": "Worlds pull on each other. Orbits can drift and merge.",
  "ctl.theme.label": "Theme",
  "ctl.theme.label.aria": "Theme",
  "ctl.theme.midnight.label": "Midnight",
  "ctl.theme.midnight.label.aria": "Midnight theme",
  "ctl.theme.midnight.tip": "Dark sky, brass light",
  "ctl.theme.daylight.label": "Daylight",
  "ctl.theme.daylight.label.aria": "Daylight theme",
  "ctl.theme.daylight.tip": "Warm paper, sepia ink",
  "ctl.scale.label": "Scale",
  "ctl.scale.label.aria": "Scale",
  "ctl.scale.tip": "Which notes your worlds can ring",
  "scale.lydian.label": "C Lydian",
  "scale.lydian.label.aria": "C Lydian, bright and open",
  "scale.lydian.hint": "Bright and open",
  "scale.dorian.label": "D Dorian",
  "scale.dorian.label.aria": "D Dorian, warm and wistful",
  "scale.dorian.hint": "Warm and wistful",
  "scale.pentatonic.label": "G Pentatonic",
  "scale.pentatonic.label.aria": "G Pentatonic, simple and friendly",
  "scale.pentatonic.hint": "Simple and friendly",
  "scale.hirajoshi.label": "Hirajoshi",
  "scale.hirajoshi.label.aria": "Hirajoshi, still and dreamy",
  "scale.hirajoshi.hint": "Still and dreamy",
  "scale.just.label": "Just Intonation",
  "scale.just.label.aria": "Just Intonation, pure and bell-like",
  "scale.just.hint": "Pure and bell-like",
  "ctl.sound.on.label": "Sound On",
  "ctl.sound.on.label.aria": "Sound On, activate to mute",
  "ctl.sound.on.tip": "Mute all sound",
  "ctl.sound.off.label": "Muted",
  "ctl.sound.off.label.aria": "Muted, activate to turn the sound on",
  "ctl.sound.off.tip": "Turn the sound on",
  "ctl.volume.label": "Volume",
  "ctl.volume.label.aria": "Volume",
  "ctl.volume.tip": "How loud the sky sounds",
  "ctl.volume.valuetext": "{percent} percent",
  "ctl.add.label": "Add World",
  "ctl.add.label.aria": "Add World",
  "ctl.add.tip": "Drop a new world into the sky",
  "ctl.add.tip_full": "The sky is full: 24 worlds",
  "ctl.add.aria_full": "Add World, unavailable: the sky is full",
  "ctl.reset.label": "Reset Sky",
  "ctl.reset.label.aria": "Reset Sky",
  "ctl.reset.tip": "Put the sky back as it started",
  "ctl.save.label": "Save Postcard",
  "ctl.save.label.aria": "Save Postcard",
  "ctl.save.tip": "Download a picture of this sky",
  "ctl.share.label": "Share Sky",
  "ctl.share.label.aria": "Share Sky",
  "ctl.share.tip": "Copy a link to this exact sky. Nothing is uploaded.",
  "ctl.hide.label": "Hide Controls",
  "ctl.hide.label.aria": "Hide Controls",
  "ctl.hide.tip": "Clear the screen so only the sky shows",
  "ctl.show.label": "Show Controls",
  "ctl.show.label.aria": "Show Controls",
  "ctl.show.tip": "Bring the controls back",
  "ctl.preset.label": "Sky",
  "ctl.preset.label.aria": "Sky: choose a sky",
  "ctl.preset.tip": "Choose a sky to start from",
  "ctl.more.label": "More",
  "ctl.more.label.aria": "More controls",
  "ctl.more.tip": "Theme, speed, scale, and sharing controls",
  "preset.winter_solstice.title": "Winter Solstice",
  "preset.winter_solstice.title.aria": "Winter Solstice",
  "preset.winter_solstice.note": "The year’s longest night, and every world keeping time through it.",
  "preset.keplers_chord.title": "Kepler’s Chord",
  "preset.keplers_chord.title.aria": "Kepler’s Chord",
  "preset.keplers_chord.note": "Each orbit twice the last. Kepler dreamed in ratios like this.",
  "preset.figure8_waltz.title": "Figure-8 Waltz",
  "preset.figure8_waltz.title.aria": "Figure-8 Waltz",
  "preset.figure8_waltz.note": "Three equal worlds, one figure-eight, and no one ever leads.",
  "preset.binary_hearth.title": "Binary Hearth",
  "preset.binary_hearth.title.aria": "Binary Hearth",
  "preset.binary_hearth.note": "Two suns share one fire, and a ringed world circles them both.",
  "preset.open_sky.title": "Open Sky",
  "preset.open_sky.title.aria": "Open Sky",
  "preset.open_sky.note": "One quiet star. Everything else is yours to place.",
  "sling.shape.round": "Round orbit",
  "sling.shape.gentle": "Gentle oval",
  "sling.shape.long": "Long oval",
  "sling.shape.very_long": "Very long oval",
  "sling.shape.escape": "Flies away",
  "sling.shape.plunge": "Hits the star",
  "sling.cancel": "Let go to cancel",
  "sling.badge.aria": "Note {noteSpoken}, {shape}",
  "inspector.title": "World {index}",
  "inspector.title.aria": "World {index} inspector",
  "inspector.title_star": "Star",
  "inspector.title_star.aria": "Star inspector",
  "inspector.close.label": "Close",
  "inspector.close.label.aria": "Close inspector",
  "inspector.mass.label": "Mass",
  "inspector.mass.label.aria": "Mass",
  "inspector.mass.tip": "How heavy this world is. It matters most in Gravity mode.",
  "inspector.mass.min": "Light",
  "inspector.mass.max": "Heavy",
  "inspector.mass.valuetext": "{value} of {max}",
  "inspector.voice.label": "Instrument",
  "inspector.voice.label.aria": "Instrument",
  "inspector.voice.tip": "The sound this world makes when it rings",
  "voice.celesta.label": "Celesta",
  "voice.celesta.label.aria": "Celesta, soft and music-box bright",
  "voice.celesta.hint": "Soft and music-box bright",
  "voice.harp.label": "Harp",
  "voice.harp.label.aria": "Harp, plucked and warm",
  "voice.harp.hint": "Plucked and warm",
  "voice.brass_bell.label": "Brass Bell",
  "voice.brass_bell.label.aria": "Brass Bell, deep and ringing",
  "voice.brass_bell.hint": "Deep and ringing",
  "voice.glass_bowl.label": "Glass Bowl",
  "voice.glass_bowl.label.aria": "Glass Bowl, pure and shimmering",
  "voice.glass_bowl.hint": "Pure and shimmering",
  "inspector.rings.label": "Rings",
  "inspector.rings.label.aria": "Rings",
  "inspector.rings.tip": "Give this world rings, or take them away",
  "inspector.rings.on": "On",
  "inspector.rings.off": "Off",
  "inspector.tune.label": "Tune Orbit",
  "inspector.tune.label.aria": "Tune Orbit",
  "inspector.tune.tip": "Lock this orbit to a beat that lines up with the innermost world",
  "inspector.tune.tip_reference": "Other worlds tune to this one",
  "inspector.tune.1_2.label": "1:2",
  "inspector.tune.1_2.label.aria": "1:2, tune orbit 1 to 2",
  "inspector.tune.2_3.label": "2:3",
  "inspector.tune.2_3.label.aria": "2:3, tune orbit 2 to 3",
  "inspector.tune.3_4.label": "3:4",
  "inspector.tune.3_4.label.aria": "3:4, tune orbit 3 to 4",
  "inspector.tune.4_5.label": "4:5",
  "inspector.tune.4_5.label.aria": "4:5, tune orbit 4 to 5",
  "inspector.tune.free.label": "Free",
  "inspector.tune.free.label.aria": "Free, orbit not tuned",
  "inspector.solo.label": "Solo",
  "inspector.solo.label.aria": "Solo",
  "inspector.solo.tip": "Hear only this world",
  "inspector.mute.label": "Mute",
  "inspector.mute.label.aria": "Mute",
  "inspector.mute.tip": "Silence this world",
  "inspector.remove.label": "Remove World",
  "inspector.remove.label.aria": "Remove World",
  "inspector.remove.tip": "Take this world out of the sky",
  "inspector.period.label": "Period",
  "inspector.period.label.aria": "Period",
  "inspector.period.tip": "Time for one full lap",
  "inspector.period.value": "{seconds} s",
  "inspector.period.value.aria": "{seconds} seconds",
  "inspector.note.label": "Note",
  "inspector.note.label.aria": "Note",
  "inspector.note.tip": "The note this world rings",
  "inspector.note.value": "{note}",
  "inspector.note.value.aria": "{noteSpoken}",
  "solo.chip.label": "Solo On",
  "solo.chip.label.aria": "Solo On, only one world is sounding",
  "solo.chip.tip": "Only one world is making sound",
  "solo.chip.clear": "Clear Solo",
  "solo.chip.clear.aria": "Clear Solo, hear every world again",
  "toast.dismiss.label": "Dismiss",
  "toast.dismiss.label.aria": "Dismiss message",
  "toast.undo.label": "Undo",
  "toast.undo.label.aria": "Undo",
  "toast.sky_full": "Sky full. 24 worlds is the limit.",
  "toast.share_copied": "Sky link copied.",
  "share.fallback.title": "Copy this link",
  "share.fallback.body": "Copying isn’t allowed here. Select the link below and copy it yourself.",
  "share.fallback.field": "Sky link",
  "share.fallback.field.aria": "Sky link, selected for copying",
  "share.fallback.done": "Done",
  "share.fallback.done.aria": "Close link box",
  "toast.postcard_saved": "Postcard saved.",
  "toast.postcard_failed": "The postcard couldn’t be made. Please try again.",
  "error.link_invalid": "That sky link couldn’t be opened. Here’s Winter Solstice instead.",
  "error.sky_file_invalid": "That file isn’t a CARILLON sky, so nothing changed.",
  "error.sky_too_big": "That sky has more than 24 worlds, so it can’t be opened.",
  "toast.world_removed": "World removed.",
  "toast.worlds_merged": "Two worlds merged into one.",
  "toast.world_escaped": "A world flew too far away and was removed.",
  "toast.reset_done": "Sky reset to {title}.",
  "toast.preset_loaded": "{title} loaded.",
  "toast.sky_file_loaded": "Sky opened.",
  "ctl.import.label": "Load Sky File",
  "ctl.import.label.aria": "Load Sky File",
  "ctl.import.tip": "Open a CARILLON sky file",
  "drop.overlay": "Drop a sky file to open it",
  "postcard.preview.title": "Your postcard",
  "postcard.preview.title.aria": "Postcard preview",
  "postcard.preview.download": "Download",
  "postcard.preview.download.aria": "Download postcard",
  "postcard.preview.close": "Close",
  "postcard.preview.close.aria": "Close preview",
  "postcard.preview.alt": "Postcard of {title}, tuned in {scale}",
  "postcard.title.preset": "{title}",
  "postcard.title.edited": "{title}, Revisited",
  "postcard.title.shared_many": "A Sky of {n} Worlds",
  "postcard.title.shared_one": "A Sky of One World",
  "postcard.title.shared_none": "An Empty Sky",
  "postcard.tuning": "Tuned in {scale}",
  "postcard.ratios": "Orbits in ratio {ratios}",
  "postcard.date": "Struck on {date}",
  "postcard.signature": "Composed in CARILLON",
  "postcard.filename": "carillon-{slug}-{yyyy}-{mm}-{dd}.png",
  "live.world_added": "World added. Note {noteSpoken}. {count} in the sky.",
  "live.world_selected": "World {index}. Note {noteSpoken}.",
  "live.world_removed": "World removed. {count} left in the sky.",
  "live.sky_restored": "Sky restored.",
  "live.mode_clockwork": "Clockwork. Orbits repeat exactly.",
  "live.mode_gravity": "Gravity. Worlds pull on each other.",
  "live.theme_midnight": "Midnight theme.",
  "live.theme_daylight": "Daylight theme.",
  "live.sound_on": "Sound on.",
  "live.sound_off": "Sound muted.",
  "live.controls_hidden": "Controls hidden.",
  "live.controls_shown": "Controls shown.",
  "live.preset_loaded": "{title} loaded. {note}",
  "live.paused": "Paused.",
  "live.playing": "Playing.",
  "live.reversed": "Time running backwards.",
  "live.forward": "Time running forwards.",
  "count.worlds.zero": "No worlds",
  "count.worlds.one": "1 world",
  "count.worlds.other": "{n} worlds",
  "reel.beat1.hook": "Drag. Let go. A world is born.",
  "reel.beat2.payoff": "Every world rings as it crosses.",
  "reel.beat3.close": "Your sky, saved as a postcard."
}
```

---

## Handoff Packet — Grimmtale → Declo (routes to Jimmy-4, Jimmy-2, Jimmy-3, Orpheus)

- **Decisions made (D1–D10, Cycle 1 + Cycle 2):**
  - **D1 Instrument, not Voice.** The Inspector label is `Instrument` (alt `Voice`), following plain-language UI guidelines for first-time visitors. Telemetry stays `voice`.
  - **D2 Plain-word badge.** Launch badge is `{note} · {shape}` (`D4 · Gentle oval`), `Hits the star` on plunge (`1.35 * R_star`), and `Let go to cancel` in the cancel dead-zone; no eccentricity number reaches users (Argus C1-SF-05).
  - **D3 Share Sky says what it does.** Tooltip: "Copy a link to this exact sky. Nothing is uploaded." Also a selectable-link fallback box with its own strings (C1-SF-11).
  - **D4 Undo & key hygiene.** `toast.undo.label`, `toast.reset_done`, `toast.preset_loaded`, `toast.sky_file_loaded`, `toast.world_removed`, `live.sky_restored` cover all Undo paths (`UX_SPEC §7.5`); tooltips stay key-free so `R = Reverse` (no Reset key) requires zero copy edits.
  - **D5 Solo chip.** `solo.chip.*` answers C1-SF-07 (persistent indicator plus one-tap clear).
  - **D6 Mergers and escapes get words** (`toast.worlds_merged`, `toast.world_escaped`), aligned with Declo D-4.
  - **D7 Scales get mood hints**, names stay locked (C1-SF-05).
  - **D8 Error toasts are plain English, never echo input, dwell 8 s and dismissible.**
  - **D9 Cycle 2 ratifications (all 12 DERIVED strings frozen, zero leftovers):** ratified `ctl.more.label`, `ctl.more.label.aria`, `ctl.more.tip`, `sheet.more.aria`, `sheet.close.aria`, `sling.cancel`, `sling.shape.plunge`, `ctl.mode.clockwork.tip_unavailable`, `inspector.tune.tip_reference`, `live.world_selected`, `live.sky_restored`, `toast.sky_file_loaded`, `drop.overlay`, and `sky.roledescription`. Updated `nav.top.aria` to `"Sky, sharing, and appearance"` (Wide top bar now holds Save Postcard & Share Sky alongside Sky, Theme, and Hide Controls).
  - **D10 Promoted to locked:** `ctl.import.*`, `postcard.preview.*`, and `inspector.tune.free` are now locked permanent keys (`UX_SPEC §12`, Declo D-10). Clarified `{title}` in `postcard.preview.alt` uses computed `postcard.title.*` when previewing shared skies.
- **Assumptions:** Cross-checked directly against `UX_SPEC_CARILLON.md` (§5.2–5.3, §6–§13) and `DECLO_RULINGS_C2.md` (`D-1`..`D-10`, `R1`..`R5`). Length/format limits: label ≤ 16 chars, tooltip ≤ 72, toast ≤ 80, field note ≤ 14 words, reel beat ≤ 8 words. `ctl.more.*` follows the pack's standard `ctl.*.label` + `ctl.*.label.aria` + `ctl.*.tip` key shape.
- **Variants provided:** 3 per string (winner + Alt B + Alt C); 201 string rows, 271 JSON keys. Alts optimise: B = plainest wording, C = warmest wording. Locked Feature Card names show `locked`.
- **Localization flags:** English only. `Struck on` (postcard) and `Hirajoshi` hint are idiom-sensitive if CARILLON is ever translated; `{date}` uses a fixed English month array on purpose.
- **AI-pattern audit:** Read `avoid-ai-writing` (`SKILL.md`, 21 categories) and verified all 201 rows / 271 JSON strings via scripted + manual review: zero `!`, zero em/en dashes, zero AI-isms or banned words (leverage, utilize, robust, seamless, embark, tapestry, symphony, AI, algorithm, generated, simulation, eccentricity, meridian, blueprint, oops, magical, journey), tokens whitelisted, Label-in-Name satisfied on every `.label` row. Strongest-misreading table is in `VOICE_TONE_CARILLON.md` section 9.
- **Open questions / lessons:**
  1. **Jimmy-4:** Wire `STRINGS` verbatim from section 16 (`ctl.more.label`, `ctl.more.label.aria`, `ctl.more.tip`, `sheet.more.aria`, `sheet.close.aria`, `sky.roledescription`, etc.); `Sound On`/`Muted` use state-as-label with action-in-ARIA; `notice.no_audio` doubles as tooltip when Sound is `aria-disabled`.
  2. **Jimmy-2:** Use computed `postcard.title.*` for `{title}` in `postcard.preview.alt` on shared skies; apply `≤ 520 px` width guard on `postcard.ratios` (`UX_SPEC §13.2`).
  3. **Lesson candidate (Trigger, Scope, Rule, Evidence):** when a build copy pack lands before the UX spec, ship tooltips key-free and let the renderer append the shortcut, so a later key remap never forces a copy change. Evidence: C1-SB-04 / `UX_SPEC §7.4`.
- **Next action + owner:** **Declo** routes frozen `docs/MICROCOPY_CARILLON.md` section 16 to **Jimmy (`jimmy-1`..`jimmy-4`)** for `TECH_PLAN_CARILLON.md` / `src/ui/copy.js` + Wave 3 build, and to **Cerberus (`cerberus-1`/`cerberus-2`)** for exact string verification (zero unratified `DERIVED` strings).
