/**
 * CARILLON v1.2 — World & Star Inspector (Wide Floating Panel & Compact Non-Modal Sheet)
 * Matches UX_SPEC_CARILLON.md §6.10, DECLO_RULINGS_C2.md D-10b & C2-NEW-03, and UX_SPEC_V1_2.md §3.
 * Zero innerHTML. Named exports only.
 */

import { STRINGS, getCopy, formatCopy } from "./copy.js";
import { createIcon } from "./icons.js";
import { getBodySwatchColor } from "./theme_tokens.js";
import {
  STAR_MASS_MIN,
  STAR_MASS_DEFAULT,
  STAR_MASS_MAX,
  STAR_MASS_STEP,
  getStellarClass
} from "../engine/constants.js";

const STAR_SWATCH_COLORS = Object.freeze({
  midnight: Object.freeze({
    amber_dwarf: "#D46B34",
    golden_sun: "#F5CC7A",
    blue_giant: "#A4CEFA",
    singularity: "#03050A"
  }),
  daylight: Object.freeze({
    amber_dwarf: "#B56134",
    golden_sun: "#CE9C3E",
    blue_giant: "#5B86B8",
    singularity: "#161311"
  })
});

const VOICES = Object.freeze(["celesta", "harp", "brass_bell", "glass_bowl"]);
const TUNE_OPTIONS = Object.freeze([
  { key: "free", labelKey: "inspector.tune.free.label", ariaKey: "inspector.tune.free.label.aria", ratio: null },
  { key: "1:2", labelKey: "inspector.tune.1_2.label", ariaKey: "inspector.tune.1_2.label.aria", ratio: { p: 1, q: 2 } },
  { key: "2:3", labelKey: "inspector.tune.2_3.label", ariaKey: "inspector.tune.2_3.label.aria", ratio: { p: 2, q: 3 } },
  { key: "3:4", labelKey: "inspector.tune.3_4.label", ariaKey: "inspector.tune.3_4.label.aria", ratio: { p: 3, q: 4 } },
  { key: "4:5", labelKey: "inspector.tune.4_5.label", ariaKey: "inspector.tune.4_5.label.aria", ratio: { p: 4, q: 5 } }
]);

function ratioToKey(ratio) {
  if (!ratio || typeof ratio.p !== "number" || typeof ratio.q !== "number") return "free";
  return `${ratio.p}:${ratio.q}`;
}

