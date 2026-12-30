/**
 * CARILLON v1.0 — Frozen Microcopy Pack & Safe Token Formatter
 * Source of truth: docs/MICROCOPY_CARILLON.md §16 (271 keys, zero DERIVED).
 * Named exports only (bundler contract). Zero user-input echoing.
 */

export const STRINGS = Object.freeze({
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
  "notice.no_audio": "Sound isn\u2019t available in this browser. The sky still moves.",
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
  "ctl.speed.0_25.label": "0.25\u00d7",
  "ctl.speed.0_25.label.aria": "0.25\u00d7, quarter speed",
  "ctl.speed.0_5.label": "0.5\u00d7",
  "ctl.speed.0_5.label.aria": "0.5\u00d7, half speed",
  "ctl.speed.1.label": "1\u00d7",
  "ctl.speed.1.label.aria": "1\u00d7, normal speed",
  "ctl.speed.2.label": "2\u00d7",
  "ctl.speed.2.label.aria": "2\u00d7, double speed",
  "ctl.speed.4.label": "4\u00d7",
  "ctl.speed.4.label.aria": "4\u00d7, four times speed",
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
  "preset.winter_solstice.note": "The year\u2019s longest night, and every world keeping time through it.",
  "preset.keplers_chord.title": "Kepler\u2019s Chord",
  "preset.keplers_chord.title.aria": "Kepler\u2019s Chord",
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
  "share.fallback.body": "Copying isn\u2019t allowed here. Select the link below and copy it yourself.",
  "share.fallback.field": "Sky link",
  "share.fallback.field.aria": "Sky link, selected for copying",
  "share.fallback.done": "Done",
  "share.fallback.done.aria": "Close link box",
  "toast.postcard_saved": "Postcard saved.",
  "toast.postcard_failed": "The postcard couldn\u2019t be made. Please try again.",
  "error.link_invalid": "That sky link couldn\u2019t be opened. Here\u2019s Winter Solstice instead.",
  "error.sky_file_invalid": "That file isn\u2019t a CARILLON sky, so nothing changed.",
  "error.sky_too_big": "That sky has more than 24 worlds, so it can\u2019t be opened.",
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
});

export const STRINGS_V1_1 = Object.freeze({
  "arm.toggle.label": "Second Line",
  "arm.toggle.label.aria": "Second Line",
  "arm.toggle.tip": "Add a second line across the sky. Worlds ring when they cross it.",
  "arm.toggle.on": "On",
  "arm.toggle.off": "Off",
  "arm.angle.label": "Angle",
  "arm.angle.label.aria": "Angle of the second line",
  "arm.angle.tip": "Where the second line sits, measured clockwise from the top",
  "arm.angle.180.label": "180\u00b0",
  "arm.angle.180.label.aria": "180\u00b0, straight across",
  "arm.angle.180.tip": "Straight across from the top",
  "arm.angle.120.label": "120\u00b0",
  "arm.angle.120.label.aria": "120\u00b0, a third of the way round",
  "arm.angle.120.tip": "A third of the way round",
  "arm.angle.90.label": "90\u00b0",
  "arm.angle.90.label.aria": "90\u00b0, a quarter of the way round",
  "arm.angle.90.tip": "A quarter of the way round",
  "arm.readout.value": "{degrees}\u00b0",
  "arm.readout.value.aria": "{degrees} degrees",
  "arm.handle.aria": "Second line angle",
  "arm.handle.tip": "Drag to turn the second line",
  "arm.handle.valuetext": "{degrees} degrees clockwise from the top",
  "arm.live.on": "Second line on at {degrees} degrees.",
  "arm.live.off": "Second line off.",
  "arm.live.angle": "Second line at {degrees} degrees.",
  "arm.live.detent": "Clicked into place at {degrees} degrees.",
  "arm.live.limit": "Second line stops at {degrees} degrees, clear of the top line.",
  "postcard.arm": "Second line at {degrees}\u00b0",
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
  "gift.dedication.limit": "That\u2019s the limit: {max} characters.",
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
  "wav.toast.saved_silent": "Audio saved, but nothing was ringing, so it\u2019s silent.",
  "wav.error": "The audio couldn\u2019t be made. Please try again.",
  "wav.live.start": "Recording audio. This takes a few seconds.",
  "wav.live.done": "Audio saved. Check your downloads.",
  "wav.filename": "carillon-{slug}-16s.wav"
});

