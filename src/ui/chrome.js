/**
 * CARILLON v1.0 — Observatory Chrome (Wide 3-Plaque & Compact 4-Slot + Sheets)
 * Implements UX_SPEC_CARILLON.md §5–§11: Top plaques, Dock, Sky/Scale popovers,
 * Compact More/Sky sheets, Single Whisper slot, Tooltips, Edge Chevrons, Restore.
 * Zero innerHTML. Named exports only.
 */

import { STRINGS, getCopy, formatCopy, speedKeyFor } from "./copy.js";
import { createIcon } from "./icons.js";
import { attachFocusTrap } from "./dialogs.js";
import { getArmDirection, clampArmBAngleDeg } from "../engine/meridian.js";

const PRESET_ORDER = Object.freeze([
  "winter_solstice",
  "keplers_chord",
  "figure8_waltz",
  "binary_hearth",
  "open_sky"
]);

const SCALE_ORDER = Object.freeze([
  "lydian",
  "dorian",
  "pentatonic",
  "hirajoshi",
  "just"
]);

const SPEED_DETENTS = Object.freeze([0.25, 0.5, 1, 2, 4]);

// SVGElement does not implement HTMLElement.prototype.hidden — always toggle the DOM attribute!
function setNodeHidden(el, shouldHide) {
  if (!el) return;
  if (shouldHide) {
    el.setAttribute("hidden", "");
  } else {
    el.removeAttribute("hidden");
  }
}

// ── Tooltip Manager (WCAG 1.4.13: 600ms hover / instant focus-visible, never touch) ──
export function createTooltipManager(tooltipEl) {
  let showTimer = null;
  let hideTimer = null;
  let currentAnchor = null;
  let isVisible = false;

  function clearTimers() {
    if (showTimer !== null) {
      clearTimeout(showTimer);
      showTimer = null;
    }
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function hide() {
    clearTimers();
    if (!isVisible && tooltipEl.hidden) return false;
    isVisible = false;
    if (currentAnchor) {
      currentAnchor.removeAttribute("aria-describedby");
      currentAnchor = null;
    }
    tooltipEl.classList.remove("is-visible");
    tooltipEl.hidden = true;
    tooltipEl.style.left = "0px";
    tooltipEl.style.top = "0px";
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.remove("has-dock-tooltip");
    }
    return true;
  }

  function positionFor(anchor) {
    // Reset prior coordinates before measuring so a reused tooltip never collapses against a stale viewport edge
    tooltipEl.style.left = "0px";
    tooltipEl.style.top = "0px";

    const rect = anchor.getBoundingClientRect();
    const tipRect = tooltipEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(8, Math.min(vw - tipRect.width - 8, left));

    // Top plaques place below; dock/lower elements place above; flip to stay >= 8px inside viewport
    const preferBelow = rect.top < vh * 0.35;
    let top = preferBelow ? rect.bottom + 8 : rect.top - tipRect.height - 8;
    if (top < 8) top = rect.bottom + 8;
    if (top + tipRect.height > vh - 8) top = Math.max(8, rect.top - tipRect.height - 8);

    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
    return { preferBelow };
  }

  function show(anchor, getText, shortcut) {
    clearTimers();
    const baseText = typeof getText === "function" ? getText() : String(getText || "");
    if (!baseText) return;
    const fullText = shortcut ? `${baseText} (${shortcut})` : baseText;
    if (currentAnchor && currentAnchor !== anchor) {
      currentAnchor.removeAttribute("aria-describedby");
    }
    currentAnchor = anchor;
    tooltipEl.textContent = fullText;
    tooltipEl.hidden = false;
    const placed = positionFor(anchor);
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.toggle("has-dock-tooltip", !placed.preferBelow);
    }
    anchor.setAttribute("aria-describedby", tooltipEl.id);
    isVisible = true;
    requestAnimationFrame(() => {
      if (isVisible) tooltipEl.classList.add("is-visible");
    });
  }

  tooltipEl.addEventListener("pointerenter", () => clearTimers());
  tooltipEl.addEventListener("pointerleave", () => {
    hideTimer = setTimeout(hide, 120);
  });
  window.addEventListener("resize", () => {
    hide();
  });

  function attach(anchor, getText, shortcut = "") {
    if (shortcut) {
      anchor.setAttribute("aria-keyshortcuts", shortcut);
    }
    anchor.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      clearTimers();
      showTimer = setTimeout(() => show(anchor, getText, shortcut), 600);
    });
    anchor.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "touch") return;
      clearTimers();
      hideTimer = setTimeout(hide, 120);
    });
    anchor.addEventListener("focus", () => {
      try {
        if (anchor.matches(":focus-visible")) {
          show(anchor, getText, shortcut);
        }
      } catch {
        // ignore
      }
    });
    anchor.addEventListener("blur", () => {
      hide();
    });
    anchor.addEventListener("pointerdown", () => {
      hide();
    });
  }

  return {
    attach,
    hide,
    isVisible: () => isVisible
  };
}

// ── Segmented Control Helper ─────────────────────────────────────────────────
function buildSegmented({ ariaLabel, options, tooltip, onSelect, fullWidth = false }) {
  const group = document.createElement("div");
  group.className = fullWidth ? "seg-control seg-full" : "seg-control";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", ariaLabel);

  const thumb = document.createElement("div");
  thumb.className = "seg-thumb";
  thumb.setAttribute("aria-hidden", "true");
  group.appendChild(thumb);

  const buttons = new Map();
  options.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", "false");
    btn.setAttribute("aria-label", opt.aria);
    btn.textContent = opt.label;
    btn.dataset.value = opt.value;
    btn.tabIndex = idx === 0 ? 0 : -1;
    btn.addEventListener("click", () => {
      if (btn.getAttribute("aria-disabled") === "true") return;
      onSelect(opt.value);
    });
    if (tooltip && opt.getTip) {
      tooltip.attach(btn, opt.getTip, opt.shortcut || "");
    }
    group.appendChild(btn);
    buttons.set(opt.value, btn);
  });

  group.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const enabled = options.filter((o) => buttons.get(o.value).getAttribute("aria-disabled") !== "true");
    if (enabled.length < 2) return;
    const curIdx = Math.max(0, enabled.findIndex((o) => buttons.get(o.value) === document.activeElement));
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
    const next = enabled[(curIdx + delta + enabled.length) % enabled.length];
    buttons.get(next.value).focus();
    onSelect(next.value);
  });

  function syncThumb() {
    const sel = group.querySelector(".seg-btn.is-selected");
    if (!sel || sel.offsetWidth === 0) {
      group.removeAttribute("data-thumb-ready");
      return;
    }
    thumb.style.width = `${sel.offsetWidth}px`;
    thumb.style.transform = `translateX(${sel.offsetLeft}px)`;
    group.setAttribute("data-thumb-ready", "true");
  }

  function setValue(val, disabledValues = null) {
    let anySelected = false;
    for (const opt of options) {
      const btn = buttons.get(opt.value);
      const selected = val !== null && val !== undefined && opt.value === val;
      if (selected) anySelected = true;
      const disabled = disabledValues ? disabledValues.has(opt.value) : false;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", selected ? "true" : "false");
      btn.setAttribute("aria-disabled", disabled ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
    }
    if (!anySelected && options.length > 0) {
      const firstEnabled = options.find((o) => !disabledValues || !disabledValues.has(o.value)) || options[0];
      buttons.get(firstEnabled.value).tabIndex = 0;
    }
    syncThumb();
  }

  return { group, buttons, setValue, syncThumb };
}

// ── Speed Control Helper ─────────────────────────────────────────────────────
function buildSpeedControl({ tooltip, onSpeedIndexChange, flexReadout = false }) {
  const wrap = document.createElement("div");
  wrap.className = "speed-control";

  const minusBtn = document.createElement("button");
  minusBtn.type = "button";
  minusBtn.className = "btn-icon";
  minusBtn.tabIndex = -1;
  minusBtn.setAttribute("aria-hidden", "true");
  minusBtn.appendChild(createIcon("minus", 20));

  const readout = document.createElement("div");
  readout.className = flexReadout ? "speed-readout speed-readout-flex" : "speed-readout";
  readout.tabIndex = 0;
  readout.setAttribute("role", "slider");
  readout.setAttribute("aria-label", STRINGS["ctl.speed.label.aria"]);
  readout.setAttribute("aria-valuemin", "0");
  readout.setAttribute("aria-valuemax", String(SPEED_DETENTS.length - 1));
  readout.setAttribute("aria-valuenow", "2");
  readout.setAttribute("aria-valuetext", STRINGS["ctl.speed.1.label.aria"]);
  readout.textContent = STRINGS["ctl.speed.1.label"];
  tooltip.attach(readout, () => STRINGS["ctl.speed.tip"]);

  const plusBtn = document.createElement("button");
  plusBtn.type = "button";
  plusBtn.className = "btn-icon";
  plusBtn.tabIndex = -1;
  plusBtn.setAttribute("aria-hidden", "true");
  plusBtn.appendChild(createIcon("plus", 20));

  let currentIdx = 2;
  minusBtn.addEventListener("click", () => {
    if (currentIdx > 0) onSpeedIndexChange(currentIdx - 1);
  });
  plusBtn.addEventListener("click", () => {
    if (currentIdx < SPEED_DETENTS.length - 1) onSpeedIndexChange(currentIdx + 1);
  });

  readout.addEventListener("keydown", (e) => {
    let next = currentIdx;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "PageDown") {
      next = Math.max(0, currentIdx - 1);
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "PageUp") {
      next = Math.min(SPEED_DETENTS.length - 1, currentIdx + 1);
    } else if (e.key === "Home") {
      next = 0;
    } else if (e.key === "End") {
      next = SPEED_DETENTS.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    if (next !== currentIdx) onSpeedIndexChange(next);
  });

  wrap.appendChild(minusBtn);
  wrap.appendChild(readout);
  wrap.appendChild(plusBtn);

  function setSpeed(speedVal) {
    const idx = SPEED_DETENTS.indexOf(speedVal);
    currentIdx = idx >= 0 ? idx : 2;
    const key = speedKeyFor(SPEED_DETENTS[currentIdx]);
    readout.textContent = STRINGS[`ctl.speed.${key}.label`];
    readout.setAttribute("aria-valuenow", String(currentIdx));
    readout.setAttribute("aria-valuetext", STRINGS[`ctl.speed.${key}.label.aria`]);
    minusBtn.setAttribute("aria-disabled", currentIdx === 0 ? "true" : "false");
    plusBtn.setAttribute("aria-disabled", currentIdx === SPEED_DETENTS.length - 1 ? "true" : "false");
  }

  return { wrap, readout, setSpeed };
}

