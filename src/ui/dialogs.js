/**
 * CARILLON v1.1 — Dialogs, Toasts, Postcard Preview, Share Panel, Greeting Card Veil & Drop Overlay
 * Implements UX_SPEC §6.18–§6.19 and UX_SPEC_V1_1 §5–§6 / D-V11-6 / D-V11-13 / RT11-SAF1 / RT11-SEC1.
 * Zero innerHTML (DOM builders & textContent only). Named exports only.
 */

import { STRINGS, getCopy, formatCopy } from "./copy.js";
import { createIcon } from "./icons.js";
import { sanitizeDedicationWithMeta } from "../engine/blueprint.js";
import { DEDICATION_MAX_CODEPOINTS } from "../engine/constants.js";

function getFocusable(container) {
  if (!container) return [];
  const selector = [
    "button:not([hidden]):not([disabled])",
    "input:not([hidden]):not([disabled])",
    "[tabindex]:not([tabindex='-1']):not([hidden])"
  ].join(",");
  return Array.from(container.querySelectorAll(selector)).filter((el) => {
    return el.offsetParent !== null || el === document.activeElement;
  });
}

export function attachFocusTrap(container, onEscape) {
  const handler = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (onEscape) onEscape();
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = getFocusable(container);
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !container.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !container.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  };
  container.addEventListener("keydown", handler);
  return () => container.removeEventListener("keydown", handler);
}