export const STRINGS_V1_2 = Object.freeze({
  "star.title_binary": "Binary Stars",
  "star.title_binary.aria": "Binary Stars inspector",
  "star.target.aria": "Star, adjust gravity and shooting stars",
  "star.target.binary_aria": "Binary Stars, adjust gravity and shooting stars",
  "star.target.tip": "Adjust the star\u2019s gravity or send a shooting star",
  "star.class.label": "Stellar Class",
  "star.class.label.aria": "Stellar Class",
  "star.class.aria": "{starClass}, stellar class",
  "star.class.amber_dwarf.label": "Amber Dwarf",
  "star.class.amber_dwarf.hint": "Gentle pull, wide orbits, and unhurried time.",
  "star.class.golden_sun.label": "Golden Sun",
  "star.class.golden_sun.hint": "Steady pull and balanced orbits, tuned to the home beat.",
  "star.class.blue_giant.label": "Blue Giant",
  "star.class.blue_giant.hint": "Stronger pull that draws orbits tighter and quickens the tempo.",
  "star.class.singularity.label": "Singularity",
  "star.class.singularity.hint": "Deep pull around a dark core, sending worlds into swift arcs.",
  "star.mass.label": "Star Mass",
  "star.mass.label.aria": "Star Mass",
  "star.mass.tip": "Change the star\u2019s pull and shift how fast worlds move",
  "star.mass.min": "0.40\u00d7",
  "star.mass.mid": "1.00\u00d7",
  "star.mass.max": "2.50\u00d7",
  "star.mass.value": "{scale}\u00d7",
  "star.mass.value.aria": "{scale} times normal mass",
  "star.mass.valuetext": "{scale} times normal mass, {starClass}",
  "star.mass.reset.label": "Reset 1.0\u00d7",
  "star.mass.reset.label.aria": "Reset 1.0\u00d7, return star mass to normal",
  "star.mass.reset.tip": "Return the star to its normal 1.00\u00d7 mass",
  "shooting.send.label": "Send Shooting Star",
  "shooting.send.label.aria": "Send Shooting Star",
  "shooting.send.tip": "Send a shooting star across the sky to strum the orbits",
  "shooting.send.tip_paused": "Press Play to send a shooting star",
  "shooting.send.aria_paused": "Send Shooting Star, unavailable while paused",
  "shooting.ambient.label": "Ambient Shooting Stars",
  "shooting.ambient.label.aria": "Ambient Shooting Stars",
  "shooting.ambient.tip": "Let a quiet shooting star drift through every minute or so",
  "shooting.ambient.on": "On",
  "shooting.ambient.off": "Off",
  "help.title": "Keyboard & Sky Guide",
  "help.title.aria": "Keyboard and sky guide",
  "help.close.label": "Close",
  "help.close.label.aria": "Close help",
  "help.section.stars": "Stars & Shooting Stars",
  "help.shortcut.wish.key": "W",
  "help.shortcut.wish.key.aria": "W key",
  "help.shortcut.wish.desc": "Send a shooting star",
  "help.gesture.shooting_star.input": "Double-tap or double-click sky",
  "help.gesture.shooting_star.desc": "Send a shooting star nearby",
  "help.gesture.star.input": "Tap or click the star",
  "help.gesture.star.desc": "Adjust star gravity and shooting stars",
  "star.toast.reset": "Star mass reset to 1.00\u00d7.",
  "shooting.toast.paused": "Sky is paused. Press Play for shooting stars.",
  "star.live.opened": "Star inspector open. {starClass}, {scale} times mass.",
  "star.live.binary_opened": "Binary Stars inspector open. {starClass}, {scale} times mass.",
  "star.live.mass_changed": "Star mass {scale} times, {starClass}.",
  "star.live.reset": "Star mass reset to 1.00 times, Golden Sun.",
  "shooting.live.launched": "Shooting star launched.",
  "shooting.live.ambient_on": "Ambient shooting stars on.",
  "shooting.live.ambient_off": "Ambient shooting stars off."
});

export const ALL_STRINGS = Object.freeze({ ...STRINGS, ...STRINGS_V1_1, ...STRINGS_V1_2 });

export const DERIVED_STRINGS = Object.freeze({});

const MONTHS_EN = Object.freeze([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
]);

export function getCopy(id) {
  if (Object.hasOwn(STRINGS, id)) return STRINGS[id];
  if (Object.hasOwn(STRINGS_V1_1, id)) return STRINGS_V1_1[id];
  if (Object.hasOwn(STRINGS_V1_2, id)) return STRINGS_V1_2[id];
  if (Object.hasOwn(DERIVED_STRINGS, id)) return DERIVED_STRINGS[id];
  return "";
}

