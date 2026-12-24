/**
 * CARILLON v1.0 — World Inspector (Wide Floating Panel & Compact Non-Modal Sheet)
 * Matches UX_SPEC_CARILLON.md §6.10, DECLO_RULINGS_C2.md D-10b & C2-NEW-03.
 * Zero innerHTML. Named exports only.
 */

import { STRINGS, formatCopy } from "./copy.js";
import { createIcon } from "./icons.js";
import { getBodySwatchColor } from "./theme_tokens.js";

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
  tooltip,
  onMassChange,
  onVoiceChange,
  onRingsToggle,
  onTuneSelect,
  onTuneHover,
  onSoloToggle,
  onMuteToggle,
  onRemove,
  onClose
}) {
  let open = false;
  let currentBodyId = null;
  let lastReadoutMs = 0;
  let swapTimer = null;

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
  tooltip.attach(noteCell, () => STRINGS["inspector.note.tip"]);

  const periodCell = document.createElement("div");
  periodCell.className = "inspector-readout-cell";
  const periodLabel = document.createElement("span");
  periodLabel.className = "t6-micro";
  periodLabel.textContent = STRINGS["inspector.period.label"];
  const periodVal = document.createElement("span");
  periodVal.className = "t5-control";
  periodCell.appendChild(periodLabel);
  periodCell.appendChild(periodVal);
  tooltip.attach(periodCell, () => STRINGS["inspector.period.tip"]);

  readouts.appendChild(noteCell);
  readouts.appendChild(periodCell);
  bodyWrap.appendChild(readouts);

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
  bodyWrap.appendChild(massSection);
  tooltip.attach(massSlider, () => STRINGS["inspector.mass.tip"]);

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
    tooltip.attach(btn, () => STRINGS[`voice.${voiceId}.hint`]);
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
  bodyWrap.appendChild(voiceSection);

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
  tooltip.attach(ringsRow, () => STRINGS["inspector.rings.tip"]);
  bodyWrap.appendChild(ringsRow);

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
    tooltip.attach(btn, () =>
      isReferenceWorld ? STRINGS["inspector.tune.tip_reference"] : STRINGS["inspector.tune.tip"]
    );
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
  bodyWrap.appendChild(tuneSection);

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
  tooltip.attach(soloBtn, () => STRINGS["inspector.solo.tip"]);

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
  tooltip.attach(muteBtn, () => STRINGS["inspector.mute.tip"]);

  soloMuteRow.appendChild(soloBtn);
  soloMuteRow.appendChild(muteBtn);
  bodyWrap.appendChild(soloMuteRow);

  // 8. Remove World
  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn-text btn-warn inspector-remove-btn";
  removeBtn.textContent = STRINGS["inspector.remove.label"];
  removeBtn.setAttribute("aria-label", STRINGS["inspector.remove.label.aria"]);
  removeBtn.addEventListener("click", () => {
    if (currentBodyId && onRemove) onRemove(currentBodyId);
  });
  tooltip.attach(removeBtn, () => STRINGS["inspector.remove.tip"]);
  bodyWrap.appendChild(removeBtn);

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

  function openForBody(body, snapshot, theme, viaKeyboard = false) {
    if (!body || body.isStar) return;
    const switching = open && currentBodyId && currentBodyId !== body.id;
    currentBodyId = body.id;

    if (switching) {
      if (swapTimer) clearTimeout(swapTimer);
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

  function update(snapshot, theme) {
    if (!open || !currentBodyId || !snapshot) return;
    const body = snapshot.bodies.find((b) => b.id === currentBodyId && !b.isStar);
    if (!body) {
      close(false);
      return;
    }
    applyBodyToDom(body, snapshot, theme, false);
  }

  function close(returnFocusToCanvas = true) {
    if (!open) return false;
    open = false;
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
    update,
    close,
    syncLayout: () => {
      if (open) requestAnimationFrame(syncTuneThumb);
    },
    isOpen: () => open,
    getSelectedBodyId: () => currentBodyId,
    getRect: () => (open && !el.hidden ? el.getBoundingClientRect() : null),
    getLayoutHeight: () => (open && !el.hidden ? (el.offsetHeight || el.scrollHeight || 600) : 0)
  };
}