export function createChromeController({
  topBar,
  dockBar,
  restoreWrap,
  whisperSlot,
  edgeChevronsEl,
  armHandleEl = null,
  starFocusEl = null,
  popoverLayer,
  sheetScrim,
  sheetLayer,
  liveRegion,
  tooltip,
  isWide,
  isReducedMotion,
  maxBodies,
  actions
}) {
  let latestState = {
    presetId: "winter_solstice",
    physicsMode: "clockwork",
    clockworkAvailable: true,
    scaleId: "lydian",
    theme: "midnight",
    paused: false,
    reversed: false,
    speed: 1,
    volume: 0.8,
    audioState: "locked",
    bodyCount: 5,
    worldCount: 4,
    anySolo: false,
    hasLaunchedWorld: false,
    contemplating: false,
    inspectorOpen: false,
    slingActive: false,
    modalOpen: false,
    cardVeilOpen: false,
    armDragging: false,
    secondArm: { enabled: false, angleDeg: 180 }
  };

  const segmentedInstances = [];
  let openPopover = null; // { kind: "sky"|"scale", el, trigger, outsideHandler }
  let openSheet = null;   // { kind: "more"|"sky", el, cleanupTrap, invoker }
  let wideMode = isWide();

  // Settle intro animations cleanly after 1100ms so Contemplation transitions take over
  setTimeout(() => {
    document.body.classList.add("chrome-settled");
  }, 1150);

  // ── Live Region Announcer (discrete events only, never chimes!) ───────────
  let liveToggle = false;
  function announce(message) {
    if (!message || !liveRegion) return;
    liveToggle = !liveToggle;
    liveRegion.textContent = "";
    requestAnimationFrame(() => {
      liveRegion.textContent = liveToggle ? message : `${message}\u200B`;
    });
  }

  // ── WIDE TOP-LEFT PLAQUE ──────────────────────────────────────────────────
  const topLeftPlaque = document.createElement("div");
  topLeftPlaque.className = "plaque plaque-top-left";
  topLeftPlaque.setAttribute("data-chrome", "");

  const wordmarkWide = document.createElement("span");
  wordmarkWide.className = "t1-wordmark";
  wordmarkWide.textContent = STRINGS["app.title"];

  const tlDivider = document.createElement("span");
  tlDivider.className = "plaque-divider";
  tlDivider.setAttribute("aria-hidden", "true");

  const presetBtnWide = document.createElement("button");
  presetBtnWide.type = "button";
  presetBtnWide.className = "preset-trigger";
  presetBtnWide.setAttribute("aria-haspopup", "listbox");
  presetBtnWide.setAttribute("aria-expanded", "false");
  presetBtnWide.setAttribute("aria-label", STRINGS["ctl.preset.label.aria"]);

  const presetTitleRowWide = document.createElement("span");
  presetTitleRowWide.className = "preset-trigger-title-row";
  const presetTitleWide = document.createElement("span");
  presetTitleWide.className = "t2-title";
  presetTitleWide.textContent = STRINGS["preset.winter_solstice.title"];
  const presetChevronWide = createIcon("chevron-down", 16, "preset-chevron");
  presetTitleRowWide.appendChild(presetTitleWide);
  presetTitleRowWide.appendChild(presetChevronWide);

  const presetNoteWide = document.createElement("span");
  presetNoteWide.className = "t3-note preset-trigger-note";
  presetNoteWide.textContent = STRINGS["preset.winter_solstice.note"];

  presetBtnWide.appendChild(presetTitleRowWide);
  presetBtnWide.appendChild(presetNoteWide);
  presetBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    toggleSkyMenu(presetBtnWide);
  });
  tooltip.attach(presetBtnWide, () => STRINGS["ctl.preset.tip"]);

  topLeftPlaque.appendChild(wordmarkWide);
  topLeftPlaque.appendChild(tlDivider);
  topLeftPlaque.appendChild(presetBtnWide);

  // ── WIDE TOP-RIGHT PLAQUE ─────────────────────────────────────────────────
  const topRightPlaque = document.createElement("div");
  topRightPlaque.className = "plaque plaque-top-right";
  topRightPlaque.setAttribute("data-chrome", "");

  const savePostcardBtnWide = document.createElement("button");
  savePostcardBtnWide.type = "button";
  savePostcardBtnWide.className = "btn-text";
  savePostcardBtnWide.textContent = STRINGS["ctl.save.label"];
  savePostcardBtnWide.setAttribute("aria-label", STRINGS["ctl.save.label.aria"]);
  savePostcardBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onSavePostcard(savePostcardBtnWide);
  });
  tooltip.attach(savePostcardBtnWide, () => STRINGS["ctl.save.tip"]);

  const shareSkyBtnWide = document.createElement("button");
  shareSkyBtnWide.type = "button";
  shareSkyBtnWide.className = "btn-text";
  shareSkyBtnWide.textContent = STRINGS["ctl.share.label"];
  shareSkyBtnWide.setAttribute("aria-label", STRINGS["ctl.share.label.aria"]);
  shareSkyBtnWide.setAttribute("aria-haspopup", "dialog");
  shareSkyBtnWide.setAttribute("aria-expanded", "false");
  shareSkyBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onShareSky(shareSkyBtnWide);
  });
  tooltip.attach(shareSkyBtnWide, () => getCopy("ctl.share.tip_v11"));

  const trGroup = document.createElement("div");
  trGroup.className = "ctl-group";
  trGroup.appendChild(savePostcardBtnWide);
  trGroup.appendChild(shareSkyBtnWide);

  const trDiv1 = document.createElement("span");
  trDiv1.className = "plaque-divider";
  trDiv1.setAttribute("aria-hidden", "true");

  const themeSegWide = buildSegmented({
    ariaLabel: STRINGS["ctl.theme.label.aria"],
    tooltip,
    options: [
      {
        value: "midnight",
        label: STRINGS["ctl.theme.midnight.label"],
        aria: STRINGS["ctl.theme.midnight.label.aria"],
        getTip: () => STRINGS["ctl.theme.midnight.tip"],
        shortcut: "T"
      },
      {
        value: "daylight",
        label: STRINGS["ctl.theme.daylight.label"],
        aria: STRINGS["ctl.theme.daylight.label.aria"],
        getTip: () => STRINGS["ctl.theme.daylight.tip"],
        shortcut: "T"
      }
    ],
    onSelect: (val) => {
      actions.onControlActivated();
      actions.onSetTheme(val);
    }
  });
  segmentedInstances.push(themeSegWide);

  const trDiv2 = document.createElement("span");
  trDiv2.className = "plaque-divider";
  trDiv2.setAttribute("aria-hidden", "true");

  const hideBtnWide = document.createElement("button");
  hideBtnWide.type = "button";
  hideBtnWide.className = "btn-icon";
  hideBtnWide.setAttribute("aria-label", STRINGS["ctl.hide.label.aria"]);
  hideBtnWide.appendChild(createIcon("hide", 20));
  hideBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onSetContemplation(true);
  });
  tooltip.attach(hideBtnWide, () => STRINGS["ctl.hide.tip"], "C");

  topRightPlaque.appendChild(trGroup);
  topRightPlaque.appendChild(trDiv1);
  topRightPlaque.appendChild(themeSegWide.group);
  topRightPlaque.appendChild(trDiv2);
  topRightPlaque.appendChild(hideBtnWide);

  // ── COMPACT TOP PLAQUES ───────────────────────────────────────────────────
  const presetPlaqueCompact = document.createElement("button");
  presetPlaqueCompact.type = "button";
  presetPlaqueCompact.className = "plaque plaque-compact-preset";
  presetPlaqueCompact.setAttribute("data-chrome", "");
  presetPlaqueCompact.setAttribute("aria-haspopup", "dialog");
  presetPlaqueCompact.setAttribute("aria-expanded", "false");
  presetPlaqueCompact.setAttribute("aria-label", STRINGS["ctl.preset.label.aria"]);

  const wordmarkCompact = document.createElement("span");
  wordmarkCompact.className = "t1-wordmark";
  wordmarkCompact.textContent = STRINGS["app.title"];

  const compactPresetRow = document.createElement("span");
  compactPresetRow.className = "compact-preset-row";
  const presetTitleCompact = document.createElement("span");
  presetTitleCompact.className = "t2-title";
  presetTitleCompact.textContent = STRINGS["preset.winter_solstice.title"];
  const presetChevronCompact = createIcon("chevron-down", 16, "preset-chevron");
  compactPresetRow.appendChild(presetTitleCompact);
  compactPresetRow.appendChild(presetChevronCompact);

  presetPlaqueCompact.appendChild(wordmarkCompact);
  presetPlaqueCompact.appendChild(compactPresetRow);
  presetPlaqueCompact.addEventListener("click", () => {
    actions.onControlActivated();
    openSkySheet(presetPlaqueCompact);
  });

  const hidePlaqueCompact = document.createElement("div");
  hidePlaqueCompact.className = "plaque plaque-compact-hide";
  hidePlaqueCompact.setAttribute("data-chrome", "");
  const hideBtnCompact = document.createElement("button");
  hideBtnCompact.type = "button";
  hideBtnCompact.className = "btn-icon";
  hideBtnCompact.setAttribute("aria-label", STRINGS["ctl.hide.label.aria"]);
  hideBtnCompact.appendChild(createIcon("hide", 20));
  hideBtnCompact.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onSetContemplation(true);
  });
  hidePlaqueCompact.appendChild(hideBtnCompact);

  topBar.appendChild(topLeftPlaque);
  topBar.appendChild(topRightPlaque);
  topBar.appendChild(presetPlaqueCompact);
  topBar.appendChild(hidePlaqueCompact);

  // ── WIDE DOCK PLAQUE ──────────────────────────────────────────────────────
  const dockWide = document.createElement("div");
  dockWide.className = "plaque plaque-dock plaque-dock-wide";
  dockWide.setAttribute("data-chrome", "");

  // Group 1: Time (Play/Pause, Reverse, Speed)
  const timeGroupWide = document.createElement("div");
  timeGroupWide.className = "ctl-group";

  const playBtnWide = document.createElement("button");
  playBtnWide.type = "button";
  playBtnWide.className = "btn-icon";
  const playIconWide = createIcon("play", 20);
  const pauseIconWide = createIcon("pause", 20);
  setNodeHidden(playIconWide, true);
  playBtnWide.appendChild(pauseIconWide);
  playBtnWide.appendChild(playIconWide);
  playBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onTogglePlay();
  });
  tooltip.attach(
    playBtnWide,
    () => (latestState.paused ? STRINGS["ctl.play.tip"] : STRINGS["ctl.pause.tip"]),
    "Space"
  );

  const reverseBtnWide = document.createElement("button");
  reverseBtnWide.type = "button";
  reverseBtnWide.className = "btn-icon";
  reverseBtnWide.setAttribute("aria-label", STRINGS["ctl.reverse.label.aria"]);
  reverseBtnWide.setAttribute("aria-pressed", "false");
  reverseBtnWide.appendChild(createIcon("reverse", 20));
  reverseBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onToggleReverse();
  });
  tooltip.attach(reverseBtnWide, () => STRINGS["ctl.reverse.tip"], "R");

  const speedWide = buildSpeedControl({
    tooltip,
    onSpeedIndexChange: (idx) => {
      actions.onControlActivated();
      actions.onSetSpeed(SPEED_DETENTS[idx]);
    }
  });

  timeGroupWide.appendChild(playBtnWide);
  timeGroupWide.appendChild(reverseBtnWide);
  timeGroupWide.appendChild(speedWide.wrap);

  // Group 2: Orbit style
  const modeSegWide = buildSegmented({
    ariaLabel: STRINGS["ctl.mode.label.aria"],
    tooltip,
    options: [
      {
        value: "clockwork",
        label: STRINGS["ctl.mode.clockwork.label"],
        aria: STRINGS["ctl.mode.clockwork.label.aria"],
        getTip: () =>
          latestState.clockworkAvailable
            ? STRINGS["ctl.mode.clockwork.tip"]
            : STRINGS["ctl.mode.clockwork.tip_unavailable"],
        shortcut: "G"
      },
      {
        value: "gravity",
        label: STRINGS["ctl.mode.gravity.label"],
        aria: STRINGS["ctl.mode.gravity.label.aria"],
        getTip: () => STRINGS["ctl.mode.gravity.tip"],
        shortcut: "G"
      }
    ],
    onSelect: (val) => {
      actions.onControlActivated();
      actions.onSetPhysicsMode(val);
    }
  });
  segmentedInstances.push(modeSegWide);

  // Group 3: Scale select
  const scaleBtnWide = document.createElement("button");
  scaleBtnWide.type = "button";
  scaleBtnWide.className = "btn-text btn-scale-select";
  scaleBtnWide.setAttribute("aria-haspopup", "listbox");
  scaleBtnWide.setAttribute("aria-expanded", "false");
  scaleBtnWide.setAttribute("aria-label", STRINGS["ctl.scale.label.aria"]);
  const scaleLabelWide = document.createElement("span");
  scaleLabelWide.textContent = STRINGS["scale.lydian.label"];
  scaleBtnWide.appendChild(scaleLabelWide);
  scaleBtnWide.appendChild(createIcon("chevron-down", 16, "preset-chevron"));
  scaleBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    toggleScaleMenu(scaleBtnWide);
  });
  tooltip.attach(scaleBtnWide, () => STRINGS["ctl.scale.tip"]);

  // Group 4: Sound + Volume
  const soundGroupWide = document.createElement("div");
  soundGroupWide.className = "ctl-group ctl-group-sound";

  const soundBtnWide = document.createElement("button");
  soundBtnWide.type = "button";
  soundBtnWide.className = "btn-text btn-sound-wide";
  const soundIconOnWide = createIcon("speaker-on", 20);
  const soundIconOffWide = createIcon("speaker-off", 20);
  setNodeHidden(soundIconOnWide, true);
  const soundTextWide = document.createElement("span");
  soundTextWide.textContent = STRINGS["ctl.sound.off.label"];
  soundBtnWide.appendChild(soundIconOnWide);
  soundBtnWide.appendChild(soundIconOffWide);
  soundBtnWide.appendChild(soundTextWide);
  soundBtnWide.addEventListener("click", () => {
    if (soundBtnWide.getAttribute("aria-disabled") === "true") return;
    actions.onToggleSound();
  });
  tooltip.attach(
    soundBtnWide,
    () => {
      if (latestState.audioState === "unavailable") return STRINGS["notice.no_audio"];
      return latestState.audioState === "running"
        ? STRINGS["ctl.sound.on.tip"]
        : STRINGS["ctl.sound.off.tip"];
    },
    "M"
  );

  const volWrapWide = document.createElement("div");
  volWrapWide.className = "range-wrap range-wrap-volume";
  const volSliderWide = document.createElement("input");
  volSliderWide.type = "range";
  volSliderWide.className = "ui-range";
  volSliderWide.min = "0";
  volSliderWide.max = "100";
  volSliderWide.step = "1";
  volSliderWide.value = "80";
  volSliderWide.setAttribute("aria-label", STRINGS["ctl.volume.label.aria"]);
  volSliderWide.setAttribute("aria-valuetext", formatCopy("ctl.volume.valuetext", { percent: 80 }));
  volSliderWide.style.setProperty("--range-pct", "80%");
  volSliderWide.addEventListener("input", () => {
    const pct = Number(volSliderWide.value);
    actions.onSetVolume(pct / 100);
  });
  tooltip.attach(volSliderWide, () => STRINGS["ctl.volume.tip"]);
  volWrapWide.appendChild(volSliderWide);

  soundGroupWide.appendChild(soundBtnWide);
  soundGroupWide.appendChild(volWrapWide);

  // Group 5: Worlds (Add World + Reset Sky)
  const worldsGroupWide = document.createElement("div");
  worldsGroupWide.className = "ctl-group";

  const addWorldBtnWide = document.createElement("button");
  addWorldBtnWide.type = "button";
  addWorldBtnWide.className = "btn-text has-icon";
  addWorldBtnWide.appendChild(createIcon("add", 20));
  const addWorldTextWide = document.createElement("span");
  addWorldTextWide.textContent = STRINGS["ctl.add.label"];
  addWorldBtnWide.appendChild(addWorldTextWide);
  addWorldBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    if (addWorldBtnWide.getAttribute("aria-disabled") === "true") {
      actions.onSkyFullNotice();
      return;
    }
    actions.onQuickAddWorld();
  });
  tooltip.attach(
    addWorldBtnWide,
    () => (latestState.bodyCount >= maxBodies ? STRINGS["ctl.add.tip_full"] : STRINGS["ctl.add.tip"]),
    "A"
  );

  const resetBtnWide = document.createElement("button");
  resetBtnWide.type = "button";
  resetBtnWide.className = "btn-icon";
  resetBtnWide.setAttribute("aria-label", STRINGS["ctl.reset.label.aria"]);
  resetBtnWide.appendChild(createIcon("reset", 20));
  resetBtnWide.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onResetSky();
  });
  // Reset Sky has NO single-key shortcut (DECLO R5)
  tooltip.attach(resetBtnWide, () => STRINGS["ctl.reset.tip"]);

  worldsGroupWide.appendChild(addWorldBtnWide);
  worldsGroupWide.appendChild(resetBtnWide);

  const makeDiv = () => {
    const d = document.createElement("span");
    d.className = "plaque-divider";
    d.setAttribute("aria-hidden", "true");
    return d;
  };

  dockWide.appendChild(timeGroupWide);
  dockWide.appendChild(makeDiv());
  dockWide.appendChild(modeSegWide.group);
  dockWide.appendChild(makeDiv());
  dockWide.appendChild(scaleBtnWide);
  dockWide.appendChild(makeDiv());
  dockWide.appendChild(soundGroupWide);
  dockWide.appendChild(makeDiv());
  dockWide.appendChild(worldsGroupWide);

  // ── COMPACT 4-SLOT DOCK (Play, Sound, Orbit style, More — 333px) ──────────
  const dockCompact = document.createElement("div");
  dockCompact.className = "plaque plaque-dock plaque-dock-compact";
  dockCompact.setAttribute("data-chrome", "");

  const playBtnCompact = document.createElement("button");
  playBtnCompact.type = "button";
  playBtnCompact.className = "btn-icon";
  const playIconCompact = createIcon("play", 20);
  const pauseIconCompact = createIcon("pause", 20);
  setNodeHidden(playIconCompact, true);
  playBtnCompact.appendChild(pauseIconCompact);
  playBtnCompact.appendChild(playIconCompact);
  playBtnCompact.addEventListener("click", () => {
    actions.onControlActivated();
    actions.onTogglePlay();
  });

  const soundBtnCompact = document.createElement("button");
  soundBtnCompact.type = "button";
  soundBtnCompact.className = "btn-icon btn-sound-compact";
  const soundIconOnCompact = createIcon("speaker-on", 20);
  const soundIconOffCompact = createIcon("speaker-off", 20);
  setNodeHidden(soundIconOnCompact, true);
  soundBtnCompact.appendChild(soundIconOnCompact);
  soundBtnCompact.appendChild(soundIconOffCompact);
  soundBtnCompact.addEventListener("click", () => {
    if (soundBtnCompact.getAttribute("aria-disabled") === "true") return;
    actions.onToggleSound();
  });

  const modeSegCompact = buildSegmented({
    ariaLabel: STRINGS["ctl.mode.label.aria"],
    tooltip,
    options: [
      {
        value: "clockwork",
        label: STRINGS["ctl.mode.clockwork.label"],
        aria: STRINGS["ctl.mode.clockwork.label.aria"],
        getTip: () =>
          latestState.clockworkAvailable
            ? STRINGS["ctl.mode.clockwork.tip"]
            : STRINGS["ctl.mode.clockwork.tip_unavailable"]
      },
      {
        value: "gravity",
        label: STRINGS["ctl.mode.gravity.label"],
        aria: STRINGS["ctl.mode.gravity.label.aria"],
        getTip: () => STRINGS["ctl.mode.gravity.tip"]
      }
    ],
    onSelect: (val) => {
      actions.onControlActivated();
      actions.onSetPhysicsMode(val);
    }
  });
  segmentedInstances.push(modeSegCompact);

  const moreBtnCompact = document.createElement("button");
  moreBtnCompact.type = "button";
  moreBtnCompact.className = "btn-icon";
  moreBtnCompact.setAttribute("aria-label", STRINGS["ctl.more.label.aria"]);
  moreBtnCompact.setAttribute("aria-haspopup", "dialog");
  moreBtnCompact.setAttribute("aria-expanded", "false");
  moreBtnCompact.appendChild(createIcon("more", 20));
  moreBtnCompact.addEventListener("click", () => {
    actions.onControlActivated();
    openMoreSheet(moreBtnCompact);
  });
  tooltip.attach(moreBtnCompact, () => STRINGS["ctl.more.tip"]);

  const gap4 = document.createElement("span");
  gap4.className = "compact-gap-4";
  gap4.setAttribute("aria-hidden", "true");
  const gap8a = document.createElement("span");
  gap8a.className = "compact-gap-8";
  gap8a.setAttribute("aria-hidden", "true");
  const gap8b = document.createElement("span");
  gap8b.className = "compact-gap-8";
  gap8b.setAttribute("aria-hidden", "true");

  dockCompact.appendChild(playBtnCompact);
  dockCompact.appendChild(gap4);
  dockCompact.appendChild(soundBtnCompact);
  dockCompact.appendChild(gap8a);
  dockCompact.appendChild(modeSegCompact.group);
  dockCompact.appendChild(gap8b);
  dockCompact.appendChild(moreBtnCompact);

  dockBar.appendChild(dockWide);
  dockBar.appendChild(dockCompact);

  // ── RESTORE BUTTON (Contemplation Mode) ───────────────────────────────────
  const restorePlaque = document.createElement("div");
  restorePlaque.className = "plaque plaque-restore";
  restorePlaque.setAttribute("data-chrome", "");
  restorePlaque.hidden = true;
  const restoreBtn = document.createElement("button");
  restoreBtn.type = "button";
  restoreBtn.className = "btn-icon";
  restoreBtn.setAttribute("aria-label", STRINGS["ctl.show.label.aria"]);
  restoreBtn.appendChild(createIcon("show", 20));
  restoreBtn.addEventListener("click", () => actions.onSetContemplation(false));
  tooltip.attach(restoreBtn, () => STRINGS["ctl.show.tip"], "C");
  restorePlaque.appendChild(restoreBtn);
  restoreWrap.appendChild(restorePlaque);

  // ── WHISPER SLOT (Strict 4-Level Priority) ────────────────────────────────
  let currentWhisperKind = null;
  let whisperDelayTimer = null;
  let whisperPulseIcon = null;
  let lastWhisperPulseMs = -Infinity;

  function renderWhisperContent(kind) {
    while (whisperSlot.firstChild) whisperSlot.removeChild(whisperSlot.firstChild);
    whisperPulseIcon = null;
    whisperSlot.classList.remove("is-interactive");

    if (!kind) return;

    const plaque = document.createElement("div");
    plaque.className = "whisper-plaque";
    plaque.setAttribute("role", "status");

    if (kind === "audio_unlock") {
      const icon = createIcon("speaker-unlock", 20, "whisper-icon");
      whisperPulseIcon = icon;
      const text = document.createElement("span");
      text.className = "t4-whisper";
      text.textContent = STRINGS["whisper.audio_unlock"];
      plaque.appendChild(icon);
      plaque.appendChild(text);
    } else if (kind === "open_sky") {
      const text = document.createElement("span");
      text.className = "t4-whisper";
      text.textContent = STRINGS["empty.invitation"];
      plaque.appendChild(text);
    } else if (kind === "drag_lesson") {
      const stack = document.createElement("div");
      stack.className = "whisper-copy-stack";
      const line1 = document.createElement("span");
      line1.className = "t4-whisper";
      line1.textContent = STRINGS["whisper.drag_launch"];
      stack.appendChild(line1);
      if (wideMode) {
        plaque.classList.add("is-two-line");
        const line2 = document.createElement("span");
        line2.className = "t5-control whisper-keys-line";
        line2.textContent = STRINGS["whisper.drag_launch_keys"];
        stack.appendChild(line2);
      }
      plaque.appendChild(stack);
    } else if (kind === "solo_chip") {
      plaque.classList.add("is-solo-chip");
      whisperSlot.classList.add("is-interactive");
      const label = document.createElement("span");
      label.className = "t5-control";
      label.textContent = STRINGS["solo.chip.label"];
      label.setAttribute("aria-label", STRINGS["solo.chip.label.aria"]);
      tooltip.attach(label, () => STRINGS["solo.chip.tip"]);

      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "btn-text";
      clearBtn.textContent = STRINGS["solo.chip.clear"];
      clearBtn.setAttribute("aria-label", STRINGS["solo.chip.clear.aria"]);
      clearBtn.addEventListener("click", () => {
        actions.onClearSolo();
      });

      plaque.appendChild(label);
      plaque.appendChild(clearBtn);
    }

    whisperSlot.appendChild(plaque);
  }

  let whisperBootUnlocked = false;
  setTimeout(() => {
    whisperBootUnlocked = true;
    syncWhisper(true);
  }, isReducedMotion() ? 200 : 1200);

  function computeWhisperKind() {
    if (
      latestState.cardVeilOpen ||
      latestState.contemplating ||
      latestState.inspectorOpen ||
      latestState.slingActive ||
      latestState.armDragging ||
      latestState.modalOpen ||
      openPopover ||
      openSheet
    ) {
      return null;
    }
    // Priority 1: Audio unlock while locked (never shown if audio unavailable -> S20)
    if (latestState.audioState === "locked") return "audio_unlock";
    // Priority 2: Open Sky empty invitation (0 orbiting worlds)
    if (latestState.worldCount === 0) return "open_sky";
    // Priority 3: Drag-to-launch lesson until first world launched
    if (!latestState.hasLaunchedWorld) return "drag_lesson";
    // Priority 4: Solo chip while inspector closed & solo active
    if (latestState.anySolo) return "solo_chip";
    return null;
  }

  function syncWhisper(immediate = false) {
    if (!whisperBootUnlocked && latestState.audioState === "locked") return;
    const nextKind = computeWhisperKind();
    if (nextKind === currentWhisperKind && !immediate) return;

    if (whisperDelayTimer !== null) {
      clearTimeout(whisperDelayTimer);
      whisperDelayTimer = null;
    }

    if (!nextKind) {
      currentWhisperKind = null;
      whisperSlot.classList.remove("is-visible");
      whisperDelayTimer = setTimeout(() => {
        if (!currentWhisperKind) {
          whisperSlot.hidden = true;
          renderWhisperContent(null);
        }
      }, isReducedMotion() ? 150 : 240);
      return;
    }

    const wasHidden = whisperSlot.hidden;
    currentWhisperKind = nextKind;
    if (wasHidden && !immediate) {
      whisperDelayTimer = setTimeout(() => {
        if (currentWhisperKind !== nextKind) return;
        renderWhisperContent(nextKind);
        whisperSlot.hidden = false;
        requestAnimationFrame(() => {
          if (currentWhisperKind === nextKind) whisperSlot.classList.add("is-visible");
        });
      }, isReducedMotion() ? 150 : 240);
    } else {
      renderWhisperContent(nextKind);
      whisperSlot.hidden = false;
      requestAnimationFrame(() => {
        if (currentWhisperKind === nextKind) whisperSlot.classList.add("is-visible");
      });
    }
  }

  function pulseWhisperSpeaker(nowMs) {
    if (isReducedMotion() || !whisperPulseIcon || currentWhisperKind !== "audio_unlock") return;
    if (nowMs - lastWhisperPulseMs < 333.33) return;
    lastWhisperPulseMs = nowMs;
    whisperPulseIcon.classList.remove("is-pulsing");
    void whisperPulseIcon.offsetWidth;
    whisperPulseIcon.classList.add("is-pulsing");
  }

  // ── POPOVERS (Wide Sky Menu & Scale Menu) ─────────────────────────────────
  function closePopover(returnFocus = true) {
    if (!openPopover) return false;
    const { el, trigger, outsideHandler, cleanupTrap } = openPopover;
    openPopover = null;
    if (cleanupTrap) cleanupTrap();
    if (outsideHandler) document.removeEventListener("pointerdown", outsideHandler, true);
    if (trigger) trigger.setAttribute("aria-expanded", "false");
    el.classList.remove("is-open");
    const delay = isReducedMotion() ? 150 : 160;
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, delay);
    if (returnFocus && trigger && typeof trigger.focus === "function") {
      try {
        trigger.focus();
      } catch {
        // ignore
      }
    }
    syncWhisper();
    return true;
  }

  function wireListboxNavigation(listEl, onClose) {
    listEl.addEventListener("keydown", (e) => {
      const opts = Array.from(listEl.querySelectorAll("[role='option']"));
      if (opts.length === 0) return;
      const cur = Math.max(0, opts.indexOf(document.activeElement));
      if (e.key === "ArrowDown") {
        e.preventDefault();
        opts[(cur + 1) % opts.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        opts[(cur - 1 + opts.length) % opts.length].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        opts[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        opts[opts.length - 1].focus();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    });
  }

  function buildSkyOptionsList({ showKeys, onPickPreset, onPickImport }) {
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", STRINGS["ctl.preset.label.aria"]);

    let selectedBtn = null;
    PRESET_ORDER.forEach((pid, idx) => {
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = "listbox-option";
      opt.setAttribute("role", "option");
      const isSelected = latestState.presetId === pid;
      opt.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected) selectedBtn = opt;

      const checkSpan = document.createElement("span");
      checkSpan.className = "option-check";
      checkSpan.appendChild(createIcon("check", 16));
      opt.appendChild(checkSpan);

      if (showKeys) {
        const keySpan = document.createElement("span");
        keySpan.className = "option-key t6-micro";
        keySpan.textContent = String(idx + 1);
        keySpan.setAttribute("aria-hidden", "true");
        opt.appendChild(keySpan);
      }

      const body = document.createElement("span");
      body.className = "option-body";
      const t = document.createElement("span");
      t.className = "t2-title";
      t.textContent = STRINGS[`preset.${pid}.title`];
      const n = document.createElement("span");
      n.className = "t3-note";
      n.textContent = STRINGS[`preset.${pid}.note`];
      body.appendChild(t);
      body.appendChild(n);
      opt.appendChild(body);

      opt.addEventListener("click", () => onPickPreset(pid));
      list.appendChild(opt);
    });

    const footerDiv = document.createElement("div");
    footerDiv.className = "popover-footer-divider";
    footerDiv.setAttribute("aria-hidden", "true");

    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "btn-text has-icon popover-footer-btn";
    importBtn.appendChild(createIcon("file", 20));
    const importLbl = document.createElement("span");
    importLbl.textContent = STRINGS["ctl.import.label"];
    importBtn.appendChild(importLbl);
    importBtn.setAttribute("aria-label", STRINGS["ctl.import.label.aria"]);
    tooltip.attach(importBtn, () => STRINGS["ctl.import.tip"]);
    importBtn.addEventListener("click", () => onPickImport());

    const wrapper = document.createElement("div");
    wrapper.appendChild(list);
    wrapper.appendChild(footerDiv);
    wrapper.appendChild(importBtn);

    return { wrapper, list, selectedBtn: selectedBtn || list.querySelector("[role='option']") };
  }

  function toggleSkyMenu(trigger) {
    if (openPopover && openPopover.kind === "sky") {
      closePopover(true);
      return;
    }
    if (openPopover) closePopover(false);

    const pop = document.createElement("div");
    pop.className = "popover popover-sky";

    const { wrapper, list, selectedBtn } = buildSkyOptionsList({
      showKeys: true,
      onPickPreset: (pid) => {
        closePopover(true);
        actions.onLoadPreset(pid);
      },
      onPickImport: () => {
        closePopover(false);
        actions.onRequestFileImport();
      }
    });
    wireListboxNavigation(list, () => closePopover(true));
    pop.appendChild(wrapper);

    const rect = trigger.getBoundingClientRect();
    pop.style.left = `${Math.max(24, Math.round(rect.left))}px`;
    pop.style.top = "88px";

    popoverLayer.appendChild(pop);
    trigger.setAttribute("aria-expanded", "true");

    const outsideHandler = (e) => {
      if (!pop.contains(e.target) && !trigger.contains(e.target)) {
        closePopover(false);
      }
    };
    setTimeout(() => {
      if (openPopover && openPopover.el === pop) {
        document.addEventListener("pointerdown", outsideHandler, true);
      }
    }, 0);

    openPopover = { kind: "sky", el: pop, trigger, outsideHandler };
    syncWhisper();
    requestAnimationFrame(() => {
      if (openPopover && openPopover.el === pop) {
        pop.classList.add("is-open");
        if (selectedBtn) selectedBtn.focus();
      }
    });
  }

  function buildSecondLineControls({ attachTips = true }) {
    const section = document.createElement("div");
    section.className = "arm-section";

    const switchRow = document.createElement("button");
    switchRow.type = "button";
    switchRow.className = "switch-row";
    switchRow.setAttribute("role", "switch");
    switchRow.setAttribute("aria-checked", "false");
    switchRow.setAttribute("aria-label", getCopy("arm.toggle.label.aria"));
    switchRow.setAttribute("aria-keyshortcuts", "E");

    const switchLbl = document.createElement("span");
    switchLbl.className = "t5-control";
    switchLbl.textContent = getCopy("arm.toggle.label");

    const switchRight = document.createElement("span");
    switchRight.className = "switch-right";
    const switchStateText = document.createElement("span");
    switchStateText.className = "t5-control switch-state-text";
    switchStateText.textContent = getCopy("arm.toggle.off");
    const track = document.createElement("span");
    track.className = "switch-track";
    track.setAttribute("aria-hidden", "true");
    const knob = document.createElement("span");
    knob.className = "switch-knob";
    track.appendChild(knob);
    switchRight.appendChild(switchStateText);
    switchRight.appendChild(track);
    switchRow.appendChild(switchLbl);
    switchRow.appendChild(switchRight);
    switchRow.addEventListener("click", () => {
      actions.onControlActivated();
      if (actions.onToggleSecondArm) actions.onToggleSecondArm();
    });
    if (attachTips) {
      tooltip.attach(switchRow, () => getCopy("arm.toggle.tip"), "E");
    }

    const angleBlock = document.createElement("div");
    angleBlock.className = "arm-angle-block";
    angleBlock.hidden = true;

    const angleHeader = document.createElement("div");
    angleHeader.className = "arm-angle-header";
    const angleLbl = document.createElement("span");
    angleLbl.className = "t6-micro";
    angleLbl.textContent = getCopy("arm.angle.label");
    const angleReadout = document.createElement("span");
    angleReadout.className = "t5-control arm-angle-readout";
    angleReadout.textContent = formatCopy("arm.readout.value", { degrees: 180 });
    angleHeader.appendChild(angleLbl);
    angleHeader.appendChild(angleReadout);

    const stopSeg = buildSegmented({
      ariaLabel: getCopy("arm.angle.label.aria"),
      tooltip: attachTips ? tooltip : null,
      fullWidth: true,
      options: [
        {
          value: "180",
          label: getCopy("arm.angle.180.label"),
          aria: getCopy("arm.angle.180.label.aria"),
          getTip: () => getCopy("arm.angle.180.tip")
        },
        {
          value: "120",
          label: getCopy("arm.angle.120.label"),
          aria: getCopy("arm.angle.120.label.aria"),
          getTip: () => getCopy("arm.angle.120.tip")
        },
        {
          value: "90",
          label: getCopy("arm.angle.90.label"),
          aria: getCopy("arm.angle.90.label.aria"),
          getTip: () => getCopy("arm.angle.90.tip")
        }
      ],
      onSelect: (val) => {
        actions.onControlActivated();
        if (actions.onSelectArmStop) actions.onSelectArmStop(Number(val));
      }
    });

    angleBlock.appendChild(angleHeader);
    angleBlock.appendChild(stopSeg.group);
    section.appendChild(switchRow);
    section.appendChild(angleBlock);

    function sync(arm) {
      const enabled = Boolean(arm && arm.enabled);
      const deg = Math.round(clampArmBAngleDeg(arm ? arm.angleDeg : 180));
      switchRow.setAttribute("aria-checked", enabled ? "true" : "false");
      switchStateText.textContent = enabled ? getCopy("arm.toggle.on") : getCopy("arm.toggle.off");
      angleBlock.hidden = !enabled;
      angleReadout.textContent = formatCopy("arm.readout.value", { degrees: deg });
      angleReadout.setAttribute("aria-label", formatCopy("arm.readout.value.aria", { degrees: deg }));
      const stopVal = deg === 180 || deg === 120 || deg === 90 ? String(deg) : null;
      stopSeg.setValue(stopVal);
      if (enabled) {
        requestAnimationFrame(() => stopSeg.syncThumb());
      }
    }

    return { section, switchRow, stopSeg, sync };
  }

  function toggleScaleMenu(trigger) {
    if (openPopover && openPopover.kind === "scale") {
      closePopover(true);
      return;
    }
    if (openPopover) closePopover(false);

    const pop = document.createElement("div");
    pop.className = "popover popover-scale popover-from-bottom";

    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", STRINGS["ctl.scale.label.aria"]);

    let selectedBtn = null;
    SCALE_ORDER.forEach((sid) => {
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = "listbox-option";
      opt.setAttribute("role", "option");
      const isSelected = latestState.scaleId === sid;
      opt.setAttribute("aria-selected", isSelected ? "true" : "false");
      opt.setAttribute("aria-label", STRINGS[`scale.${sid}.label.aria`]);
      if (isSelected) selectedBtn = opt;

      const checkSpan = document.createElement("span");
      checkSpan.className = "option-check";
      checkSpan.appendChild(createIcon("check", 16));
      opt.appendChild(checkSpan);

      const body = document.createElement("span");
      body.className = "option-body";
      const name = document.createElement("span");
      name.className = "t5-control";
      name.textContent = STRINGS[`scale.${sid}.label`];
      const hint = document.createElement("span");
      hint.className = "t3-note";
      hint.textContent = STRINGS[`scale.${sid}.hint`];
      body.appendChild(name);
      body.appendChild(hint);
      opt.appendChild(body);

      opt.addEventListener("click", () => {
        closePopover(true);
        actions.onSetScale(sid);
      });
      list.appendChild(opt);
    });

    wireListboxNavigation(list, () => closePopover(true));
    pop.appendChild(list);

    // v1.1 Second Line section below scale list (UX_SPEC_V1_1 §4.1 — keeps popover open!)
    const armDiv = document.createElement("div");
    armDiv.className = "popover-footer-divider";
    armDiv.setAttribute("aria-hidden", "true");
    pop.appendChild(armDiv);

    const armControls = buildSecondLineControls({ attachTips: true });
    armControls.sync(latestState.secondArm);
    pop.appendChild(armControls.section);

    const rect = trigger.getBoundingClientRect();
    const dockRect = dockWide.getBoundingClientRect();
    const width = 280;
    const left = Math.max(24, Math.min(window.innerWidth - width - 24, rect.left + rect.width / 2 - width / 2));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.bottom = `${Math.round(window.innerHeight - dockRect.top + 8)}px`;

    popoverLayer.appendChild(pop);
    trigger.setAttribute("aria-expanded", "true");

    const cleanupTrap = attachFocusTrap(pop, () => closePopover(true));
    const outsideHandler = (e) => {
      if (!pop.contains(e.target) && !trigger.contains(e.target)) {
        closePopover(false);
      }
    };
    setTimeout(() => {
      if (openPopover && openPopover.el === pop) {
        document.addEventListener("pointerdown", outsideHandler, true);
      }
    }, 0);

    openPopover = {
      kind: "scale",
      el: pop,
      trigger,
      outsideHandler,
      cleanupTrap,
      sync: () => armControls.sync(latestState.secondArm)
    };
    syncWhisper();
    requestAnimationFrame(() => {
      if (openPopover && openPopover.el === pop) {
        pop.classList.add("is-open");
        armControls.sync(latestState.secondArm);
        if (selectedBtn) selectedBtn.focus();
      }
    });
  }

  // ── COMPACT MODAL SHEETS (More Sheet & Sky Sheet) ─────────────────────────
  function closeSheet(returnFocus = true) {
    if (!openSheet) return false;
    const { el, cleanupTrap, invoker } = openSheet;
    openSheet = null;
    if (cleanupTrap) cleanupTrap();
    if (invoker) invoker.setAttribute("aria-expanded", "false");
    el.classList.remove("is-open");
    sheetScrim.classList.remove("is-open");
    const delay = isReducedMotion() ? 150 : 250;
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
      if (!openSheet && sheetLayer.children.length === 0) {
        sheetScrim.hidden = true;
      }
    }, delay);
    if (returnFocus && invoker && typeof invoker.focus === "function") {
      try {
        invoker.focus();
      } catch {
        // ignore
      }
    }
    syncWhisper();
    if (actions.onCompactSheetToggle) actions.onCompactSheetToggle(false, 0);
    return true;
  }

  sheetScrim.addEventListener("click", () => {
    if (openSheet) closeSheet(true);
  });

  function makeSheetShell(ariaLabel, invoker) {
    const sheet = document.createElement("div");
    sheet.className = "sheet-modal";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", ariaLabel);

    const topBar = document.createElement("div");
    topBar.className = "sheet-top-bar";
    const grabber = document.createElement("div");
    grabber.className = "inspector-grabber";
    grabber.setAttribute("aria-hidden", "true");
    topBar.appendChild(grabber);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-icon sheet-close-btn";
    closeBtn.setAttribute("aria-label", STRINGS["sheet.close.aria"]);
    closeBtn.appendChild(createIcon("close", 20));
    closeBtn.addEventListener("click", () => closeSheet(true));
    topBar.appendChild(closeBtn);
    sheet.appendChild(topBar);

    // Drag-to-dismiss on topBar
    let sy = 0;
    let st = 0;
    let dy = 0;
    let dragging = false;
    topBar.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      dragging = true;
      sy = e.clientY;
      st = performance.now();
      dy = 0;
      sheet.classList.add("is-dragging");
      try {
        topBar.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    });
    topBar.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      dy = Math.max(0, e.clientY - sy);
      sheet.style.transform = `translateY(${dy}px)`;
    });
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove("is-dragging");
      sheet.style.transform = "";
      try {
        topBar.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const h = sheet.getBoundingClientRect().height || 520;
      if (dy > h * 0.25 || dy / Math.max(1, performance.now() - st) > 0.5) {
        closeSheet(true);
      }
    };
    topBar.addEventListener("pointerup", endDrag);
    topBar.addEventListener("pointercancel", endDrag);

    return { sheet, closeBtn, invoker };
  }

  function openSkySheet(invoker) {
    if (openSheet) closeSheet(false);
    if (actions.onModalSheetOpened) actions.onModalSheetOpened();
    const { sheet } = makeSheetShell(STRINGS["ctl.preset.label.aria"], invoker);
    const { wrapper, list, selectedBtn } = buildSkyOptionsList({
      showKeys: false,
      onPickPreset: (pid) => {
        closeSheet(true);
        actions.onLoadPreset(pid);
      },
      onPickImport: () => {
        closeSheet(false);
        actions.onRequestFileImport();
      }
    });
    wireListboxNavigation(list, () => closeSheet(true));
    sheet.appendChild(wrapper);

    sheetScrim.hidden = false;
    sheetLayer.appendChild(sheet);
    invoker.setAttribute("aria-expanded", "true");
    const cleanupTrap = attachFocusTrap(sheet, () => closeSheet(true));
    openSheet = { kind: "sky", el: sheet, cleanupTrap, invoker };
    syncWhisper();

    requestAnimationFrame(() => {
      if (!openSheet || openSheet.el !== sheet) return;
      sheetScrim.classList.add("is-open");
      sheet.classList.add("is-open");
      if (selectedBtn) selectedBtn.focus();
      if (actions.onCompactSheetToggle) {
        actions.onCompactSheetToggle(true, sheet.getBoundingClientRect().height);
      }
    });
  }

  function openMoreSheet(invoker) {
    if (openSheet) closeSheet(false);
    if (actions.onModalSheetOpened) actions.onModalSheetOpened();
    const { sheet } = makeSheetShell(STRINGS["sheet.more.aria"], invoker);
    const sections = document.createElement("div");
    sections.className = "sheet-sections";

    // 1. Theme segmented (full width)
    const themeSec = document.createElement("div");
    themeSec.className = "sheet-section";
    const themeSegSheet = buildSegmented({
      ariaLabel: STRINGS["ctl.theme.label.aria"],
      fullWidth: true,
      options: [
        {
          value: "midnight",
          label: STRINGS["ctl.theme.midnight.label"],
          aria: STRINGS["ctl.theme.midnight.label.aria"]
        },
        {
          value: "daylight",
          label: STRINGS["ctl.theme.daylight.label"],
          aria: STRINGS["ctl.theme.daylight.label.aria"]
        }
      ],
      onSelect: (val) => actions.onSetTheme(val)
    });
    themeSegSheet.setValue(latestState.theme);
    themeSec.appendChild(themeSegSheet.group);
    sections.appendChild(themeSec);

    // 2. Speed + Reverse
    const speedSec = document.createElement("div");
    speedSec.className = "sheet-section";
    const speedLbl = document.createElement("span");
    speedLbl.className = "t6-micro";
    speedLbl.textContent = STRINGS["ctl.speed.label"];
    const speedRow = document.createElement("div");
    speedRow.className = "sheet-speed-row";

    const revSheetBtn = document.createElement("button");
    revSheetBtn.type = "button";
    revSheetBtn.className = "btn-icon";
    revSheetBtn.setAttribute("aria-label", STRINGS["ctl.reverse.label.aria"]);
    revSheetBtn.setAttribute("aria-pressed", latestState.reversed ? "true" : "false");
    revSheetBtn.appendChild(createIcon("reverse", 20));
    revSheetBtn.addEventListener("click", () => actions.onToggleReverse());

    const speedSheet = buildSpeedControl({
      tooltip,
      flexReadout: true,
      onSpeedIndexChange: (idx) => actions.onSetSpeed(SPEED_DETENTS[idx])
    });
    speedSheet.setSpeed(latestState.speed);

    speedRow.appendChild(revSheetBtn);
    speedRow.appendChild(speedSheet.wrap);
    speedSec.appendChild(speedLbl);
    speedSec.appendChild(speedRow);
    sections.appendChild(speedSec);

    // 3. Volume
    const volSec = document.createElement("div");
    volSec.className = "sheet-section";
    const volLbl = document.createElement("label");
    volLbl.className = "t6-micro";
    volLbl.htmlFor = "sheet-volume-slider";
    volLbl.textContent = STRINGS["ctl.volume.label"];
    const volWrap = document.createElement("div");
    volWrap.className = "range-wrap range-wrap-full";
    const volSliderSheet = document.createElement("input");
    volSliderSheet.id = "sheet-volume-slider";
    volSliderSheet.type = "range";
    volSliderSheet.className = "ui-range";
    volSliderSheet.min = "0";
    volSliderSheet.max = "100";
    volSliderSheet.step = "1";
    const initPct = Math.round(latestState.volume * 100);
    volSliderSheet.value = String(initPct);
    volSliderSheet.style.setProperty("--range-pct", `${initPct}%`);
    volSliderSheet.setAttribute("aria-label", STRINGS["ctl.volume.label.aria"]);
    volSliderSheet.setAttribute("aria-valuetext", formatCopy("ctl.volume.valuetext", { percent: initPct }));
    volSliderSheet.addEventListener("input", () => {
      const p = Number(volSliderSheet.value);
      volSliderSheet.style.setProperty("--range-pct", `${p}%`);
      volSliderSheet.setAttribute("aria-valuetext", formatCopy("ctl.volume.valuetext", { percent: p }));
      actions.onSetVolume(p / 100);
    });
    volWrap.appendChild(volSliderSheet);
    volSec.appendChild(volLbl);
    volSec.appendChild(volWrap);
    sections.appendChild(volSec);

    // 4. Scale 2-column radio chip grid + selected hint
    const scaleSec = document.createElement("div");
    scaleSec.className = "sheet-section";
    const scaleLbl = document.createElement("span");
    scaleLbl.id = "sheet-scale-heading";
    scaleLbl.className = "t6-micro";
    scaleLbl.textContent = STRINGS["ctl.scale.label"];
    const scaleGrid = document.createElement("div");
    scaleGrid.className = "sheet-scale-grid";
    scaleGrid.setAttribute("role", "radiogroup");
    scaleGrid.setAttribute("aria-labelledby", "sheet-scale-heading");

    const scaleHint = document.createElement("span");
    scaleHint.className = "t3-note";
    scaleHint.textContent = STRINGS[`scale.${latestState.scaleId}.hint`];

    const scaleButtons = new Map();
    SCALE_ORDER.forEach((sid) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "voice-btn";
      chip.setAttribute("role", "radio");
      const sel = latestState.scaleId === sid;
      chip.classList.toggle("is-selected", sel);
      chip.setAttribute("aria-checked", sel ? "true" : "false");
      chip.setAttribute("aria-label", STRINGS[`scale.${sid}.label.aria`]);
      chip.textContent = STRINGS[`scale.${sid}.label`];
      chip.tabIndex = sel ? 0 : -1;
      chip.addEventListener("click", () => actions.onSetScale(sid));
      scaleGrid.appendChild(chip);
      scaleButtons.set(sid, chip);
    });

    scaleGrid.addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      const list = SCALE_ORDER.map((s) => scaleButtons.get(s));
      const cur = Math.max(0, list.indexOf(document.activeElement));
      const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
      const next = (cur + delta + list.length) % list.length;
      list[next].focus();
      actions.onSetScale(SCALE_ORDER[next]);
    });

    scaleSec.appendChild(scaleLbl);
    scaleSec.appendChild(scaleGrid);
    scaleSec.appendChild(scaleHint);
    sections.appendChild(scaleSec);

    // 4b. Second Line (v1.1 — between Scale and Worlds & keeping per UX_SPEC_V1_1 §4.1)
    const armSec = document.createElement("div");
    armSec.className = "sheet-section";
    const armSheetControls = buildSecondLineControls({ attachTips: false });
    armSec.appendChild(armSheetControls.section);
    sections.appendChild(armSec);

    // 5. Worlds & keeping 2×2 grid
    const actGrid = document.createElement("div");
    actGrid.className = "sheet-actions-grid";

    const addBtnSheet = document.createElement("button");
    addBtnSheet.type = "button";
    addBtnSheet.className = "btn-text btn-outlined";
    addBtnSheet.textContent = STRINGS["ctl.add.label"];
    addBtnSheet.addEventListener("click", () => {
      if (addBtnSheet.getAttribute("aria-disabled") === "true") {
        actions.onSkyFullNotice();
        return;
      }
      closeSheet(true);
      actions.onQuickAddWorld();
    });

    const resetBtnSheet = document.createElement("button");
    resetBtnSheet.type = "button";
    resetBtnSheet.className = "btn-text btn-outlined";
    resetBtnSheet.textContent = STRINGS["ctl.reset.label"];
    resetBtnSheet.setAttribute("aria-label", STRINGS["ctl.reset.label.aria"]);
    resetBtnSheet.addEventListener("click", () => {
      closeSheet(true);
      actions.onResetSky();
    });

    const saveBtnSheet = document.createElement("button");
    saveBtnSheet.type = "button";
    saveBtnSheet.className = "btn-text btn-outlined";
    saveBtnSheet.textContent = STRINGS["ctl.save.label"];
    saveBtnSheet.setAttribute("aria-label", STRINGS["ctl.save.label.aria"]);
    saveBtnSheet.addEventListener("click", () => {
      closeSheet(false);
      actions.onSavePostcard(moreBtnCompact);
    });

    const shareBtnSheet = document.createElement("button");
    shareBtnSheet.type = "button";
    shareBtnSheet.className = "btn-text btn-outlined";
    shareBtnSheet.textContent = STRINGS["ctl.share.label"];
    shareBtnSheet.setAttribute("aria-label", STRINGS["ctl.share.label.aria"]);
    shareBtnSheet.addEventListener("click", () => {
      closeSheet(false);
      actions.onShareSky(moreBtnCompact);
    });

    actGrid.appendChild(addBtnSheet);
    actGrid.appendChild(resetBtnSheet);
    actGrid.appendChild(saveBtnSheet);
    actGrid.appendChild(shareBtnSheet);
    sections.appendChild(actGrid);
    sheet.appendChild(sections);

    function syncMoreSheetState() {
      themeSegSheet.setValue(latestState.theme);
      revSheetBtn.setAttribute("aria-pressed", latestState.reversed ? "true" : "false");
      speedSheet.setSpeed(latestState.speed);
      const pct = Math.round(latestState.volume * 100);
      if (document.activeElement !== volSliderSheet) {
        volSliderSheet.value = String(pct);
        volSliderSheet.style.setProperty("--range-pct", `${pct}%`);
        volSliderSheet.setAttribute("aria-valuetext", formatCopy("ctl.volume.valuetext", { percent: pct }));
      }
      for (const [sid, chip] of scaleButtons.entries()) {
        const sel = latestState.scaleId === sid;
        chip.classList.toggle("is-selected", sel);
        chip.setAttribute("aria-checked", sel ? "true" : "false");
        chip.tabIndex = sel ? 0 : -1;
      }
      scaleHint.textContent = STRINGS[`scale.${latestState.scaleId}.hint`] || "";
      armSheetControls.sync(latestState.secondArm);
      const full = latestState.bodyCount >= maxBodies;
      addBtnSheet.setAttribute("aria-disabled", full ? "true" : "false");
      addBtnSheet.setAttribute("aria-label", full ? STRINGS["ctl.add.aria_full"] : STRINGS["ctl.add.label.aria"]);
    }
    syncMoreSheetState();

    sheetScrim.hidden = false;
    sheetLayer.appendChild(sheet);
    invoker.setAttribute("aria-expanded", "true");
    const cleanupTrap = attachFocusTrap(sheet, () => closeSheet(true));
    openSheet = { kind: "more", el: sheet, cleanupTrap, invoker, sync: syncMoreSheetState, themeSeg: themeSegSheet };
    syncWhisper();

    requestAnimationFrame(() => {
      if (!openSheet || openSheet.el !== sheet) return;
      sheetScrim.classList.add("is-open");
      sheet.classList.add("is-open");
      themeSegSheet.syncThumb();
      const firstFocusable = themeSegSheet.buttons.get(latestState.theme);
      if (firstFocusable) firstFocusable.focus();
      if (actions.onCompactSheetToggle) {
        actions.onCompactSheetToggle(true, sheet.getBoundingClientRect().height);
      }
    });
  }

  // ── EDGE CHEVRONS POOL (Max 6 off-screen bound worlds, zero per-frame alloc) ──
  const CHEVRON_POOL_SIZE = 6;
  const chevronPool = [];
  for (let i = 0; i < CHEVRON_POOL_SIZE; i += 1) {
    const disc = document.createElement("div");
    disc.className = "edge-chevron-disc";
    disc.hidden = true;
    disc.appendChild(createIcon("edge-chevron", 12));
    edgeChevronsEl.appendChild(disc);
    chevronPool.push(disc);
  }

  function updateEdgeChevrons(snapshot, renderer) {
    if (!snapshot || !renderer || latestState.contemplating || latestState.cardVeilOpen) {
      for (let i = 0; i < CHEVRON_POOL_SIZE; i += 1) chevronPool[i].hidden = true;
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const chromeRects = Array.from(document.querySelectorAll("[data-chrome]:not([hidden])")).map((node) =>
      node.getBoundingClientRect()
    );

    const cx = vw * 0.5;
    const cy = vh * 0.5;
    const margin = 20;
    const offscreen = [];

    const pos = snapshot.renderPositions;
    for (let i = 0; i < snapshot.bodies.length; i += 1) {
      const b = snapshot.bodies[i];
      if (b.isStar) continue;
      if (!(b.eccentricity < 1)) continue; // Bound worlds only
      const wx = pos && pos.length >= (i + 1) * 2 ? pos[i * 2] : b.x;
      const wy = pos && pos.length >= (i + 1) * 2 ? pos[i * 2 + 1] : b.y;
      const sp = renderer.worldToScreen(wx, wy);

      const outsideViewport = sp.x < 8 || sp.x > vw - 8 || sp.y < 8 || sp.y > vh - 8;
      let underChrome = false;
      if (!outsideViewport) {
        for (let r = 0; r < chromeRects.length; r += 1) {
          const rc = chromeRects[r];
          if (sp.x >= rc.left && sp.x <= rc.right && sp.y >= rc.top && sp.y <= rc.bottom) {
            underChrome = true;
            break;
          }
        }
      }
      if (!outsideViewport && !underChrome) continue;

      const dx = sp.x - cx;
      const dy = sp.y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3) continue;

      const tx = dx > 0 ? (vw - margin - cx) / dx : dx < 0 ? (margin - cx) / dx : Infinity;
      const ty = dy > 0 ? (vh - margin - cy) / dy : dy < 0 ? (margin - cy) / dy : Infinity;
      const t = Math.min(Math.abs(tx), Math.abs(ty));
      let ex = Math.max(margin, Math.min(vw - margin, cx + dx * t));
      let ey = Math.max(margin, Math.min(vh - margin, cy + dy * t));

      // Slide clear of any chrome plaque rect
      for (let r = 0; r < chromeRects.length; r += 1) {
        const rc = chromeRects[r];
        if (ex + 14 >= rc.left && ex - 14 <= rc.right && ey + 14 >= rc.top && ey - 14 <= rc.bottom) {
          if (ey < vh * 0.5) ey = Math.min(vh - margin, rc.bottom + 18);
          else ey = Math.max(margin, rc.top - 18);
        }
      }

      const edgeDist = Math.hypot(sp.x - ex, sp.y - ey);
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      offscreen.push({ ex, ey, angleDeg, edgeDist });
    }

    offscreen.sort((a, b) => a.edgeDist - b.edgeDist);
    const count = Math.min(CHEVRON_POOL_SIZE, offscreen.length);
    for (let i = 0; i < CHEVRON_POOL_SIZE; i += 1) {
      const disc = chevronPool[i];
      if (i < count) {
        const item = offscreen[i];
        disc.hidden = false;
        disc.style.transform = `translate3d(${item.ex.toFixed(1)}px, ${item.ey.toFixed(1)}px, 0) rotate(${item.angleDeg.toFixed(1)}deg)`;
      } else {
        disc.hidden = true;
      }
    }
  }

  // ── Transparent DOM Arm B Handle Positioning (UX_SPEC_V1_1 §4.2, NO data-chrome) ─
  let lastHandleAriaDeg = null;
  let handleRevealTimer = null;

  function updateArmHandlePosition(renderer, snapshot) {
    if (!armHandleEl || !renderer || !snapshot) return;
    const arm = snapshot.secondArm;
    const proj = renderer.getProjection();
    const sheetBlocking = Boolean(openSheet || (!wideMode && latestState.inspectorOpen) || latestState.modalOpen);
    const visible = Boolean(
      arm &&
      arm.enabled &&
      !latestState.cardVeilOpen &&
      !sheetBlocking &&
      proj &&
      proj.skyRadius >= 110
    );

    if (!visible) {
      if (!armHandleEl.hidden) {
        armHandleEl.classList.remove("is-visible");
        armHandleEl.hidden = true;
        armHandleEl.tabIndex = -1;
      }
      if (actions.onArmHandleHidden) actions.onArmHandleHidden();
      if (handleRevealTimer !== null) {
        clearTimeout(handleRevealTimer);
        handleRevealTimer = null;
      }
      return;
    }

    const angleDeg = clampArmBAngleDeg(arm.angleDeg);
    const pos =
      typeof renderer.getSecondArmHandleScreenPos === "function"
        ? renderer.getSecondArmHandleScreenPos(angleDeg)
        : (() => {
            const dir = getArmDirection(angleDeg);
            const rOuter = proj.skyRadius * (3.85 / 4.2);
            const mini = proj.skyRadius < 150 ? Math.max(0.48, Math.min(1, proj.skyRadius / 150)) : 1;
            const rTrack = rOuter + 12 * mini;
            return { x: proj.cx + dir.dx * rTrack, y: proj.cy - dir.dy * rTrack };
          })();

    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      armHandleEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`;
    }

    const rounded = Math.round(angleDeg);
    if (rounded !== lastHandleAriaDeg) {
      lastHandleAriaDeg = rounded;
      armHandleEl.setAttribute("aria-valuenow", String(rounded));
      armHandleEl.setAttribute("aria-valuetext", formatCopy("arm.handle.valuetext", { degrees: rounded }));
    }

    if (armHandleEl.hidden) {
      armHandleEl.hidden = false;
      armHandleEl.tabIndex = 0;
      if (isReducedMotion()) {
        armHandleEl.classList.add("is-visible");
      } else {
        if (handleRevealTimer !== null) clearTimeout(handleRevealTimer);
        handleRevealTimer = setTimeout(() => {
          handleRevealTimer = null;
          if (!armHandleEl.hidden) armHandleEl.classList.add("is-visible");
        }, 240);
      }
    }
  }

  // ── Transparent Keyboard Star Focus Proxy (UX_SPEC_V1_2 §3.4, NO data-chrome) ─
  let lastStarFocusBinary = null;
  function updateStarFocusTarget(renderer, snapshot) {
    if (!starFocusEl || !renderer || !snapshot) return;
    const stars = Array.isArray(snapshot.bodies) ? snapshot.bodies.filter((b) => b.isStar) : [];
    const sheetBlocking = Boolean(openSheet || (!wideMode && latestState.inspectorOpen) || latestState.modalOpen);
    const visible = Boolean(
      stars.length > 0 &&
      !latestState.contemplating &&
      !latestState.cardVeilOpen &&
      !sheetBlocking
    );

    if (!visible) {
      if (!starFocusEl.hidden) {
        starFocusEl.hidden = true;
        starFocusEl.tabIndex = -1;
      }
      return;
    }

    const star0 = stars[0];
    const starIdx = snapshot.bodies.indexOf(star0);
    const pos = snapshot.renderPositions;
    const wx = pos && starIdx >= 0 && pos.length >= (starIdx + 1) * 2 ? pos[starIdx * 2] : star0.x;
    const wy = pos && starIdx >= 0 && pos.length >= (starIdx + 1) * 2 ? pos[starIdx * 2 + 1] : star0.y;
    const sp = renderer.worldToScreen(wx, wy);
    const proj = renderer.getProjection();

    const baseR = proj && Number.isFinite(proj.skyRadius)
      ? Math.max(10, Math.min(28, proj.skyRadius * (stars.length >= 2 ? 0.044 : 0.062)))
      : 18;
    const size = Math.max(44, Math.round(baseR * 2 + 12));
    const half = Math.round(size / 2);

    if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) {
      starFocusEl.style.width = `${size}px`;
      starFocusEl.style.height = `${size}px`;
      starFocusEl.style.marginLeft = `${-half}px`;
      starFocusEl.style.marginTop = `${-half}px`;
      starFocusEl.style.transform = `translate3d(${sp.x.toFixed(1)}px, ${sp.y.toFixed(1)}px, 0)`;
    }

    const isBinary = stars.length >= 2;
    if (isBinary !== lastStarFocusBinary) {
      lastStarFocusBinary = isBinary;
      starFocusEl.setAttribute(
        "aria-label",
        isBinary ? getCopy("star.target.binary_aria") : getCopy("star.target.aria")
      );
    }

    if (starFocusEl.hidden) {
      starFocusEl.hidden = false;
      starFocusEl.tabIndex = 0;
    }
  }

  // ── Greeting Card Veil Chrome Suppression (UX_SPEC_V1_1 §6.1 & §3.3) ──────
  let cardRevealTimer = null;
  function setCardVeilActive(active) {
    const next = Boolean(active);
    latestState.cardVeilOpen = next;
    if (cardRevealTimer !== null) {
      clearTimeout(cardRevealTimer);
      cardRevealTimer = null;
    }
    if (next) {
      document.body.classList.remove("card-revealing");
      document.body.classList.add("has-card-veil");
      topBar.setAttribute("aria-hidden", "true");
      dockBar.setAttribute("aria-hidden", "true");
      topBar.inert = true;
      dockBar.inert = true;
      whisperBootUnlocked = false;
      syncWhisper(true);
    } else {
      topBar.inert = false;
      dockBar.inert = false;
      topBar.removeAttribute("aria-hidden");
      dockBar.removeAttribute("aria-hidden");
      document.body.classList.remove("has-card-veil");
      document.body.classList.add("card-revealing");
      syncViewportMode();
      const whisperDelay = isReducedMotion() ? 160 : 720;
      cardRevealTimer = setTimeout(() => {
        cardRevealTimer = null;
        document.body.classList.remove("card-revealing");
        document.body.classList.add("chrome-settled");
        whisperBootUnlocked = true;
        syncWhisper(true);
      }, whisperDelay);
    }
  }

  // ── Responsive Layout Sync (Wide vs Compact hidden attributes) ────────────
  function syncViewportMode() {
    wideMode = isWide();
    const contemplating = latestState.contemplating;

    topLeftPlaque.hidden = !wideMode || contemplating;
    topRightPlaque.hidden = !wideMode || contemplating;
    dockWide.hidden = !wideMode || contemplating;

    presetPlaqueCompact.hidden = wideMode || contemplating;
    hidePlaqueCompact.hidden = wideMode || contemplating;
    dockCompact.hidden = wideMode || contemplating;

    if (wideMode && openSheet) {
      closeSheet(false);
    } else if (!wideMode && openPopover) {
      closePopover(false);
    }

    requestAnimationFrame(() => {
      for (const seg of segmentedInstances) seg.syncThumb();
    });

    if (currentWhisperKind === "drag_lesson") {
      renderWhisperContent("drag_lesson");
    }
  }

  // ── Contemplation Transition (S9) ─────────────────────────────────────────
  let contempTimer = null;
  function setContemplation(active) {
    if (latestState.contemplating === active) return;
    latestState.contemplating = active;
    if (contempTimer !== null) {
      clearTimeout(contempTimer);
      contempTimer = null;
    }

    const reduced = isReducedMotion();
    if (active) {
      closePopover(false);
      closeSheet(false);
      tooltip.hide();
      syncWhisper(true);

      document.body.classList.add("is-contemplating");
      topBar.setAttribute("aria-hidden", "true");
      dockBar.setAttribute("aria-hidden", "true");
      topBar.inert = true;
      dockBar.inert = true;

      const fadeDur = reduced ? 150 : 480;
      contempTimer = setTimeout(() => {
        if (!latestState.contemplating) return;
        topLeftPlaque.hidden = true;
        topRightPlaque.hidden = true;
        dockWide.hidden = true;
        presetPlaqueCompact.hidden = true;
        hidePlaqueCompact.hidden = true;
        dockCompact.hidden = true;

        restoreWrap.hidden = false;
        restorePlaque.hidden = false;
        requestAnimationFrame(() => {
          if (!latestState.contemplating) return;
          restoreWrap.classList.add("is-visible");
          restoreBtn.focus();
        });
      }, fadeDur);
    } else {
      restoreWrap.classList.remove("is-visible");
      setTimeout(() => {
        if (!latestState.contemplating) {
          restoreWrap.hidden = true;
          restorePlaque.hidden = true;
        }
      }, 150);

      topBar.inert = false;
      dockBar.inert = false;
      topBar.removeAttribute("aria-hidden");
      dockBar.removeAttribute("aria-hidden");
      syncViewportMode();

      requestAnimationFrame(() => {
        document.body.classList.remove("is-contemplating");
        const targetBtn = wideMode ? hideBtnWide : hideBtnCompact;
        if (targetBtn) targetBtn.focus();
        syncWhisper();
      });
    }
  }

  // ── State Sync ────────────────────────────────────────────────────────────
  function syncState(next) {
    latestState = { ...latestState, ...next };

    // Preset titles & notes
    const pid = latestState.presetId;
    const presetTitle =
      pid && Object.hasOwn(STRINGS, `preset.${pid}.title`)
        ? STRINGS[`preset.${pid}.title`]
        : STRINGS["ctl.preset.label"];
    const presetNote =
      pid && Object.hasOwn(STRINGS, `preset.${pid}.note`)
        ? STRINGS[`preset.${pid}.note`]
        : STRINGS["app.subtitle"];
    presetTitleWide.textContent = presetTitle;
    presetNoteWide.textContent = presetNote;
    presetTitleCompact.textContent = presetTitle;

    // Play / Pause
    const paused = Boolean(latestState.paused);
    setNodeHidden(playIconWide, !paused);
    setNodeHidden(pauseIconWide, paused);
    playBtnWide.setAttribute("aria-label", paused ? STRINGS["ctl.play.label.aria"] : STRINGS["ctl.pause.label.aria"]);

    setNodeHidden(playIconCompact, !paused);
    setNodeHidden(pauseIconCompact, paused);
    playBtnCompact.setAttribute("aria-label", paused ? STRINGS["ctl.play.label.aria"] : STRINGS["ctl.pause.label.aria"]);

    // Reverse
    reverseBtnWide.setAttribute("aria-pressed", latestState.reversed ? "true" : "false");

    // Speed
    speedWide.setSpeed(latestState.speed);

    // Orbit style (Clockwork disabled on Figure-8 Waltz per D-3)
    const disabledModes = latestState.clockworkAvailable ? null : new Set(["clockwork"]);
    modeSegWide.setValue(latestState.physicsMode, disabledModes);
    modeSegCompact.setValue(latestState.physicsMode, disabledModes);

    // Theme
    themeSegWide.setValue(latestState.theme);

    // Scale
    scaleLabelWide.textContent = STRINGS[`scale.${latestState.scaleId}.label`] || STRINGS["scale.lydian.label"];

    // Sound & Volume
    const aState = latestState.audioState;
    const isRunning = aState === "running";
    const isUnavailable = aState === "unavailable";

    setNodeHidden(soundIconOnWide, !isRunning);
    setNodeHidden(soundIconOffWide, isRunning);
    soundTextWide.textContent = isRunning ? STRINGS["ctl.sound.on.label"] : STRINGS["ctl.sound.off.label"];
    soundBtnWide.setAttribute(
      "aria-label",
      isUnavailable
        ? STRINGS["notice.no_audio"]
        : isRunning
          ? STRINGS["ctl.sound.on.label.aria"]
          : STRINGS["ctl.sound.off.label.aria"]
    );
    soundBtnWide.setAttribute("aria-pressed", isRunning ? "true" : "false");
    soundBtnWide.setAttribute("aria-disabled", isUnavailable ? "true" : "false");

    setNodeHidden(soundIconOnCompact, !isRunning);
    setNodeHidden(soundIconOffCompact, isRunning);
    soundBtnCompact.setAttribute(
      "aria-label",
      isUnavailable
        ? STRINGS["notice.no_audio"]
        : isRunning
          ? STRINGS["ctl.sound.on.label.aria"]
          : STRINGS["ctl.sound.off.label.aria"]
    );
    soundBtnCompact.setAttribute("aria-pressed", isRunning ? "true" : "false");
    soundBtnCompact.setAttribute("aria-disabled", isUnavailable ? "true" : "false");

    const volPct = Math.round(Math.max(0, Math.min(1, latestState.volume)) * 100);
    if (document.activeElement !== volSliderWide) {
      volSliderWide.value = String(volPct);
    }
    volSliderWide.style.setProperty("--range-pct", `${volPct}%`);
    volSliderWide.setAttribute("aria-valuetext", formatCopy("ctl.volume.valuetext", { percent: volPct }));
    volSliderWide.setAttribute("aria-disabled", isUnavailable ? "true" : "false");

    // Add World 24-cap
    const skyFull = latestState.bodyCount >= maxBodies;
    addWorldBtnWide.setAttribute("aria-disabled", skyFull ? "true" : "false");
    addWorldBtnWide.setAttribute(
      "aria-label",
      skyFull ? STRINGS["ctl.add.aria_full"] : STRINGS["ctl.add.label.aria"]
    );

    if (openPopover && openPopover.sync) {
      openPopover.sync();
    }
    if (openSheet && openSheet.sync) {
      openSheet.sync();
    }

    syncWhisper();
  }

  syncViewportMode();

  return {
    syncState,
    syncViewportMode,
    setContemplation,
    setCardVeilActive,
    setShareExpanded: (expanded) => {
      shareSkyBtnWide.setAttribute("aria-expanded", expanded ? "true" : "false");
    },
    announce,
    pulseWhisperSpeaker,
    updateEdgeChevrons,
    updateArmHandlePosition,
    updateStarFocusTarget,
    closePopover,
    closeSheet,
    hasOpenPopoverOrSheet: () => Boolean(openPopover || openSheet),
    closeOpenPopoverOrSheet: () => {
      if (openPopover) return closePopover(true);
      if (openSheet) return closeSheet(true);
      return false;
    },
    getCompactTopBottom: () => {
      const rect = presetPlaqueCompact.getBoundingClientRect();
      return rect.height > 0 ? rect.bottom : 76;
    }
  };
}