export function createInspectorController({
  el,
  massMin,
  massMax,
  isWide,
  isReducedMotion,
  tooltip = null,
  onMassChange,
  onVoiceChange,
  onRingsToggle,
  onTuneSelect,
  onTuneHover,
  onSoloToggle,
  onMuteToggle,
  onRemove,
  onStarMassDragStart = null,
  onStarMassChange = null,
  onStarMassCommit = null,
  onStarMassReset = null,
  onSendShootingStar = null,
  onAmbientToggle = null,
  onClose
}) {
  let open = false;
  let mode = null; // "world" | "star" | null
  let currentBodyId = null;
  let lastReadoutMs = 0;
  let swapTimer = null;
  let starDragPending = false;
  let starKeyboardActive = false;
  let starCommitTimer = null;
  let starLastPaused = false;
  let starLastAmbient = true;

  function massToSlider(mass) {
    const clamped = Math.max(massMin, Math.min(massMax, Number(mass) || massMin));
    const ratio = Math.log(clamped / massMin) / Math.log(massMax / massMin);
    return Math.round(Math.max(0, Math.min(100, ratio * 100)));
  }

  function sliderToMass(val) {
    const t = Math.max(0, Math.min(100, Number(val) || 0)) / 100;
    return massMin * Math.pow(massMax / massMin, t);
  }

  // ── Build Static Inspector DOM Once (Zero innerHTML) ──────────────────────
  const grabberZone = document.createElement("div");
  grabberZone.className = "inspector-grabber-zone";
  grabberZone.setAttribute("aria-hidden", "true");
  const grabber = document.createElement("div");
  grabber.className = "inspector-grabber";
  grabberZone.appendChild(grabber);
  el.appendChild(grabberZone);

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "inspector-body";
  el.appendChild(bodyWrap);

  // 1. Header
  const header = document.createElement("div");
  header.className = "inspector-header";
  const swatch = document.createElement("span");
  swatch.className = "inspector-swatch";
  swatch.setAttribute("aria-hidden", "true");
  const titleEl = document.createElement("h2");
  titleEl.className = "inspector-title t2-title";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn-icon";
  closeBtn.setAttribute("aria-label", STRINGS["inspector.close.label.aria"]);
  closeBtn.appendChild(createIcon("close", 20));
  closeBtn.addEventListener("click", () => close(true));
  header.appendChild(swatch);
  header.appendChild(titleEl);
  header.appendChild(closeBtn);
  bodyWrap.appendChild(header);

  const worldContent = document.createElement("div");
  worldContent.className = "inspector-mode-group inspector-world-content";
  bodyWrap.appendChild(worldContent);

  const starContent = document.createElement("div");
  starContent.className = "inspector-mode-group inspector-star-content";
  starContent.hidden = true;
  bodyWrap.appendChild(starContent);

  // 2. Readouts (Note + Period, <= 4 Hz, non-live)
  const readouts = document.createElement("div");
  readouts.className = "inspector-readouts";

  const noteCell = document.createElement("div");
  noteCell.className = "inspector-readout-cell";
  const noteLabel = document.createElement("span");
  noteLabel.className = "t6-micro";
  noteLabel.textContent = STRINGS["inspector.note.label"];
  const noteVal = document.createElement("span");
  noteVal.className = "t5-control inspector-note-val";
  noteCell.appendChild(noteLabel);
  noteCell.appendChild(noteVal);
  if (tooltip) tooltip.attach(noteCell, () => STRINGS["inspector.note.tip"]);

  const periodCell = document.createElement("div");
  periodCell.className = "inspector-readout-cell";
  const periodLabel = document.createElement("span");
  periodLabel.className = "t6-micro";
  periodLabel.textContent = STRINGS["inspector.period.label"];
  const periodVal = document.createElement("span");
  periodVal.className = "t5-control";
  periodCell.appendChild(periodLabel);
  periodCell.appendChild(periodVal);
  if (tooltip) tooltip.attach(periodCell, () => STRINGS["inspector.period.tip"]);

  readouts.appendChild(noteCell);
  readouts.appendChild(periodCell);
  worldContent.appendChild(readouts);

  // 3. Mass Slider
  const massSection = document.createElement("div");
  massSection.className = "inspector-section";
  const massLabelEl = document.createElement("label");
  massLabelEl.className = "t6-micro";
  massLabelEl.htmlFor = "inspector-mass-slider";
  massLabelEl.textContent = STRINGS["inspector.mass.label"];
  const massRangeWrap = document.createElement("div");
  massRangeWrap.className = "range-wrap range-wrap-full";
  const massSlider = document.createElement("input");
  massSlider.id = "inspector-mass-slider";
  massSlider.type = "range";
  massSlider.className = "ui-range";
  massSlider.min = "0";
  massSlider.max = "100";
  massSlider.step = "1";
  massSlider.value = "50";
  massSlider.setAttribute("aria-label", STRINGS["inspector.mass.label.aria"]);
  massRangeWrap.appendChild(massSlider);
  const massEnds = document.createElement("div");
  massEnds.className = "inspector-slider-ends";
  const massMinLbl = document.createElement("span");
  massMinLbl.className = "t6-micro";
  massMinLbl.textContent = STRINGS["inspector.mass.min"];
  const massMaxLbl = document.createElement("span");
  massMaxLbl.className = "t6-micro";
  massMaxLbl.textContent = STRINGS["inspector.mass.max"];
  massEnds.appendChild(massMinLbl);
  massEnds.appendChild(massMaxLbl);
  massSection.appendChild(massLabelEl);
  massSection.appendChild(massRangeWrap);
  massSection.appendChild(massEnds);
  worldContent.appendChild(massSection);
  if (tooltip) tooltip.attach(massSlider, () => STRINGS["inspector.mass.tip"]);

  massSlider.addEventListener("input", () => {
    const v = Number(massSlider.value);
    massSlider.style.setProperty("--range-pct", `${v}%`);
    massSlider.setAttribute("aria-valuetext", formatCopy("inspector.mass.valuetext", { value: v, max: 100 }));
    if (currentBodyId && onMassChange) {
      onMassChange(currentBodyId, sliderToMass(v));
    }
  });

  // 4. Instrument 2×2 Radiogroup
  const voiceSection = document.createElement("div");
  voiceSection.className = "inspector-section";
  const voiceLabel = document.createElement("span");
  voiceLabel.id = "inspector-voice-heading";
  voiceLabel.className = "t6-micro";
  voiceLabel.textContent = STRINGS["inspector.voice.label"];
  const voiceGrid = document.createElement("div");
  voiceGrid.className = "voice-grid";
  voiceGrid.setAttribute("role", "radiogroup");
  voiceGrid.setAttribute("aria-labelledby", "inspector-voice-heading");

  const voiceButtons = new Map();
  VOICES.forEach((voiceId, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "voice-btn";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", "false");
    btn.setAttribute("aria-label", STRINGS[`voice.${voiceId}.label.aria`]);
    btn.textContent = STRINGS[`voice.${voiceId}.label`];
    btn.dataset.voice = voiceId;
    btn.tabIndex = idx === 0 ? 0 : -1;
    btn.addEventListener("click", () => {
      if (currentBodyId && onVoiceChange) onVoiceChange(currentBodyId, voiceId);
    });
    if (tooltip) tooltip.attach(btn, () => STRINGS[`voice.${voiceId}.hint`]);
    voiceGrid.appendChild(btn);
    voiceButtons.set(voiceId, btn);
  });

  voiceGrid.addEventListener("keydown", (e) => {
    const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const list = VOICES.map((v) => voiceButtons.get(v));
    const cur = Math.max(0, list.indexOf(document.activeElement));
    let next = cur;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (cur + 1) % list.length;
    else next = (cur - 1 + list.length) % list.length;
    const nextVoice = VOICES[next];
    list[next].focus();
    if (currentBodyId && onVoiceChange) onVoiceChange(currentBodyId, nextVoice);
  });

  voiceSection.appendChild(voiceLabel);
  voiceSection.appendChild(voiceGrid);
  worldContent.appendChild(voiceSection);

  // 5. Rings Switch Row
  const ringsRow = document.createElement("button");
  ringsRow.type = "button";
  ringsRow.className = "switch-row";
  ringsRow.setAttribute("role", "switch");
  ringsRow.setAttribute("aria-checked", "false");
  ringsRow.setAttribute("aria-label", STRINGS["inspector.rings.label.aria"]);
  const ringsLbl = document.createElement("span");
  ringsLbl.className = "t5-control";
  ringsLbl.textContent = STRINGS["inspector.rings.label"];
  const ringsRight = document.createElement("span");
  ringsRight.className = "switch-right";
  const ringsStateText = document.createElement("span");
  ringsStateText.className = "t5-control switch-state-text";
  ringsStateText.textContent = STRINGS["inspector.rings.off"];
  const ringsTrack = document.createElement("span");
  ringsTrack.className = "switch-track";
  ringsTrack.setAttribute("aria-hidden", "true");
  const ringsKnob = document.createElement("span");
  ringsKnob.className = "switch-knob";
  ringsTrack.appendChild(ringsKnob);
  ringsRight.appendChild(ringsStateText);
  ringsRight.appendChild(ringsTrack);
  ringsRow.appendChild(ringsLbl);
  ringsRow.appendChild(ringsRight);
  ringsRow.addEventListener("click", () => {
    if (!currentBodyId || !onRingsToggle) return;
    const next = ringsRow.getAttribute("aria-checked") !== "true";
    onRingsToggle(currentBodyId, next);
  });
  if (tooltip) tooltip.attach(ringsRow, () => STRINGS["inspector.rings.tip"]);
  worldContent.appendChild(ringsRow);

  // 6. Tune Orbit 5-segment radiogroup (Free · 1:2 · 2:3 · 3:4 · 4:5)
  const tuneSection = document.createElement("div");
  tuneSection.className = "inspector-section";
  const tuneLabel = document.createElement("span");
  tuneLabel.id = "inspector-tune-heading";
  tuneLabel.className = "t6-micro";
  tuneLabel.textContent = STRINGS["inspector.tune.label"];
  const tuneGroup = document.createElement("div");
  tuneGroup.className = "seg-control seg-tune";
  tuneGroup.setAttribute("role", "radiogroup");
  tuneGroup.setAttribute("aria-labelledby", "inspector-tune-heading");
  const tuneThumb = document.createElement("div");
  tuneThumb.className = "seg-thumb";
  tuneThumb.setAttribute("aria-hidden", "true");
  tuneGroup.appendChild(tuneThumb);

  let isReferenceWorld = false;
  const tuneButtons = new Map();
  TUNE_OPTIONS.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", "false");
    btn.setAttribute("aria-label", STRINGS[opt.ariaKey]);
    btn.textContent = STRINGS[opt.labelKey];
    btn.dataset.ratioKey = opt.key;
    btn.tabIndex = idx === 0 ? 0 : -1;
    btn.addEventListener("click", () => {
      if (isReferenceWorld || btn.getAttribute("aria-disabled") === "true") return;
      if (currentBodyId && onTuneSelect) onTuneSelect(currentBodyId, opt.ratio);
    });
    btn.addEventListener("pointerenter", () => {
      if (!isReferenceWorld && onTuneHover) onTuneHover(opt.ratio);
    });
    btn.addEventListener("pointerleave", () => {
      if (onTuneHover) onTuneHover(null);
    });
    btn.addEventListener("focus", () => {
      if (!isReferenceWorld && onTuneHover) onTuneHover(opt.ratio);
    });
    btn.addEventListener("blur", () => {
      if (onTuneHover) onTuneHover(null);
    });
    if (tooltip) {
      tooltip.attach(btn, () =>
        isReferenceWorld ? STRINGS["inspector.tune.tip_reference"] : STRINGS["inspector.tune.tip"]
      );
    }
    tuneGroup.appendChild(btn);
    tuneButtons.set(opt.key, btn);
  });

  tuneGroup.addEventListener("keydown", (e) => {
    if (isReferenceWorld) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const list = TUNE_OPTIONS.map((o) => tuneButtons.get(o.key));
    const cur = Math.max(0, list.indexOf(document.activeElement));
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
    const next = (cur + delta + list.length) % list.length;
    list[next].focus();
    if (currentBodyId && onTuneSelect) onTuneSelect(currentBodyId, TUNE_OPTIONS[next].ratio);
  });

  tuneSection.appendChild(tuneLabel);
  tuneSection.appendChild(tuneGroup);
  worldContent.appendChild(tuneSection);

  // 7. Solo / Mute
  const soloMuteRow = document.createElement("div");
  soloMuteRow.className = "inspector-solo-mute";

  const soloBtn = document.createElement("button");
  soloBtn.type = "button";
  soloBtn.className = "btn-text";
  soloBtn.textContent = STRINGS["inspector.solo.label"];
  soloBtn.setAttribute("aria-label", STRINGS["inspector.solo.label.aria"]);
  soloBtn.setAttribute("aria-pressed", "false");
  soloBtn.addEventListener("click", () => {
    if (!currentBodyId || !onSoloToggle) return;
    onSoloToggle(currentBodyId, soloBtn.getAttribute("aria-pressed") !== "true");
  });
  if (tooltip) tooltip.attach(soloBtn, () => STRINGS["inspector.solo.tip"]);

  const muteBtn = document.createElement("button");
  muteBtn.type = "button";
  muteBtn.className = "btn-text";
  muteBtn.textContent = STRINGS["inspector.mute.label"];
  muteBtn.setAttribute("aria-label", STRINGS["inspector.mute.label.aria"]);
  muteBtn.setAttribute("aria-pressed", "false");
  muteBtn.addEventListener("click", () => {
    if (!currentBodyId || !onMuteToggle) return;
    onMuteToggle(currentBodyId, muteBtn.getAttribute("aria-pressed") !== "true");
  });
  if (tooltip) tooltip.attach(muteBtn, () => STRINGS["inspector.mute.tip"]);

  soloMuteRow.appendChild(soloBtn);
  soloMuteRow.appendChild(muteBtn);
  worldContent.appendChild(soloMuteRow);

  // 8. Remove World
  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn-text btn-warn inspector-remove-btn";
  removeBtn.textContent = STRINGS["inspector.remove.label"];
  removeBtn.setAttribute("aria-label", STRINGS["inspector.remove.label.aria"]);
  removeBtn.addEventListener("click", () => {
    if (currentBodyId && onRemove) onRemove(currentBodyId);
  });
  if (tooltip) tooltip.attach(removeBtn, () => STRINGS["inspector.remove.tip"]);
  worldContent.appendChild(removeBtn);

  // ── Build Star Inspector Subtree (UX_SPEC_V1_2 §3.2) ──────────────────────
  const starClassGroup = document.createElement("div");
  starClassGroup.className = "star-class-group";

  const starClassBadge = document.createElement("div");
  starClassBadge.className = "star-class-badge t6-micro";
  starClassBadge.setAttribute("data-class", "golden_sun");

  const starClassDot = document.createElement("span");
  starClassDot.className = "star-class-dot";
  starClassDot.setAttribute("aria-hidden", "true");

  const starClassSrLabel = document.createElement("span");
  starClassSrLabel.className = "sr-only";
  starClassSrLabel.textContent = `${getCopy("star.class.label")}: `;

  const starClassText = document.createElement("span");
  starClassText.className = "star-class-text";
  starClassText.textContent = getCopy("star.class.golden_sun.label");

  starClassBadge.appendChild(starClassDot);
  starClassBadge.appendChild(starClassSrLabel);
  starClassBadge.appendChild(starClassText);

  const starClassHint = document.createElement("p");
  starClassHint.className = "t3-note star-class-hint";
  starClassHint.textContent = getCopy("star.class.golden_sun.hint");

  starClassGroup.appendChild(starClassBadge);
  starClassGroup.appendChild(starClassHint);
  starContent.appendChild(starClassGroup);

  const starMassSection = document.createElement("div");
  starMassSection.className = "inspector-section";

  const starMassHeader = document.createElement("div");
  starMassHeader.className = "star-mass-header";

  const starMassTitleGroup = document.createElement("div");
  starMassTitleGroup.className = "star-mass-title-group";
  const starMassLabelEl = document.createElement("label");
  starMassLabelEl.className = "t6-micro";
  starMassLabelEl.htmlFor = "inspector-star-mass-slider";
  starMassLabelEl.textContent = getCopy("star.mass.label");
  const starMassReadout = document.createElement("span");
  starMassReadout.className = "t5-control star-mass-readout";
  starMassReadout.textContent = formatCopy("star.mass.value", { scale: "1.00" });
  starMassTitleGroup.appendChild(starMassLabelEl);
  starMassTitleGroup.appendChild(starMassReadout);

  const starResetBtn = document.createElement("button");
  starResetBtn.type = "button";
  starResetBtn.className = "btn-text star-reset-btn";
  starResetBtn.textContent = getCopy("star.mass.reset.label");
  starResetBtn.setAttribute("aria-label", getCopy("star.mass.reset.label.aria"));
  starResetBtn.setAttribute("aria-disabled", "true");
  if (tooltip) tooltip.attach(starResetBtn, () => getCopy("star.mass.reset.tip"));

  starMassHeader.appendChild(starMassTitleGroup);
  starMassHeader.appendChild(starResetBtn);

  const starRangeWrap = document.createElement("div");
  starRangeWrap.className = "range-wrap range-wrap-full star-range-wrap";
  const starNotch = document.createElement("span");
  starNotch.className = "star-mass-notch";
  starNotch.setAttribute("aria-hidden", "true");

  const starMassSlider = document.createElement("input");
  starMassSlider.id = "inspector-star-mass-slider";
  starMassSlider.type = "range";
  starMassSlider.className = "ui-range star-mass-slider";
  starMassSlider.min = STAR_MASS_MIN.toFixed(2);
  starMassSlider.max = STAR_MASS_MAX.toFixed(2);
  starMassSlider.step = STAR_MASS_STEP.toFixed(2);
  starMassSlider.value = STAR_MASS_DEFAULT.toFixed(2);
  starMassSlider.setAttribute("aria-label", getCopy("star.mass.label.aria"));
  starMassSlider.setAttribute("aria-valuemin", STAR_MASS_MIN.toFixed(2));
  starMassSlider.setAttribute("aria-valuemax", STAR_MASS_MAX.toFixed(2));
  starMassSlider.setAttribute("aria-valuenow", STAR_MASS_DEFAULT.toFixed(2));
  if (tooltip) tooltip.attach(starMassSlider, () => getCopy("star.mass.tip"));

  starRangeWrap.appendChild(starNotch);
  starRangeWrap.appendChild(starMassSlider);

  const starMassStops = document.createElement("div");
  starMassStops.className = "star-mass-stops";
  const starStopMin = document.createElement("span");
  starStopMin.className = "t6-micro";
  starStopMin.textContent = getCopy("star.mass.min");
  const starStopMid = document.createElement("span");
  starStopMid.className = "t6-micro star-mass-stop-mid is-default";
  starStopMid.textContent = getCopy("star.mass.mid");
  const starStopMax = document.createElement("span");
  starStopMax.className = "t6-micro";
  starStopMax.textContent = getCopy("star.mass.max");
  starMassStops.appendChild(starStopMin);
  starMassStops.appendChild(starStopMid);
  starMassStops.appendChild(starStopMax);

  starMassSection.appendChild(starMassHeader);
  starMassSection.appendChild(starRangeWrap);
  starMassSection.appendChild(starMassStops);
  starContent.appendChild(starMassSection);

  const starDivider = document.createElement("div");
  starDivider.className = "share-divider";
  starDivider.setAttribute("aria-hidden", "true");
  starContent.appendChild(starDivider);

  const starShootingBtn = document.createElement("button");
  starShootingBtn.type = "button";
  starShootingBtn.className = "btn-text star-shooting-btn";
  starShootingBtn.setAttribute("aria-label", getCopy("shooting.send.label.aria"));
  starShootingBtn.setAttribute("aria-keyshortcuts", "W");
  const starShootingMain = document.createElement("span");
  starShootingMain.className = "star-shooting-btn-main";
  starShootingMain.appendChild(createIcon("sparkle", 16));
  const starShootingText = document.createElement("span");
  starShootingText.textContent = getCopy("shooting.send.label");
  starShootingMain.appendChild(starShootingText);
  const starShootingKeycap = document.createElement("kbd");
  starShootingKeycap.className = "keycap-hint";
  starShootingKeycap.setAttribute("aria-hidden", "true");
  starShootingKeycap.textContent = getCopy("help.shortcut.wish.key");
  starShootingBtn.appendChild(starShootingMain);
  starShootingBtn.appendChild(starShootingKeycap);
  if (tooltip) {
    tooltip.attach(
      starShootingBtn,
      () => (starLastPaused ? getCopy("shooting.send.tip_paused") : getCopy("shooting.send.tip")),
      "W"
    );
  }
  starShootingBtn.addEventListener("click", () => {
    if (onSendShootingStar) onSendShootingStar();
  });
  starContent.appendChild(starShootingBtn);

  const starAmbientRow = document.createElement("button");
  starAmbientRow.type = "button";
  starAmbientRow.className = "switch-row star-ambient-row";
  starAmbientRow.setAttribute("role", "switch");
  starAmbientRow.setAttribute("aria-checked", "true");
  starAmbientRow.setAttribute("aria-label", getCopy("shooting.ambient.label.aria"));
  const starAmbientLbl = document.createElement("span");
  starAmbientLbl.className = "t5-control";
  starAmbientLbl.textContent = getCopy("shooting.ambient.label");
  const starAmbientRight = document.createElement("span");
  starAmbientRight.className = "switch-right";
  const starAmbientStateText = document.createElement("span");
  starAmbientStateText.className = "t5-control switch-state-text";
  starAmbientStateText.textContent = getCopy("shooting.ambient.on");
  const starAmbientTrack = document.createElement("span");
  starAmbientTrack.className = "switch-track";
  starAmbientTrack.setAttribute("aria-hidden", "true");
  const starAmbientKnob = document.createElement("span");
  starAmbientKnob.className = "switch-knob";
  starAmbientTrack.appendChild(starAmbientKnob);
  starAmbientRight.appendChild(starAmbientStateText);
  starAmbientRight.appendChild(starAmbientTrack);
  starAmbientRow.appendChild(starAmbientLbl);
  starAmbientRow.appendChild(starAmbientRight);
  if (tooltip) tooltip.attach(starAmbientRow, () => getCopy("shooting.ambient.tip"));
  starAmbientRow.addEventListener("click", () => {
    const next = starAmbientRow.getAttribute("aria-checked") !== "true";
    starLastAmbient = next;
    starAmbientRow.setAttribute("aria-checked", next ? "true" : "false");
    starAmbientStateText.textContent = next ? getCopy("shooting.ambient.on") : getCopy("shooting.ambient.off");
    if (onAmbientToggle) onAmbientToggle(next);
  });
  starContent.appendChild(starAmbientRow);

  function syncStarScaleVisuals(rawScale, theme) {
    const clamped = Math.max(STAR_MASS_MIN, Math.min(STAR_MASS_MAX, Number(rawScale) || STAR_MASS_DEFAULT));
    const scaleStr = clamped.toFixed(2);
    const cls = getStellarClass(clamped);
    const clsLabel = getCopy(`star.class.${cls}.label`) || getCopy("star.class.golden_sun.label");
    const clsHint = getCopy(`star.class.${cls}.hint`) || getCopy("star.class.golden_sun.hint");
    const isDefault = Math.abs(clamped - STAR_MASS_DEFAULT) < 0.005;
    const pct = ((clamped - STAR_MASS_MIN) / (STAR_MASS_MAX - STAR_MASS_MIN)) * 100;
    const palKey = theme === "daylight" ? "daylight" : "midnight";

    swatch.style.backgroundColor = STAR_SWATCH_COLORS[palKey][cls] || STAR_SWATCH_COLORS[palKey].golden_sun;
    swatch.classList.toggle("is-star-singularity", cls === "singularity");

    starClassBadge.setAttribute("data-class", cls);
    starClassText.textContent = clsLabel;
    starClassHint.textContent = clsHint;

    starMassReadout.textContent = formatCopy("star.mass.value", { scale: scaleStr });

    starResetBtn.setAttribute("aria-disabled", isDefault ? "true" : "false");
    starStopMid.classList.toggle("is-default", isDefault);

    starMassSlider.style.setProperty("--range-pct", `${pct.toFixed(2)}%`);
    starMassSlider.setAttribute("aria-valuenow", scaleStr);
    starMassSlider.setAttribute(
      "aria-valuetext",
      formatCopy("star.mass.valuetext", { scale: scaleStr, starClass: clsLabel })
    );
    return clamped;
  }

  function clearStarCommitTimer() {
    if (starCommitTimer !== null) {
      clearTimeout(starCommitTimer);
      starCommitTimer = null;
    }
  }

  function commitStarMassDrag() {
    clearStarCommitTimer();
    starKeyboardActive = false;
    if (!starDragPending) return;
    starDragPending = false;
    const finalScale = Math.max(
      STAR_MASS_MIN,
      Math.min(STAR_MASS_MAX, Number(Number(starMassSlider.value).toFixed(2)) || STAR_MASS_DEFAULT)
    );
    if (onStarMassCommit) onStarMassCommit(finalScale);
  }

  starMassSlider.addEventListener("pointerdown", () => {
    starKeyboardActive = false;
    clearStarCommitTimer();
  });

  starMassSlider.addEventListener("keydown", (e) => {
    if (
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "PageUp" ||
      e.key === "PageDown" ||
      e.key === "Home" ||
      e.key === "End"
    ) {
      starKeyboardActive = true;
    }
  });

  starMassSlider.addEventListener("input", () => {
    if (!starDragPending) {
      starDragPending = true;
      if (onStarMassDragStart) onStarMassDragStart();
    }
    const rawVal = Number(Number(starMassSlider.value).toFixed(2));
    const currentTheme =
      typeof document !== "undefined" && document.documentElement
        ? document.documentElement.getAttribute("data-theme") || "midnight"
        : "midnight";
    const clamped = syncStarScaleVisuals(rawVal, currentTheme);
    if (onStarMassChange) onStarMassChange(clamped);
    // Coalesce rapid keyboard arrow steps into 1 undo entry & 1 announcement (V12-UX-02)
    if (starKeyboardActive) {
      clearStarCommitTimer();
      starCommitTimer = setTimeout(() => {
        commitStarMassDrag();
      }, 450);
    }
  });

  starMassSlider.addEventListener("change", () => {
    if (starKeyboardActive) {
      clearStarCommitTimer();
      starCommitTimer = setTimeout(() => {
        commitStarMassDrag();
      }, 450);
      return;
    }
    commitStarMassDrag();
  });

  starMassSlider.addEventListener("pointerup", () => {
    commitStarMassDrag();
  });

  starMassSlider.addEventListener("blur", () => {
    commitStarMassDrag();
  });

  starMassSlider.addEventListener("dblclick", () => {
    if (starResetBtn.getAttribute("aria-disabled") === "true") return;
    clearStarCommitTimer();
    starKeyboardActive = false;
    starDragPending = false;
    if (onStarMassReset) onStarMassReset();
  });

  starResetBtn.addEventListener("click", () => {
    if (starResetBtn.getAttribute("aria-disabled") === "true") return;
    clearStarCommitTimer();
    starKeyboardActive = false;
    starDragPending = false;
    if (onStarMassReset) onStarMassReset();
  });

  // ── Compact Grabber Drag-to-Dismiss (>25% height or >0.5 px/ms flick) ─────
  let dragStartY = 0;
  let dragStartT = 0;
  let dragDy = 0;
  let dragActive = false;

  grabberZone.addEventListener("pointerdown", (e) => {
    if (isWide() || !open) return;
    dragActive = true;
    dragStartY = e.clientY;
    dragStartT = performance.now();
    dragDy = 0;
    el.classList.add("is-dragging");
    try {
      grabberZone.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  grabberZone.addEventListener("pointermove", (e) => {
    if (!dragActive) return;
    dragDy = Math.max(0, e.clientY - dragStartY);
    el.style.transform = `translateY(${dragDy}px)`;
  });

  const finishGrabberDrag = (e) => {
    if (!dragActive) return;
    dragActive = false;
    el.classList.remove("is-dragging");
    el.style.transform = "";
    try {
      grabberZone.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const elapsed = Math.max(1, performance.now() - dragStartT);
    const vel = dragDy / elapsed;
    const h = el.getBoundingClientRect().height || 520;
    if (dragDy > h * 0.25 || vel > 0.5) {
      close(false);
    }
  };

  grabberZone.addEventListener("pointerup", finishGrabberDrag);
  grabberZone.addEventListener("pointercancel", finishGrabberDrag);

  function syncTuneThumb() {
    const selected = tuneGroup.querySelector(".seg-btn.is-selected");
    if (!selected || selected.offsetWidth === 0) {
      tuneGroup.removeAttribute("data-thumb-ready");
      return;
    }
    tuneThumb.style.width = `${selected.offsetWidth}px`;
    tuneThumb.style.transform = `translateX(${selected.offsetLeft}px)`;
    tuneGroup.setAttribute("data-thumb-ready", "true");
  }

  function applyBodyToDom(body, snapshot, theme, forceReadouts) {
    if (!body) return;
    el.setAttribute("data-mode", "world");
    worldContent.hidden = false;
    starContent.hidden = true;
    swatch.classList.remove("is-star-singularity");
    swatch.style.backgroundColor = getBodySwatchColor(body, theme);
    titleEl.textContent = formatCopy("inspector.title", { index: body.index });
    el.setAttribute("aria-label", formatCopy("inspector.title.aria", { index: body.index }));

    const now = performance.now();
    if (forceReadouts || now - lastReadoutMs >= 250) {
      lastReadoutMs = now;
      const noteText = formatCopy("inspector.note.value", { note: body.note || "C4" });
      noteVal.textContent = noteText;
      noteVal.setAttribute(
        "aria-label",
        formatCopy("inspector.note.value.aria", { noteSpoken: body.noteSpoken || body.note || "C 4" })
      );

      if (Number.isFinite(body.periodSec) && body.periodSec > 0 && body.periodSec < 1e6) {
        const secs = body.periodSec.toFixed(1);
        periodVal.textContent = formatCopy("inspector.period.value", { seconds: secs });
        periodVal.setAttribute("aria-label", formatCopy("inspector.period.value.aria", { seconds: secs }));
      } else {
        periodVal.textContent = "\u2014";
        periodVal.removeAttribute("aria-label");
      }
    }

    // Mass slider (don't fight active pointer drag on the range thumb)
    if (document.activeElement !== massSlider) {
      const sv = massToSlider(body.mass);
      massSlider.value = String(sv);
      massSlider.style.setProperty("--range-pct", `${sv}%`);
      massSlider.setAttribute("aria-valuetext", formatCopy("inspector.mass.valuetext", { value: sv, max: 100 }));
    }

    // Instrument 2×2
    for (const [vId, btn] of voiceButtons.entries()) {
      const selected = body.voice === vId;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
    }

    // Rings switch
    const ringsOn = Boolean(body.hasRings);
    ringsRow.setAttribute("aria-checked", ringsOn ? "true" : "false");
    ringsStateText.textContent = ringsOn ? STRINGS["inspector.rings.on"] : STRINGS["inspector.rings.off"];

    // Tune Orbit
    isReferenceWorld = Boolean(snapshot && snapshot.referenceBodyId && body.id === snapshot.referenceBodyId);
    tuneGroup.setAttribute("aria-disabled", isReferenceWorld ? "true" : "false");
    const activeKey = ratioToKey(body.ratio);
    const drifting = Boolean(!isReferenceWorld && body.ratio && body.ratioDrifting);
    tuneGroup.classList.toggle("is-drifting", drifting);

    let anySelected = false;
    for (const [key, btn] of tuneButtons.entries()) {
      const selected = !isReferenceWorld && key === activeKey;
      if (selected) anySelected = true;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", selected ? "true" : "false");
      btn.setAttribute("aria-disabled", isReferenceWorld ? "true" : "false");
      btn.tabIndex = selected || (isReferenceWorld && key === "free") ? 0 : -1;
    }
    if (!anySelected && !isReferenceWorld) {
      const freeBtn = tuneButtons.get("free");
      if (freeBtn) {
        freeBtn.classList.add("is-selected");
        freeBtn.setAttribute("aria-checked", "true");
        freeBtn.tabIndex = 0;
      }
    }
    syncTuneThumb();

    // Solo / Mute
    soloBtn.setAttribute("aria-pressed", body.solo ? "true" : "false");
    muteBtn.setAttribute("aria-pressed", body.muted ? "true" : "false");
  }

  function applyStarToDom(snapshot, theme, ambientOn) {
    if (!snapshot) return false;
    const stars = Array.isArray(snapshot.bodies) ? snapshot.bodies.filter((b) => b.isStar) : [];
    if (stars.length === 0) return false;

    el.setAttribute("data-mode", "star");
    worldContent.hidden = true;
    starContent.hidden = false;

    const isBinary = stars.length >= 2;
    titleEl.textContent = isBinary ? getCopy("star.title_binary") : STRINGS["inspector.title_star"];
    el.setAttribute(
      "aria-label",
      isBinary ? getCopy("star.title_binary.aria") : STRINGS["inspector.title_star.aria"]
    );

    const scale = typeof snapshot.starMassScale === "number" ? snapshot.starMassScale : STAR_MASS_DEFAULT;
    if (document.activeElement !== starMassSlider) {
      starMassSlider.value = Math.max(STAR_MASS_MIN, Math.min(STAR_MASS_MAX, scale)).toFixed(2);
    }
    syncStarScaleVisuals(scale, theme);

    const paused = Boolean(snapshot.paused);
    starLastPaused = paused;
    starShootingBtn.setAttribute("aria-disabled", paused ? "true" : "false");
    starShootingBtn.setAttribute(
      "aria-label",
      paused ? getCopy("shooting.send.aria_paused") : getCopy("shooting.send.label.aria")
    );

    const ambient = typeof ambientOn === "boolean" ? ambientOn : starLastAmbient;
    starLastAmbient = ambient;
    starAmbientRow.setAttribute("aria-checked", ambient ? "true" : "false");
    starAmbientStateText.textContent = ambient ? getCopy("shooting.ambient.on") : getCopy("shooting.ambient.off");
    return true;
  }

  function openForBody(body, snapshot, theme, viaKeyboard = false) {
    if (!body || body.isStar) return;
    commitStarMassDrag();
    const switching = open && (mode !== "world" || (currentBodyId && currentBodyId !== body.id));
    mode = "world";
    currentBodyId = body.id;

    if (switching) {
      if (swapTimer) clearTimeout(swapTimer);
      if (isReducedMotion()) {
        applyBodyToDom(body, snapshot, theme, true);
        requestAnimationFrame(syncTuneThumb);
        return;
      }
      bodyWrap.classList.add("is-swapping");
      swapTimer = setTimeout(() => {
        applyBodyToDom(body, snapshot, theme, true);
        bodyWrap.classList.remove("is-swapping");
        requestAnimationFrame(syncTuneThumb);
      }, 75);
      return;
    }

    open = true;
    applyBodyToDom(body, snapshot, theme, true);
    el.hidden = false;
    requestAnimationFrame(() => {
      if (!open) return;
      el.classList.add("is-open");
      syncTuneThumb();
      if (viaKeyboard) {
        massSlider.focus();
      } else {
        el.focus({ preventScroll: true });
      }
    });
  }

  function openForStar(snapshot, theme, viaKeyboard = false, ambientOn = true) {
    if (!snapshot || !Array.isArray(snapshot.bodies)) return false;
    const star0 = snapshot.bodies.find((b) => b.isStar);
    if (!star0) return false;
    const switching = open && mode !== "star";
    mode = "star";
    currentBodyId = star0.id;
    if (onTuneHover) onTuneHover(null);

    if (switching) {
      if (swapTimer) clearTimeout(swapTimer);
      if (isReducedMotion()) {
        applyStarToDom(snapshot, theme, ambientOn);
        if (viaKeyboard) starMassSlider.focus();
        return true;
      }
      bodyWrap.classList.add("is-swapping");
      swapTimer = setTimeout(() => {
        applyStarToDom(snapshot, theme, ambientOn);
        bodyWrap.classList.remove("is-swapping");
        if (viaKeyboard) starMassSlider.focus();
      }, 75);
      return true;
    }

    open = true;
    applyStarToDom(snapshot, theme, ambientOn);
    el.hidden = false;
    requestAnimationFrame(() => {
      if (!open || mode !== "star") return;
      el.classList.add("is-open");
      if (viaKeyboard) {
        starMassSlider.focus();
      } else {
        el.focus({ preventScroll: true });
      }
    });
    return true;
  }

  function update(snapshot, theme, ambientOn) {
    if (!open || !snapshot) return;
    if (mode === "star") {
      const ok = applyStarToDom(snapshot, theme, ambientOn);
      if (!ok) close(false);
      return;
    }
    if (!currentBodyId) return;
    const body = snapshot.bodies.find((b) => b.id === currentBodyId && !b.isStar);
    if (!body) {
      close(false);
      return;
    }
    applyBodyToDom(body, snapshot, theme, false);
  }

  function close(returnFocusToCanvas = true) {
    if (!open) return false;
    commitStarMassDrag();
    if (swapTimer) {
      clearTimeout(swapTimer);
      swapTimer = null;
      bodyWrap.classList.remove("is-swapping");
    }
    open = false;
    mode = null;
    currentBodyId = null;
    if (onTuneHover) onTuneHover(null);
    el.classList.remove("is-open");
    const delay = isReducedMotion() ? 150 : 250;
    setTimeout(() => {
      if (!open) el.hidden = true;
    }, delay);
    if (onClose) onClose(returnFocusToCanvas);
    return true;
  }

  return {
    openForBody,
    openForStar,
    update,
    close,
    syncLayout: () => {
      if (open && mode === "world") requestAnimationFrame(syncTuneThumb);
    },
    isOpen: () => open,
    getMode: () => mode,
    getSelectedBodyId: () => currentBodyId,
    getRect: () => (open && !el.hidden ? el.getBoundingClientRect() : null),
    getLayoutHeight: () => (open && !el.hidden ? (el.offsetHeight || el.scrollHeight || (mode === "star" ? 385 : 600)) : 0)
  };
}
