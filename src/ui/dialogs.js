/**
 * CARILLON v1.0 — Dialogs, Toasts, Postcard Preview, Share Fallback & Drop Overlay
 * Zero innerHTML (DOM builders only). Named exports only.
 */

import { STRINGS, getCopy } from "./copy.js";
import { createIcon } from "./icons.js";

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
  isWide,
  isReducedMotion,
  onAnnounce,
  onPostcardExported,
  onFileDropped
}) {
  // ── Toast State (One at a time, pause on hover/focus) ─────────────────────
  let activeToastEl = null;
  let activeToastMeta = null;
  let toastTimer = null;
  let toastRemainingMs = 0;
  let toastStartedAt = 0;
  let toastPaused = false;
  let lastSkyFullToastMs = -Infinity;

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

  function showToast({ text, variant = "info", durationMs, actionLabel, actionAria, onAction, throttleKey }) {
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

  // ── Postcard Preview Modal (S16) ──────────────────────────────────────────
  let postcardState = null;

  function syncModalBodyClass() {
    if (typeof document !== "undefined" && document.body) {
      const hasModal = Boolean(postcardState || (shareState && shareState.isSheet));
      document.body.classList.toggle("has-modal-dialog", hasModal);
    }
  }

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
      if (!postcardState && !shareState) {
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
    if (shareState) closeShareFallback();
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
          // Convert data URL to Blob so download always uses Blob + URL.revokeObjectURL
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
          }, 1500);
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

  dialogScrim.addEventListener("click", () => {
    if (postcardState) closePostcardPreview();
  });

  // ── Share Fallback (Wide Popover / Compact Bottom Sheet — S17) ────────────
  let shareState = null;

  function closeShareFallback() {
    if (!shareState) return false;
    const { container, isSheet, cleanupTrap, outsideHandler, invoker } = shareState;
    shareState = null;
    syncModalBodyClass();
    if (cleanupTrap) cleanupTrap();
    if (outsideHandler) document.removeEventListener("pointerdown", outsideHandler, true);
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
    if (invoker && typeof invoker.focus === "function") {
      try {
        invoker.focus();
      } catch {
        // ignore
      }
    }
    return true;
  }

  function openShareFallback({ url, anchorEl, invoker }) {
    if (shareState) closeShareFallback();
    const wide = isWide();

    const container = document.createElement("div");
    container.setAttribute("role", "dialog");
    container.setAttribute("aria-modal", wide ? "false" : "true");
    container.setAttribute("aria-labelledby", "share-fallback-title");

    if (wide) {
      container.className = "popover popover-share";
      if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        const width = Math.min(360, window.innerWidth - 48);
        const left = Math.max(24, Math.min(window.innerWidth - width - 24, rect.right - width));
        container.style.left = `${Math.round(left)}px`;
        container.style.top = `${Math.round(rect.bottom + 8)}px`;
      } else {
        container.style.right = "24px";
        container.style.top = "88px";
      }
    } else {
      container.className = "sheet-modal";
      const topBar = document.createElement("div");
      topBar.className = "sheet-top-bar";
      const grabber = document.createElement("div");
      grabber.className = "inspector-grabber";
      grabber.setAttribute("aria-hidden", "true");
      topBar.appendChild(grabber);

      const closeIconBtn = document.createElement("button");
      closeIconBtn.type = "button";
      closeIconBtn.className = "btn-icon sheet-close-btn";
      closeIconBtn.setAttribute("aria-label", STRINGS["sheet.close.aria"]);
      closeIconBtn.appendChild(createIcon("close", 20));
      closeIconBtn.addEventListener("click", () => closeShareFallback());
      topBar.appendChild(closeIconBtn);
      container.appendChild(topBar);
    }

    const inner = document.createElement("div");
    inner.className = "sheet-sections";
    inner.style.gap = "12px";

    const title = document.createElement("h2");
    title.id = "share-fallback-title";
    title.className = "dialog-title t2-title";
    title.textContent = STRINGS["share.fallback.title"];
    inner.appendChild(title);

    const body = document.createElement("p");
    body.className = "t5-control";
    body.style.margin = "0";
    body.style.color = "var(--c-ink-2)";
    body.textContent = STRINGS["share.fallback.body"];
    inner.appendChild(body);

    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.className = "share-link-input";
    input.value = url;
    input.setAttribute("aria-label", STRINGS["share.fallback.field.aria"]);
    input.addEventListener("focus", () => {
      try {
        input.select();
      } catch {
        // ignore
      }
    });
    inner.appendChild(input);

    const actions = document.createElement("div");
    actions.className = "share-fallback-actions";
    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "btn-text btn-outlined";
    doneBtn.textContent = STRINGS["share.fallback.done"];
    doneBtn.setAttribute("aria-label", STRINGS["share.fallback.done.aria"]);
    doneBtn.addEventListener("click", () => closeShareFallback());
    actions.appendChild(doneBtn);
    inner.appendChild(actions);

    container.appendChild(inner);

    let outsideHandler = null;
    if (wide) {
      popoverLayer.appendChild(container);
      outsideHandler = (e) => {
        if (!container.contains(e.target) && (!anchorEl || !anchorEl.contains(e.target))) {
          closeShareFallback();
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
    }

    const cleanupTrap = attachFocusTrap(container, () => closeShareFallback());
    shareState = {
      container,
      isSheet: !wide,
      cleanupTrap,
      outsideHandler,
      invoker: invoker || anchorEl || document.activeElement
    };
    syncModalBodyClass();

    requestAnimationFrame(() => {
      if (!shareState || shareState.container !== container) return;
      if (!wide) sheetScrim.classList.add("is-open");
      container.classList.add("is-open");
      input.focus();
      input.select();
    });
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
    if (dropVisible) return;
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
    if (!hasFileTransfer(e)) return;
    e.preventDefault();
    dragDepth += 1;
    showDropOverlay();
  });

  window.addEventListener("dragover", (e) => {
    if (!hasFileTransfer(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (e) => {
    if (!dropVisible) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) hideDropOverlay();
  });

  window.addEventListener("drop", (e) => {
    if (!hasFileTransfer(e)) return;
    e.preventDefault();
    hideDropOverlay();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && onFileDropped) {
      onFileDropped(file);
    }
  });

  function isAnyModalOpen() {
    return Boolean(postcardState || shareState);
  }

  function closeTopModal() {
    if (postcardState) return closePostcardPreview();
    if (shareState) return closeShareFallback();
    if (dropVisible) return hideDropOverlay();
    return false;
  }

  return {
    showToast,
    dismissToast,
    openPostcardPreview,
    closePostcardPreview,
    openShareFallback,
    closeShareFallback,
    hideDropOverlay,
    isAnyModalOpen,
    isPostcardOpen: () => Boolean(postcardState),
    isShareOpen: () => Boolean(shareState),
    closeTopModal,
    announce: (msg) => {
      if (onAnnounce) onAnnounce(msg);
    },
    getCopy
  };
}