export function formatCopy(id, tokens = {}) {
  const template = getCopy(id);
  if (!template) return "";
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (tokens && Object.hasOwn(tokens, key) && tokens[key] !== undefined && tokens[key] !== null) {
      return String(tokens[key]);
    }
    return match;
  });
}

export function formatWorldCount(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 0) return STRINGS["count.worlds.zero"];
  if (n === 1) return STRINGS["count.worlds.one"];
  return formatCopy("count.worlds.other", { n: String(n) });
}

export function formatDateEn(dateObj = new Date()) {
  const d = dateObj instanceof Date && !Number.isNaN(dateObj.getTime()) ? dateObj : new Date();
  const day = d.getDate();
  const month = MONTHS_EN[d.getMonth()] || MONTHS_EN[0];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatSlug(title) {
  const cleaned = String(title || "")
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "sky";
}

export function speedKeyFor(speed) {
  if (speed === 0.25) return "0_25";
  if (speed === 0.5) return "0_5";
  if (speed === 2) return "2";
  if (speed === 4) return "4";
  return "1";
}

export function formatSkyTitle(snapshot) {
  const presetId = snapshot && snapshot.presetId ? snapshot.presetId : null;
  const dirty = Boolean(snapshot && snapshot.dirty);
  const worldCount = snapshot ? Number(snapshot.worldCount || 0) : 0;

  if (presetId && Object.hasOwn(STRINGS, `preset.${presetId}.title`)) {
    const presetTitle = STRINGS[`preset.${presetId}.title`];
    return dirty
      ? formatCopy("postcard.title.edited", { title: presetTitle })
      : formatCopy("postcard.title.preset", { title: presetTitle });
  }
  if (worldCount <= 0) return STRINGS["postcard.title.shared_none"];
  if (worldCount === 1) return STRINGS["postcard.title.shared_one"];
  return formatCopy("postcard.title.shared_many", { n: String(worldCount) });
}

export function formatPostcardCopyMeta(snapshot, theme, dateObj = new Date()) {
  const d = dateObj instanceof Date && !Number.isNaN(dateObj.getTime()) ? dateObj : new Date();
  const presetId = snapshot && snapshot.presetId ? snapshot.presetId : null;
  const dirty = Boolean(snapshot && snapshot.dirty);
  const scaleId = (snapshot && snapshot.scaleId) || "lydian";
  const scaleLabel = getCopy(`scale.${scaleId}.label`) || getCopy("scale.lydian.label");

  const title = formatSkyTitle(snapshot);
  let epigraph = "";
  let slug = "sky";

  if (presetId && Object.hasOwn(STRINGS, `preset.${presetId}.title`)) {
    const presetTitle = STRINGS[`preset.${presetId}.title`];
    slug = formatSlug(presetTitle);
    if (!dirty) {
      epigraph = getCopy(`preset.${presetId}.note`);
    }
  }

  const tuningLine = formatCopy("postcard.tuning", { scale: scaleLabel });
  const ratiosLine =
    snapshot && snapshot.allWorldsTuned && snapshot.ratiosLabel
      ? formatCopy("postcard.ratios", { ratios: snapshot.ratiosLabel })
      : "";
  const dateLine = formatCopy("postcard.date", { date: formatDateEn(d) });
  const signature = STRINGS["postcard.signature"];
  const previewAlt = formatCopy("postcard.preview.alt", { title, scale: scaleLabel });

  const dedication = snapshot && typeof snapshot.dedication === "string" ? snapshot.dedication : "";
  const arm = snapshot && snapshot.secondArm ? snapshot.secondArm : null;
  const armDeg = arm && arm.enabled ? Math.round(Number(arm.angleDeg ?? arm.thetaDeg ?? 180)) : null;
  const armLine = armDeg !== null && Number.isFinite(armDeg) ? formatCopy("postcard.arm", { degrees: armDeg }) : "";

  const yyyy = String(d.getFullYear()).padStart(4, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const filename = formatCopy("postcard.filename", { slug, yyyy, mm, dd });

  return {
    title,
    epigraph,
    dedication,
    armLine,
    tuningLine,
    ratiosLine,
    dateLine,
    signature,
    previewAlt,
    filename,
    theme: theme === "daylight" ? "daylight" : "midnight"
  };
}