export function createDialogsController({
  toastRegion,
  dialogScrim,
  dialogLayer,
  popoverLayer,
  sheetScrim,
  sheetLayer,
  dropOverlay,
  cardVeilLayer = null,
  tooltip = null,
  isWide,
  isReducedMotion,
  onAnnounce,
  onPostcardExported,
  onFileDropped,
  onSharePanelToggle = null
}) {
  // ── Toast State (One at a time, pause on hover/focus, queued while Card Veil is up) ──
  let activeToastEl = null;
  let activeToastMeta = null;
  let toastTimer = null;
  let toastRemainingMs = 0;
  let toastStartedAt = 0;
  let toastPaused = false;
  let lastSkyFullToastMs = -Infinity;
  let queuedToasts = [];

  // ── Overlay States ────────────────────────────────────────────────────────
  let postcardState = null;
  let shareState = null;
  let cardVeilState = null;
  let helpState = null;

  function syncModalBodyClass() {
    if (typeof document !== "undefined" && document.body) {
      const hasModal = Boolean(postcardState || helpState || (shareState && shareState.isSheet));
      document.body.classList.toggle("has-modal-dialog", hasModal);
    }
  }

  function clearToastTimer() {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function scheduleToastDismiss(ms) {
    clearToastTimer();
    toastRemainingMs = Math.max(0, ms);
    toastStartedAt = performance.now();
    toastPaused = false;
    toastTimer = setTimeout(() => {
      dismissToast();
    }, toastRemainingMs);
  }

  function pauseToastTimer() {
    if (toastPaused || toastTimer === null) return;
    const elapsed = performance.now() - toastStartedAt;
    toastRemainingMs = Math.max(250, toastRemainingMs - elapsed);
    clearToastTimer();
    toastPaused = true;
  }

  function resumeToastTimer() {
    if (!toastPaused || !activeToastEl) return;
    scheduleToastDismiss(toastRemainingMs);
  }

  function dismissToast() {
    clearToastTimer();
    const el = activeToastEl;
    activeToastEl = null;
    activeToastMeta = null;
    if (!el) return;
    el.classList.remove("is-visible");
    el.classList.add("is-leaving");
    const delay = isReducedMotion() ? 150 : 180;
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, delay);
  }

  function dismissNonActionInfoToast() {
    if (!activeToastEl || !activeToastMeta) return false;
    if (activeToastMeta.variant === "info" && !activeToastMeta.hasAction) {
      dismissToast();
      return true;
    }
    return false;
  }

  function showToast(opts) {
    if (!opts) return false;
    // Queue toasts while Playable Greeting Card veil is active (UX_SPEC_V1_1 §6.2, RT11-SEC1)
    if (cardVeilState) {
      queuedToasts.push(opts);
      return true;
    }
    const { text, variant = "info", durationMs, actionLabel, actionAria, onAction, throttleKey } = opts;
    const now = performance.now();
    if (throttleKey === "sky_full") {
      if (now - lastSkyFullToastMs < 8000) return false;
      lastSkyFullToastMs = now;
    }

    const isError = variant === "error";
    const resolvedActionLabel = actionLabel || (isError ? STRINGS["toast.dismiss.label"] : "");
    const resolvedActionAria = actionAria || (isError ? STRINGS["toast.dismiss.label.aria"] : resolvedActionLabel);
    const dwell =
      typeof durationMs === "number"
        ? durationMs
        : isError || resolvedActionLabel
          ? 8000
          : 4000;

    if (activeToastEl) {
      const old = activeToastEl;
      activeToastEl = null;
      activeToastMeta = null;
      clearToastTimer();
      old.classList.remove("is-visible");
      old.classList.add("is-leaving");
      setTimeout(() => {
        if (old.parentNode) old.parentNode.removeChild(old);
      }, 120);
    }

    const toast = document.createElement("div");
    toast.className = "toast t5-control";
    toast.setAttribute("role", isError ? "alert" : "status");
    toast.setAttribute("aria-live", isError ? "assertive" : "polite");

    if (isError) {
      toast.appendChild(createIcon("alert", 16, "toast-glyph-warn"));
    }

    const msgSpan = document.createElement("span");
    msgSpan.className = "toast-text";
    msgSpan.textContent = String(text || "");
    toast.appendChild(msgSpan);

    if (resolvedActionLabel) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-text toast-action-btn";
      btn.textContent = resolvedActionLabel;
      btn.setAttribute("aria-label", resolvedActionAria);
      btn.addEventListener("click", () => {
        dismissToast();
        if (onAction) onAction();
      });
      toast.appendChild(btn);
    }

    toast.addEventListener("pointerenter", pauseToastTimer);
    toast.addEventListener("pointerleave", resumeToastTimer);
    toast.addEventListener("focusin", pauseToastTimer);
    toast.addEventListener("focusout", (e) => {
      if (!toast.contains(e.relatedTarget)) {
        resumeToastTimer();
      }
    });

    toastRegion.appendChild(toast);
    activeToastEl = toast;
    activeToastMeta = {
      variant,
      hasAction: Boolean(resolvedActionLabel)
    };

    requestAnimationFrame(() => {
      if (activeToastEl === toast) {
        toast.classList.add("is-visible");
      }
    });

    scheduleToastDismiss(dwell);
    return true;
  }

  function flushQueuedToasts() {
    if (cardVeilState || queuedToasts.length === 0) return;
    const latest = queuedToasts[queuedToasts.length - 1];
    queuedToasts = [];
    if (latest) showToast(latest);
  }

  // ── Postcard Preview Modal (S16) ──────────────────────────────────────────
  function closePostcardPreview() {
    if (!postcardState) return false;
    const { panel, cleanupTrap, invoker, objectUrl } = postcardState;
    postcardState = null;
    syncModalBodyClass();
    if (cleanupTrap) cleanupTrap();
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }
    panel.classList.remove("is-open");
    dialogScrim.classList.remove("is-open");
    const delay = isReducedMotion() ? 150 : 160;
    setTimeout(() => {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      if (!postcardState) {
        dialogScrim.hidden = true;
      }
    }, delay);
    if (invoker && typeof invoker.focus === "function") {
      try {
        invoker.focus();
      } catch {
        // ignore
      }
    }
    return true;
  }

  function openPostcardPreview({ snapshot, copyMeta, renderer, invoker }) {
    if (postcardState) closePostcardPreview();
    if (shareState) closeSharePanel(false);
    if (helpState) closeHelpModal(false);
    dismissNonActionInfoToast();

    const panel = document.createElement("div");
    panel.className = "dialog-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "postcard-dialog-title");

    const heading = document.createElement("h2");
    heading.id = "postcard-dialog-title";
    heading.className = "dialog-title t2-title";
    heading.textContent = STRINGS["postcard.preview.title"];
    panel.appendChild(heading);

    const frameSlot = document.createElement("div");
    frameSlot.className = "postcard-frame-slot";
    const placeholder = document.createElement("div");
    placeholder.className = "postcard-frame-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    frameSlot.appendChild(placeholder);

    const img = document.createElement("img");
    img.className = "postcard-preview-img";
    img.alt = copyMeta.previewAlt;
    img.width = 1600;
    img.height = 1000;
    frameSlot.appendChild(img);
    panel.appendChild(frameSlot);

    const actions = document.createElement("div");
    actions.className = "dialog-actions";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-text btn-outlined";
    closeBtn.textContent = STRINGS["postcard.preview.close"];
    closeBtn.setAttribute("aria-label", STRINGS["postcard.preview.close.aria"]);
    closeBtn.addEventListener("click", () => closePostcardPreview());

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "btn-text btn-primary";
    downloadBtn.textContent = STRINGS["postcard.preview.download"];
    downloadBtn.setAttribute("aria-label", STRINGS["postcard.preview.download.aria"]);
    downloadBtn.setAttribute("aria-disabled", "true");
    downloadBtn.setAttribute("aria-busy", "true");

    actions.appendChild(closeBtn);
    actions.appendChild(downloadBtn);
    panel.appendChild(actions);

    dialogLayer.appendChild(panel);
    dialogScrim.hidden = false;

    const cleanupTrap = attachFocusTrap(panel, () => closePostcardPreview());
    const state = {
      panel,
      cleanupTrap,
      invoker: invoker || document.activeElement,
      dataUrl: null,
      blob: null,
      objectUrl: null,
      ready: false
    };
    postcardState = state;
    syncModalBodyClass();

    requestAnimationFrame(() => {
      if (postcardState !== state) return;
      dialogScrim.classList.add("is-open");
      panel.classList.add("is-open");
      downloadBtn.focus();

      // Render postcard plate ONCE on open and cache dataURL for Download (CRB-03)
      requestAnimationFrame(async () => {
        if (postcardState !== state) return;
        try {
          let dataUrl = "";
          if (typeof renderer.renderPostcardDataUrl === "function") {
            dataUrl = await renderer.renderPostcardDataUrl(snapshot, copyMeta);
          } else if (typeof renderer.renderPostcardBlob === "function") {
            const blob = await renderer.renderPostcardBlob(snapshot, copyMeta);
            state.blob = blob;
            state.objectUrl = URL.createObjectURL(blob);
          }
          if (postcardState !== state) return;

          if (dataUrl) {
            state.dataUrl = dataUrl;
            img.src = dataUrl;
          } else if (state.objectUrl) {
            img.src = state.objectUrl;
          } else {
            throw new Error("empty_postcard");
          }

          state.ready = true;
          img.classList.add("is-ready");
          downloadBtn.removeAttribute("aria-disabled");
          downloadBtn.removeAttribute("aria-busy");
        } catch {
          if (postcardState !== state) return;
          closePostcardPreview();
          showToast({ text: STRINGS["toast.postcard_failed"], variant: "error" });
        }
      });
    });

    downloadBtn.addEventListener("click", () => {
      if (!state.ready || downloadBtn.getAttribute("aria-disabled") === "true") return;
      try {
        let href = "";
        let revokeAfter = false;
        if (state.blob) {
          href = URL.createObjectURL(state.blob);
          revokeAfter = true;
        } else if (state.dataUrl) {
          const parts = state.dataUrl.split(",");
          const mimeMatch = parts[0] && parts[0].match(/data:([^;]+)/);
          const mime = mimeMatch ? mimeMatch[1] : "image/png";
          const bin = atob(parts[1] || "");
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          const blob = new Blob([bytes], { type: mime });
          href = URL.createObjectURL(blob);
          revokeAfter = true;
        }
        if (!href) throw new Error("no_blob");

        const link = document.createElement("a");
        link.href = href;
        link.download = copyMeta.filename;
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        if (revokeAfter) {
          setTimeout(() => {
            try {
              URL.revokeObjectURL(href);
            } catch {
              // ignore
            }
          }, 20000);
        }

        if (onPostcardExported) {
          onPostcardExported({
            preset_id: snapshot.presetId || "custom",
            theme: copyMeta.theme,
            width: 1600,
            height: 1000
          });
        }
        closePostcardPreview();
        showToast({ text: STRINGS["toast.postcard_saved"], variant: "info" });
      } catch {
        closePostcardPreview();
        showToast({ text: STRINGS["toast.postcard_failed"], variant: "error" });
      }
    });
  }

  // ── Keyboard & Sky Guide Modal (? shortcut — UX_SPEC_V1_2 §3.3) ───────────
  function closeHelpModal(returnFocus = true) {
    if (!helpState) return false;
    const { panel, cleanupTrap, invoker } = helpState;
    helpState = null;
    syncModalBodyClass();
    if (cleanupTrap) cleanupTrap();
    panel.classList.remove("is-open");
    if (!postcardState) {
      dialogScrim.classList.remove("is-open");
    }
    const delay = isReducedMotion() ? 150 : 160;
    setTimeout(() => {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      if (!postcardState && !helpState) {
        dialogScrim.hidden = true;
      }
    }, delay);
    if (returnFocus && invoker && typeof invoker.focus === "function") {
      try {
        invoker.focus();
      } catch {
        // ignore
      }
    }
    return true;
  }

  function openHelpModal(invoker) {
    if (helpState) {
      closeHelpModal(true);
      return false;
    }
    if (postcardState) closePostcardPreview();
    if (shareState) closeSharePanel(false);
    dismissNonActionInfoToast();

    const panel = document.createElement("div");
    panel.className = "dialog-panel dialog-help";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "help-dialog-title");

    const header = document.createElement("div");
    header.className = "help-dialog-header";
    const heading = document.createElement("h2");
    heading.id = "help-dialog-title";
    heading.className = "dialog-title t2-title";
    heading.textContent = getCopy("help.title");

    const closeIconBtn = document.createElement("button");
    closeIconBtn.type = "button";
    closeIconBtn.className = "btn-icon";
    closeIconBtn.setAttribute("aria-label", getCopy("help.close.label.aria"));
    closeIconBtn.appendChild(createIcon("close", 20));
    closeIconBtn.addEventListener("click", () => closeHelpModal(true));

    header.appendChild(heading);
    header.appendChild(closeIconBtn);
    panel.appendChild(header);

    function buildHelpSection(sectionTitle, rows) {
      const sec = document.createElement("div");
      sec.className = "help-section";
      if (sectionTitle) {
        const lbl = document.createElement("span");
        lbl.className = "t6-micro";
        lbl.textContent = sectionTitle;
        sec.appendChild(lbl);
      }
      const ul = document.createElement("ul");
      ul.className = "help-list";
      for (const row of rows) {
        const li = document.createElement("li");
        li.className = "help-row";
        const keyEl = document.createElement("kbd");
        keyEl.className = "help-key";
        if (row.keyAria) {
          const vis = document.createElement("span");
          vis.setAttribute("aria-hidden", "true");
          vis.textContent = row.key;
          const sr = document.createElement("span");
          sr.className = "sr-only";
          sr.textContent = row.keyAria;
          keyEl.appendChild(vis);
          keyEl.appendChild(sr);
        } else {
          keyEl.textContent = row.key;
        }
        const descEl = document.createElement("span");
        descEl.className = "t5-control help-desc";
        descEl.textContent = row.desc;
        li.appendChild(keyEl);
        li.appendChild(descEl);
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      return sec;
    }

    // Section 1: v1.2 Stars & Shooting Stars
    panel.appendChild(
      buildHelpSection(getCopy("help.section.stars"), [
        {
          key: getCopy("help.shortcut.wish.key"),
          keyAria: getCopy("help.shortcut.wish.key.aria"),
          desc: getCopy("help.shortcut.wish.desc")
        },
        {
          key: getCopy("help.gesture.shooting_star.input"),
          desc: getCopy("help.gesture.shooting_star.desc")
        },
        {
          key: getCopy("help.gesture.star.input"),
          desc: getCopy("help.gesture.star.desc")
        }
      ])
    );

    const divEl = document.createElement("div");
    divEl.className = "share-divider";
    divEl.setAttribute("aria-hidden", "true");
    panel.appendChild(divEl);

    // Section 2: General Playback & Sky Controls (V12-UX-01: crisp unambiguous labels)
    panel.appendChild(
      buildHelpSection("Playback & Sky", [
        { key: "Space", desc: `${STRINGS["ctl.play.label"]} / ${STRINGS["ctl.pause.label"]}` },
        { key: "1\u20135", desc: "Switch Presets" },
        { key: "G", desc: STRINGS["ctl.mode.label"] },
        { key: "T", desc: STRINGS["ctl.theme.label"] },
        { key: "M", desc: "Mute / Unmute" },
        { key: "C", desc: STRINGS["ctl.hide.label"] },
        { key: "A", desc: STRINGS["ctl.add.label"] },
        { key: "R", desc: STRINGS["ctl.reverse.label"] },
        { key: "E", desc: getCopy("arm.toggle.label") },
        { key: "[ / ]", desc: getCopy("arm.angle.label") }
      ])
    );

    const actions = document.createElement("div");
    actions.className = "help-dialog-actions";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-text btn-outlined";
    closeBtn.textContent = getCopy("help.close.label");
    closeBtn.setAttribute("aria-label", getCopy("help.close.label.aria"));
    closeBtn.addEventListener("click", () => closeHelpModal(true));
    actions.appendChild(closeBtn);
    panel.appendChild(actions);

    dialogLayer.appendChild(panel);
    dialogScrim.hidden = false;

    const cleanupTrap = attachFocusTrap(panel, () => closeHelpModal(true));
    const state = {
      panel,
      cleanupTrap,
      invoker: invoker || document.activeElement
    };
    helpState = state;
    syncModalBodyClass();

    requestAnimationFrame(() => {
      if (helpState !== state) return;
      dialogScrim.classList.add("is-open");
      panel.classList.add("is-open");
      closeBtn.focus();
    });
    return true;
  }

  dialogScrim.addEventListener("click", () => {
    if (postcardState) closePostcardPreview();
    if (helpState) closeHelpModal(true);
  });

  // ── Share Panel (Wide Popover w 360 / Compact Modal Sheet — UX_SPEC_V1_1 §5) ─
  function closeSharePanel(returnFocus = true) {
    if (!shareState) return false;
    const {
      container,
      isSheet,
      cleanupTrap,
      outsideHandler,
      cleanupViewport,
      flushDedication,
      invoker
    } = shareState;
    shareState = null;
    syncModalBodyClass();
    if (flushDedication) flushDedication();
    if (cleanupTrap) cleanupTrap();
    if (outsideHandler) document.removeEventListener("pointerdown", outsideHandler, true);
    if (cleanupViewport) cleanupViewport();
    if (onSharePanelToggle) onSharePanelToggle(false);
    container.classList.remove("is-open");
    if (isSheet) {
      sheetScrim.classList.remove("is-open");
    }
    const delay = isReducedMotion() ? 150 : 180;
    setTimeout(() => {
      if (container.parentNode) container.parentNode.removeChild(container);
      if (isSheet && sheetLayer.children.length === 0) {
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
    return true;
  }

  sheetScrim.addEventListener("click", () => {
    if (shareState && shareState.isSheet) closeSharePanel(true);
  });

  function buildShareFallbackView({ url, isCardLink, onDone }) {
    const wrap = document.createElement("div");
    wrap.className = "share-panel-body";

    const title = document.createElement("h2");
    title.id = "share-panel-title";
    title.className = "dialog-title t2-title";
    title.textContent = isCardLink ? getCopy("gift.fallback.title") : STRINGS["share.fallback.title"];
    wrap.appendChild(title);

    const body = document.createElement("p");
    body.className = "t5-control";
    body.style.margin = "0";
    body.style.color = "var(--c-ink-2)";
    body.textContent = STRINGS["share.fallback.body"];
    wrap.appendChild(body);

    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.className = "share-link-input";
    input.value = url;
    input.setAttribute(
      "aria-label",
      isCardLink ? getCopy("gift.fallback.field.aria") : STRINGS["share.fallback.field.aria"]
    );
    input.addEventListener("focus", () => {
      try {
        input.select();
      } catch {
        // ignore
      }
    });
    wrap.appendChild(input);

    const actions = document.createElement("div");
    actions.className = "share-fallback-actions";
    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "btn-text btn-outlined";
    doneBtn.textContent = STRINGS["share.fallback.done"];
    doneBtn.setAttribute("aria-label", STRINGS["share.fallback.done.aria"]);
    doneBtn.addEventListener("click", () => onDone());
    actions.appendChild(doneBtn);
    wrap.appendChild(actions);

    return { wrap, input };
  }

  function openSharePanel({
    anchorEl,
    invoker,
    dedication = "",
    cardMode = false,
    isRecording = false,
    recordProgress = 0,
    isSkySilent = false,
    onDedicationChange,
    onCardModeChange,
    onCopyLink,
    onSaveAudio
  }) {
    // Toggle closed if clicking the same Share Sky trigger while already open
    if (shareState && anchorEl && shareState.anchorEl === anchorEl && !shareState.isSheet) {
      closeSharePanel(true);
      return;
    }
    if (shareState) closeSharePanel(false);
    if (postcardState) closePostcardPreview();
    if (helpState) closeHelpModal(false);
    dismissNonActionInfoToast();

    const wide = isWide();
    const container = document.createElement("div");
    container.setAttribute("role", "dialog");
    container.setAttribute("aria-modal", wide ? "false" : "true");
    container.setAttribute("aria-labelledby", "share-panel-title");

    const title = document.createElement("h2");
    title.id = "share-panel-title";
    title.className = "dialog-title t2-title";
    title.textContent = getCopy("gift.panel.title");

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = wide ? "btn-icon" : "btn-icon sheet-close-btn";
    closeBtn.setAttribute("aria-label", getCopy("gift.close.label.aria"));
    closeBtn.appendChild(createIcon("close", 20));
    closeBtn.addEventListener("click", () => closeSharePanel(true));

    if (wide) {
      container.className = "popover popover-share";
      if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        const width = Math.min(360, window.innerWidth - 48);
        const left = Math.max(24, Math.min(window.innerWidth - width - 24, rect.left + rect.width / 2 - width / 2));
        container.style.left = `${Math.round(left)}px`;
        container.style.top = "88px";
      } else {
        container.style.right = "24px";
        container.style.top = "88px";
      }
      const header = document.createElement("div");
      header.className = "share-panel-header";
      header.appendChild(title);
      header.appendChild(closeBtn);
      container.appendChild(header);
    } else {
      container.className = "sheet-modal sheet-share";
      title.tabIndex = -1;
      const topBar = document.createElement("div");
      topBar.className = "sheet-top-bar";
      const grabber = document.createElement("div");
      grabber.className = "inspector-grabber";
      grabber.setAttribute("aria-hidden", "true");
      topBar.appendChild(grabber);
      topBar.appendChild(closeBtn);
      container.appendChild(topBar);
      container.appendChild(title);
    }

    const contentHost = document.createElement("div");
    contentHost.className = "share-panel-body";

    // 1. Dedication Field (UX_SPEC_V1_1 §5.2)
    const dedGroup = document.createElement("div");
    dedGroup.className = "dedication-group";

    const dedLabelRow = document.createElement("div");
    dedLabelRow.className = "dedication-label-row";
    const dedLabel = document.createElement("label");
    dedLabel.className = "t6-micro";
    dedLabel.htmlFor = "dedication-input";
    dedLabel.textContent = getCopy("gift.dedication.label");

    const dedCount = document.createElement("span");
    dedCount.id = "dedication-count";
    dedCount.className = "t6-micro dedication-count";

    dedLabelRow.appendChild(dedLabel);
    dedLabelRow.appendChild(dedCount);

    const dedInput = document.createElement("input");
    dedInput.id = "dedication-input";
    dedInput.type = "text";
    dedInput.inputMode = "text";
    dedInput.autocomplete = "off";
    dedInput.spellcheck = true;
    dedInput.className = "dedication-input";
    dedInput.placeholder = getCopy("gift.dedication.placeholder");
    dedInput.value = dedication;
    dedInput.setAttribute("aria-label", formatCopy("gift.dedication.label.aria", { max: DEDICATION_MAX_CODEPOINTS }));
    dedInput.setAttribute("aria-describedby", "dedication-count dedication-hint dedication-cleaned");

    const dedHint = document.createElement("p");
    dedHint.id = "dedication-hint";
    dedHint.className = "t3-note dedication-hint";
    dedHint.textContent = getCopy("gift.dedication.hint");

    const dedCleaned = document.createElement("p");
    dedCleaned.id = "dedication-cleaned";
    dedCleaned.className = "t3-note dedication-cleaned";
    dedCleaned.setAttribute("aria-live", "polite");
    dedCleaned.textContent = getCopy("gift.dedication.cleaned");
    dedCleaned.hidden = true;

    dedGroup.appendChild(dedLabelRow);
    dedGroup.appendChild(dedInput);
    dedGroup.appendChild(dedHint);
    dedGroup.appendChild(dedCleaned);

    let dedCommitTimer = null;
    let limitAnnounced = false;
    let lastCommittedDedication = dedication;

    function updateCounter(rawVal) {
      const cleaned = sanitizeDedicationWithMeta(rawVal, DEDICATION_MAX_CODEPOINTS);
      const chars = Array.from(cleaned.value).length;
      dedCount.textContent = formatCopy("gift.dedication.count", {
        chars,
        max: DEDICATION_MAX_CODEPOINTS
      });
      dedCount.setAttribute(
        "aria-label",
        formatCopy("gift.dedication.count.aria", { chars, max: DEDICATION_MAX_CODEPOINTS })
      );
      if (chars < DEDICATION_MAX_CODEPOINTS) {
        limitAnnounced = false;
      }
      return cleaned;
    }

    function announceLimitOnce() {
      if (limitAnnounced) return;
      limitAnnounced = true;
      if (onAnnounce) {
        onAnnounce(formatCopy("gift.dedication.limit", { max: DEDICATION_MAX_CODEPOINTS }));
      }
    }

    function commitDedication(meta, immediate = false) {
      if (dedCommitTimer !== null) {
        clearTimeout(dedCommitTimer);
        dedCommitTimer = null;
      }
      const run = () => {
        if (meta.value !== lastCommittedDedication || meta.removedChars || meta.truncated) {
          lastCommittedDedication = meta.value;
          if (onDedicationChange) onDedicationChange(meta);
        }
      };
      if (immediate) {
        run();
      } else {
        dedCommitTimer = setTimeout(() => {
          dedCommitTimer = null;
          run();
        }, 300);
      }
    }

    updateCounter(dedication);

    // Code-point-accurate beforeinput guard (skips IME composition — RT11-SEC1, TC-11.3.11)
    dedInput.addEventListener("beforeinput", (e) => {
      if (e.isComposing) return;
      if (!e.inputType || !e.inputType.startsWith("insert")) return;
      if (e.inputType === "insertFromPaste") return; // handled in paste listener
      const inserted = typeof e.data === "string" ? e.data : "";
      if (!inserted) return;
      const start = dedInput.selectionStart ?? dedInput.value.length;
      const end = dedInput.selectionEnd ?? dedInput.value.length;
      const prospective = dedInput.value.slice(0, start) + inserted + dedInput.value.slice(end);
      const cleanProspective = sanitizeDedicationWithMeta(prospective, DEDICATION_MAX_CODEPOINTS + 1);
      if (Array.from(cleanProspective.value).length > DEDICATION_MAX_CODEPOINTS) {
        e.preventDefault();
        announceLimitOnce();
      }
    });

    // Paste: sanitize immediately, show cleaned note if anything removed, cap to 72 cp
    dedInput.addEventListener("paste", (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      e.preventDefault();
      const rawPaste = cd.getData("text/plain") || "";
      const start = dedInput.selectionStart ?? dedInput.value.length;
      const end = dedInput.selectionEnd ?? dedInput.value.length;
      const prospective = dedInput.value.slice(0, start) + rawPaste + dedInput.value.slice(end);
      const meta = sanitizeDedicationWithMeta(prospective, DEDICATION_MAX_CODEPOINTS);
      dedInput.value = meta.value;
      dedCleaned.hidden = !meta.removedChars;
      if (meta.truncated) announceLimitOnce();
      updateCounter(meta.value);
      commitDedication(meta, false);
    });

    // Typing / IME commit: update counter without rewriting typed input mid-entry (UX_SPEC §5.2)
    dedInput.addEventListener("input", (e) => {
      if (e.isComposing) return;
      dedCleaned.hidden = true;
      const meta = updateCounter(dedInput.value);
      if (meta.truncated) {
        dedInput.value = meta.value;
        announceLimitOnce();
      }
      commitDedication(meta, false);
    });

    dedInput.addEventListener("compositionend", () => {
      const meta = updateCounter(dedInput.value);
      if (meta.truncated) {
        dedInput.value = meta.value;
        announceLimitOnce();
      }
      commitDedication(meta, false);
    });

    // Blur: display exact sanitized string; notify if non-trivial hidden/control chars stripped (V11-MN-04)
    dedInput.addEventListener("blur", () => {
      const meta = sanitizeDedicationWithMeta(dedInput.value, DEDICATION_MAX_CODEPOINTS);
      if (meta.value !== dedInput.value) {
        dedInput.value = meta.value;
      }
      if (meta.removedChars) {
        dedCleaned.hidden = false;
      }
      updateCounter(meta.value);
      commitDedication(meta, true);
    });

    dedInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        const meta = sanitizeDedicationWithMeta(dedInput.value, DEDICATION_MAX_CODEPOINTS);
        dedInput.value = meta.value;
        updateCounter(meta.value);
        commitDedication(meta, true);
        triggerCopy();
      }
    });

    // 2. Send as Greeting Card Switch Row (UX_SPEC_V1_1 §5.3)
    let localCardMode = Boolean(cardMode);
    const cardRow = document.createElement("button");
    cardRow.type = "button";
    cardRow.className = "switch-row";
    cardRow.setAttribute("role", "switch");
    cardRow.setAttribute("aria-checked", localCardMode ? "true" : "false");
    cardRow.setAttribute("aria-label", getCopy("gift.card.label.aria"));

    const cardLbl = document.createElement("span");
    cardLbl.className = "t5-control";
    cardLbl.textContent = getCopy("gift.card.label");

    const cardRight = document.createElement("span");
    cardRight.className = "switch-right";
    const cardStateText = document.createElement("span");
    cardStateText.className = "t5-control switch-state-text";
    cardStateText.textContent = localCardMode ? getCopy("gift.card.on") : getCopy("gift.card.off");
    const cardTrack = document.createElement("span");
    cardTrack.className = "switch-track";
    cardTrack.setAttribute("aria-hidden", "true");
    const cardKnob = document.createElement("span");
    cardKnob.className = "switch-knob";
    cardTrack.appendChild(cardKnob);
    cardRight.appendChild(cardStateText);
    cardRight.appendChild(cardTrack);
    cardRow.appendChild(cardLbl);
    cardRow.appendChild(cardRight);
    if (tooltip) {
      tooltip.attach(cardRow, () => getCopy("gift.card.tip"));
    }

    // 3. Copy Link (Primary CTA)
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn-text btn-primary share-copy-btn";
    copyBtn.textContent = getCopy("gift.copy.label");
    if (tooltip) {
      tooltip.attach(copyBtn, () => getCopy("gift.copy.tip"));
    }

    function syncCardToggleUi() {
      cardRow.setAttribute("aria-checked", localCardMode ? "true" : "false");
      cardStateText.textContent = localCardMode ? getCopy("gift.card.on") : getCopy("gift.card.off");
      copyBtn.setAttribute(
        "aria-label",
        localCardMode ? getCopy("gift.copy.card.aria") : getCopy("gift.copy.label.aria")
      );
    }
    syncCardToggleUi();

    cardRow.addEventListener("click", () => {
      localCardMode = !localCardMode;
      syncCardToggleUi();
      if (onCardModeChange) onCardModeChange(localCardMode);
    });

    async function triggerCopy() {
      const meta = sanitizeDedicationWithMeta(dedInput.value, DEDICATION_MAX_CODEPOINTS);
      dedInput.value = meta.value;
      updateCounter(meta.value);
      commitDedication(meta, true);

      if (!onCopyLink) return;
      const result = await onCopyLink({ cardMode: localCardMode, dedication: meta.value });
      if (!shareState || shareState.container !== container) return;
      if (!result) return;
      if (result.copied) {
        closeSharePanel(true);
        showToast({
          text: localCardMode ? getCopy("gift.toast.card_copied") : STRINGS["toast.share_copied"],
          variant: "info",
          durationMs: 4000
        });
      } else if (result.url) {
        // Replace Share panel content in place with fallback read-only link box (UX_SPEC_V1_1 §5.3)
        while (contentHost.firstChild) contentHost.removeChild(contentHost.firstChild);
        if (wide) {
          title.textContent = localCardMode ? getCopy("gift.fallback.title") : STRINGS["share.fallback.title"];
        }
        const fb = buildShareFallbackView({
          url: result.url,
          isCardLink: localCardMode,
          onDone: () => closeSharePanel(true)
        });
        if (wide) {
          // Header already carries the title on Wide
          const firstTitle = fb.wrap.querySelector("h2");
          if (firstTitle) firstTitle.remove();
        } else {
          title.hidden = true;
        }
        contentHost.appendChild(fb.wrap);
        requestAnimationFrame(() => {
          fb.input.focus();
          fb.input.select();
        });
      }
    }

    copyBtn.addEventListener("click", () => {
      triggerCopy();
    });

    // 4. Divider + Secondary Save Audio (16s WAV — UX_SPEC_V1_1 §5.4)
    const divider = document.createElement("div");
    divider.className = "share-divider";
    divider.setAttribute("aria-hidden", "true");

    const wavBtn = document.createElement("button");
    wavBtn.type = "button";
    wavBtn.className = "btn-text has-icon wav-export-btn";
    wavBtn.appendChild(createIcon("wave", 20));
    const wavLabel = document.createElement("span");
    wavLabel.textContent = getCopy("wav.export.label");
    wavBtn.appendChild(wavLabel);
    const wavBar = document.createElement("span");
    wavBar.className = "wav-progress-bar";
    wavBar.setAttribute("aria-hidden", "true");
    wavBtn.appendChild(wavBar);

    let wavBusy = Boolean(isRecording);
    let wavSilent = Boolean(isSkySilent);

    function syncWavButton({ recording, progress01, silent }) {
      wavBusy = Boolean(recording);
      if (typeof silent === "boolean") wavSilent = silent;
      if (wavBusy) {
        wavLabel.textContent = getCopy("wav.rendering.label");
        wavBtn.setAttribute("aria-label", getCopy("wav.rendering.label.aria"));
        wavBtn.setAttribute("aria-disabled", "true");
        wavBtn.setAttribute("aria-busy", "true");
        const pct = Number.isFinite(progress01) ? Math.max(4, Math.min(100, Math.round(progress01 * 100))) : 100;
        wavBar.style.width = `${pct}%`;
        wavBar.hidden = false;
      } else {
        wavLabel.textContent = getCopy("wav.export.label");
        wavBtn.setAttribute("aria-label", getCopy("wav.export.label.aria"));
        wavBtn.removeAttribute("aria-disabled");
        wavBtn.removeAttribute("aria-busy");
        wavBar.style.width = "0%";
        wavBar.hidden = true;
      }
    }

    syncWavButton({ recording: isRecording, progress01: recordProgress, silent: isSkySilent });

    if (tooltip) {
      tooltip.attach(wavBtn, () => {
        if (wavBusy) return getCopy("wav.rendering.tip");
        if (wavSilent) return getCopy("wav.silent.tip");
        return getCopy("wav.export.tip");
      });
    }

    wavBtn.addEventListener("click", () => {
      if (wavBusy || wavBtn.getAttribute("aria-disabled") === "true") return;
      if (onSaveAudio) onSaveAudio();
    });

    contentHost.appendChild(dedGroup);
    contentHost.appendChild(cardRow);
    contentHost.appendChild(copyBtn);
    contentHost.appendChild(divider);
    contentHost.appendChild(wavBtn);
    container.appendChild(contentHost);

    // Compact visualViewport keyboard lift with max-height & offsetTop guard (V11-SB-01 / D-V11-13 / RT11-SAF1)
    let cleanupViewport = null;
    let outsideHandler = null;
    if (wide) {
      popoverLayer.appendChild(container);
      outsideHandler = (e) => {
        if (!container.contains(e.target) && (!anchorEl || !anchorEl.contains(e.target))) {
          closeSharePanel(false);
        }
      };
      setTimeout(() => {
        if (shareState && shareState.container === container) {
          document.addEventListener("pointerdown", outsideHandler, true);
        }
      }, 0);
    } else {
      sheetScrim.hidden = false;
      sheetLayer.appendChild(container);
      const vv = typeof window !== "undefined" ? window.visualViewport : null;
      if (vv) {
        const updateVv = () => {
          const kbOffset = Math.max(0, Math.round(window.innerHeight - vv.height - (vv.offsetTop || 0)));
          container.style.setProperty("--vv-kb-offset", `${kbOffset}px`);
          container.style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
        };
        updateVv();
        vv.addEventListener("resize", updateVv);
        vv.addEventListener("scroll", updateVv);
        cleanupViewport = () => {
          vv.removeEventListener("resize", updateVv);
          vv.removeEventListener("scroll", updateVv);
        };
      }
    }

    const cleanupTrap = attachFocusTrap(container, () => closeSharePanel(true));
    const flushDedication = () => {
      if (dedCommitTimer !== null) {
        clearTimeout(dedCommitTimer);
        dedCommitTimer = null;
        const meta = sanitizeDedicationWithMeta(dedInput.value, DEDICATION_MAX_CODEPOINTS);
        commitDedication(meta, true);
      }
    };

    shareState = {
      container,
      anchorEl,
      isSheet: !wide,
      cleanupTrap,
      outsideHandler,
      cleanupViewport,
      flushDedication,
      syncWavButton,
      invoker: invoker || anchorEl || document.activeElement
    };
    syncModalBodyClass();
    if (onSharePanelToggle) onSharePanelToggle(true);

    requestAnimationFrame(() => {
      if (!shareState || shareState.container !== container) return;
      if (!wide) sheetScrim.classList.add("is-open");
      container.classList.add("is-open");
      // Autofocus input on Wide ONLY; focus title on Compact so virtual keyboard doesn't cover sheet (UX_SPEC §5.1)
      if (wide) {
        dedInput.focus();
      } else {
        title.focus();
      }
    });
  }

  function updateShareWavState({ recording, progress01, silent }) {
    if (shareState && shareState.syncWavButton) {
      shareState.syncWavButton({ recording, progress01, silent });
    }
  }

  // Backward-compatible direct Share Fallback entry point
  function openShareFallback({ url, anchorEl, invoker, isCardLink = false }) {
    if (shareState) closeSharePanel(false);
    const wide = isWide();
    const container = document.createElement("div");
    container.setAttribute("role", "dialog");
    container.setAttribute("aria-modal", wide ? "false" : "true");
    container.setAttribute("aria-labelledby", "share-panel-title");
    container.className = wide ? "popover popover-share" : "sheet-modal sheet-share";
    if (wide) {
      container.style.right = "24px";
      container.style.top = "88px";
    }
    const fb = buildShareFallbackView({
      url,
      isCardLink,
      onDone: () => closeSharePanel(true)
    });
    container.appendChild(fb.wrap);
    if (wide) {
      popoverLayer.appendChild(container);
    } else {
      sheetScrim.hidden = false;
      sheetLayer.appendChild(container);
    }
    const cleanupTrap = attachFocusTrap(container, () => closeSharePanel(true));
    shareState = {
      container,
      anchorEl,
      isSheet: !wide,
      cleanupTrap,
      outsideHandler: null,
      cleanupViewport: null,
      flushDedication: null,
      syncWavButton: null,
      invoker: invoker || anchorEl || document.activeElement
    };
    syncModalBodyClass();
    requestAnimationFrame(() => {
      if (!shareState || shareState.container !== container) return;
      if (!wide) sheetScrim.classList.add("is-open");
      container.classList.add("is-open");
      fb.input.focus();
      fb.input.select();
    });
  }

  // ── Playable Greeting Card Veil (?card=1 — UX_SPEC_V1_1 §6, D-V11-6) ──────
  function dismissCardVeil(onFinished) {
    if (!cardVeilState) return false;
    const { panel, cleanupTrap, cleanupDocEsc, enterTimer } = cardVeilState;
    cardVeilState = null;
    if (enterTimer !== null) clearTimeout(enterTimer);
    if (cleanupTrap) cleanupTrap();
    if (cleanupDocEsc) cleanupDocEsc();

    panel.classList.remove("is-open");
    panel.classList.add("is-leaving");
    if (cardVeilLayer) cardVeilLayer.classList.add("is-leaving");

    const veilDelay = isReducedMotion() ? 150 : 480;
    setTimeout(() => {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      if (cardVeilLayer) {
        cardVeilLayer.classList.remove("is-leaving");
        cardVeilLayer.hidden = true;
      }
      if (onFinished) onFinished();
      flushQueuedToasts();
    }, veilDelay);
    return true;
  }

  function openCardVeil({ skyTitle, dedication = "", onListen, onDismissSilent }) {
    if (!cardVeilLayer) return false;
    if (cardVeilState) dismissCardVeil();

    const cleanDed = sanitizeDedicationWithMeta(dedication, DEDICATION_MAX_CODEPOINTS).value;
    const panel = document.createElement("div");
    panel.className = "card-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", getCopy("card.dialog.aria"));
    panel.setAttribute("aria-describedby", "card-dedication-group");

    // 1. Wordmark (T1)
    const wordmark = document.createElement("span");
    wordmark.className = "t1-wordmark card-wordmark";
    wordmark.textContent = STRINGS["app.title"];

    // 2. Eyebrow (T3 italic)
    const eyebrow = document.createElement("p");
    eyebrow.className = "t3-note card-eyebrow";
    eyebrow.textContent = getCopy("card.eyebrow");

    // 3. Sky Title (T7 display 28/36)
    const titleEl = document.createElement("h1");
    titleEl.className = "t7-display card-title";
    titleEl.textContent = String(skyTitle || STRINGS["preset.winter_solstice.title"]);

    // 4. Dedication OR poetic fallback (T4 italic, strictly textContent, never both)
    const dedGroup = document.createElement("p");
    dedGroup.id = "card-dedication-group";
    dedGroup.className = "t4-whisper card-dedication";
    dedGroup.setAttribute("role", "group");
    dedGroup.setAttribute("aria-label", getCopy("card.dedication.aria"));
    dedGroup.textContent = cleanDed || getCopy("card.fallback_line");

    // 5. Primary CTA: Listen & Open Sky (SYNCHRONOUS audio unlock inside gesture!)
    const listenBtn = document.createElement("button");
    listenBtn.type = "button";
    listenBtn.className = "btn-text btn-primary card-listen-btn";
    listenBtn.appendChild(createIcon("speaker-on", 20));
    const listenLbl = document.createElement("span");
    listenLbl.textContent = getCopy("card.listen.label");
    listenBtn.appendChild(listenLbl);
    listenBtn.setAttribute("aria-label", getCopy("card.listen.label.aria"));
    if (tooltip) {
      tooltip.attach(listenBtn, () => getCopy("card.listen.tip"));
    }

    // 6. Quiet Secondary: Open without sound
    const silentBtn = document.createElement("button");
    silentBtn.type = "button";
    silentBtn.className = "btn-text card-silent-btn";
    silentBtn.textContent = getCopy("card.silent.label");

    // 7. Footer (T3)
    const footer = document.createElement("p");
    footer.className = "t3-note card-footer";
    footer.textContent = getCopy("card.footer");

    panel.appendChild(wordmark);
    panel.appendChild(eyebrow);
    panel.appendChild(titleEl);
    panel.appendChild(dedGroup);
    panel.appendChild(listenBtn);
    panel.appendChild(silentBtn);
    panel.appendChild(footer);

    let dismissed = false;
    listenBtn.addEventListener("click", () => {
      if (dismissed) return;
      dismissed = true;
      // CRITICAL (TC-11.3.7 / MC-11-15(a) / RT11-SAF2): call onListen SYNCHRONOUSLY as statement #1!
      if (onListen) onListen();
      dismissCardVeil();
    });

    silentBtn.addEventListener("click", () => {
      if (dismissed) return;
      dismissed = true;
      if (onDismissSilent) onDismissSilent("silent");
      dismissCardVeil();
    });

    const triggerSilentEscape = () => {
      if (dismissed) return;
      dismissed = true;
      // Escape closes silently — NEVER unlocks audio (D-V11-6 / MC-11-15(b))
      if (onDismissSilent) onDismissSilent("escape");
      dismissCardVeil();
    };

    const cleanupTrap = attachFocusTrap(panel, triggerSilentEscape);
    const docEscHandler = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        triggerSilentEscape();
      }
    };
    document.addEventListener("keydown", docEscHandler);
    const cleanupDocEsc = () => document.removeEventListener("keydown", docEscHandler);

    cardVeilLayer.hidden = false;
    cardVeilLayer.classList.remove("is-leaving");
    cardVeilLayer.appendChild(panel);

    const enterDelay = isReducedMotion() ? 0 : 600;
    const enterTimer = setTimeout(() => {
      if (!cardVeilState || cardVeilState.panel !== panel) return;
      cardVeilState.enterTimer = null;
      panel.classList.add("is-open");
      listenBtn.focus();
    }, enterDelay);

    if (enterDelay === 0) {
      requestAnimationFrame(() => {
        if (cardVeilState && cardVeilState.panel === panel) {
          panel.classList.add("is-open");
          listenBtn.focus();
        }
      });
    }

    cardVeilState = { panel, cleanupTrap, cleanupDocEsc, enterTimer, listenBtn };
    return true;
  }

  // ── Drop Overlay (S19 — Drag-and-Drop Sky JSON) ───────────────────────────
  const dropFrame = document.createElement("div");
  dropFrame.className = "drop-overlay-frame";
  const dropPlaque = document.createElement("div");
  dropPlaque.className = "drop-overlay-plaque t4-whisper";
  dropPlaque.textContent = STRINGS["drop.overlay"];
  dropFrame.appendChild(dropPlaque);
  dropOverlay.appendChild(dropFrame);

  let dragDepth = 0;
  let dropVisible = false;

  function showDropOverlay() {
    if (dropVisible || cardVeilState) return;
    dropVisible = true;
    dropOverlay.hidden = false;
    requestAnimationFrame(() => {
      if (dropVisible) dropOverlay.classList.add("is-visible");
    });
  }

  function hideDropOverlay() {
    dragDepth = 0;
    if (!dropVisible) return false;
    dropVisible = false;
    dropOverlay.classList.remove("is-visible");
    const delay = isReducedMotion() ? 150 : 160;
    setTimeout(() => {
      if (!dropVisible) dropOverlay.hidden = true;
    }, delay);
    return true;
  }

  function hasFileTransfer(e) {
    const dt = e.dataTransfer;
    if (!dt || !dt.types) return false;
    return Array.from(dt.types).includes("Files");
  }

  window.addEventListener("dragenter", (e) => {
    if (!hasFileTransfer(e) || cardVeilState) return;
    e.preventDefault();
    dragDepth += 1;
    showDropOverlay();
  });

  window.addEventListener("dragover", (e) => {
    if (!hasFileTransfer(e) || cardVeilState) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (e) => {
    if (!dropVisible) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) hideDropOverlay();
  });

  window.addEventListener("drop", (e) => {
    if (!hasFileTransfer(e) || cardVeilState) return;
    e.preventDefault();
    hideDropOverlay();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && onFileDropped) {
      onFileDropped(file);
    }
  });

  function isAnyModalOpen() {
    return Boolean(postcardState || shareState || cardVeilState || helpState);
  }

  function closeTopModal() {
    if (helpState) return closeHelpModal(true);
    if (postcardState) return closePostcardPreview();
    if (shareState) return closeSharePanel(true);
    if (dropVisible) return hideDropOverlay();
    return false;
  }

  return {
    showToast,
    dismissToast,
    dismissNonActionInfoToast,
    flushQueuedToasts,
    openPostcardPreview,
    closePostcardPreview,
    openHelpModal,
    closeHelpModal,
    openSharePanel,
    closeSharePanel,
    updateShareWavState,
    openShareFallback,
    closeShareFallback: closeSharePanel,
    openCardVeil,
    dismissCardVeil,
    hideDropOverlay,
    isAnyModalOpen,
    isPostcardOpen: () => Boolean(postcardState),
    isHelpOpen: () => Boolean(helpState),
    isShareOpen: () => Boolean(shareState),
    isCardVeilOpen: () => Boolean(cardVeilState),
    closeTopModal,
    announce: (msg) => {
      if (onAnnounce) onAnnounce(msg);
    },
    getCopy
  };
}
