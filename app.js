// Patel Co Working — Interactive Navigation, Gallery Carousel, Modal Dialogs, and Form Handling

let supportsDisplayTransition;

function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    supportsDisplayTransition = false;
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeModalDialog(dialog) {
  if (!dialog?.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((resolve) => setTimeout(resolve, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

function setupModalDialog(dialog) {
  if (!dialog) return;

  // Route Esc / light-dismiss cancel events through closeModalDialog so fallback animations run
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeModalDialog(dialog);
  });

  // Fallback light-dismiss for browsers without closedby="any"
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = isOutside(event);
    });
    dialog.addEventListener('pointerup', (event) => {
      if (pressedOutside && isOutside(event)) {
        closeModalDialog(dialog);
      }
      pressedOutside = false;
    });
  }

  for (const closeBtn of dialog.querySelectorAll('[data-close-dialog]')) {
    closeBtn.addEventListener('click', () => closeModalDialog(dialog));
  }
}

function initMobileNavigation() {
  const menuBtn = document.querySelector('[data-open-mobile-nav]');
  const navDialog = document.getElementById('mobile-nav-dialog');
  if (!menuBtn || !navDialog) return;

  setupModalDialog(navDialog);
  menuBtn.addEventListener('click', () => {
    navDialog.removeAttribute('data-closing');
    navDialog.showModal();
  });
}

function initWorkspaceGallery() {
  const root = document.querySelector('[data-gallery]');
  if (!root) return;

  const track = root.querySelector('[data-gallery-track]');
  const prevBtn = root.querySelector('[data-gallery-prev]');
  const nextBtn = root.querySelector('[data-gallery-next]');
  const counterEl = root.querySelector('[data-gallery-counter]');
  const markersEl = root.querySelector('[data-gallery-markers]');
  const statusEl = root.querySelector('[data-gallery-status]');
  if (!track || !prevBtn || !nextBtn || !counterEl || !markersEl) return;

  const slides = Array.from(track.children);
  const total = slides.length;
  if (total < 2) return;

  if (!CSS.supports('order: sibling-count()')) {
    track.style.setProperty('--children-count', String(total));
  }

  // Build marker buttons from slide labels
  const markers = slides.map((slide, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gallery-marker';
    btn.setAttribute('aria-label', slide.dataset.markerName || `Go to slide ${idx + 1}`);
    if (idx === 0) btn.setAttribute('aria-current', 'true');
    btn.addEventListener('click', () => goToSlide(idx));
    markersEl.appendChild(btn);
    return btn;
  });

  let current = 0;
  let lastAnnounced = 0;
  let pendingTarget = null;
  let targetScrollLeft = null;
  let scrollRaf = 0;
  let settleTimer = 0;

  function formatCounter(idx) {
    return `${String(idx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
  }

  function updateIndicators(idx) {
    counterEl.textContent = formatCounter(idx);
    markers.forEach((btn, i) => {
      if (i === idx) {
        btn.setAttribute('aria-current', 'true');
      } else {
        btn.removeAttribute('aria-current');
      }
    });
  }

  function getVisualOrder() {
    return slides
      .map((el, domIndex) => ({ el, domIndex, left: el.offsetLeft }))
      .sort((a, b) => a.left - b.left);
  }

  function findNearestDomIndex() {
    const sl = track.scrollLeft;
    let bestIdx = 0;
    let bestDist = Infinity;
    slides.forEach((el, i) => {
      const dist = Math.abs(el.offsetLeft - sl);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    });
    return bestIdx;
  }

  function applyParking(targetIdx, { lockOverflow = true } = {}) {
    const anchorEl = slides[targetIdx];
    const beforeLeft = anchorEl.offsetLeft;
    const prevSnap = track.style.scrollSnapType;
    track.style.scrollSnapType = 'none';
    if (lockOverflow) track.style.overflowX = 'hidden';

    track.style.setProperty('--current', String(targetIdx));

    const afterLeft = anchorEl.offsetLeft;
    const delta = afterLeft - beforeLeft;
    if (delta !== 0) {
      const prevBehavior = track.style.scrollBehavior;
      track.style.scrollBehavior = 'auto';
      track.scrollLeft += delta;
      track.style.scrollBehavior = prevBehavior;
    }

    track.style.scrollSnapType = prevSnap;
    if (lockOverflow) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          track.style.overflowX = '';
        });
      });
    }
  }

  function scrollInstantTo(left) {
    const prevBehavior = track.style.scrollBehavior;
    track.style.scrollBehavior = 'auto';
    track.scrollLeft = left;
    track.style.scrollBehavior = prevBehavior;
  }

  function stepBy(direction) {
    const baseIdx = pendingTarget !== null ? pendingTarget : findNearestDomIndex();
    const nextIdx = (baseIdx + direction + total) % total;

    const visual = getVisualOrder();
    const baseVisualPos = visual.findIndex((item) => item.domIndex === baseIdx);
    const desiredVisual = visual[baseVisualPos + direction];

    if (!desiredVisual) {
      // If an intermediate state had no neighbor on that side, park around base first
      applyParking(baseIdx, { lockOverflow: false });
    }

    const updatedVisual = getVisualOrder();
    const updatedBasePos = updatedVisual.findIndex((item) => item.domIndex === baseIdx);
    const targetEntry = updatedVisual[updatedBasePos + direction];

    pendingTarget = nextIdx;
    updateIndicators(nextIdx);

    const destLeft = targetEntry ? targetEntry.el.offsetLeft : slides[nextIdx].offsetLeft;
    targetScrollLeft = destLeft;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      scrollInstantTo(destLeft);
      settle();
    } else {
      track.scrollTo({ left: destLeft, behavior: 'smooth' });
    }
  }

  function goToSlide(targetIdx) {
    if (targetIdx === current && pendingTarget === null) return;

    // Reset parking to DOM order without overflow lock so marker jumps travel in sequence
    const anchorIdx = findNearestDomIndex();
    const anchorEl = slides[anchorIdx];
    const beforeLeft = anchorEl.offsetLeft;
    const prevSnap = track.style.scrollSnapType;
    track.style.scrollSnapType = 'none';
    track.style.setProperty('--current', 'initial');
    const delta = anchorEl.offsetLeft - beforeLeft;
    if (delta !== 0) {
      scrollInstantTo(track.scrollLeft + delta);
    }
    track.style.scrollSnapType = prevSnap;

    pendingTarget = targetIdx;
    updateIndicators(targetIdx);
    const destLeft = slides[targetIdx].offsetLeft;
    targetScrollLeft = destLeft;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      scrollInstantTo(destLeft);
      settle();
    } else {
      track.scrollTo({ left: destLeft, behavior: 'smooth' });
    }
  }

  function settle() {
    if (targetScrollLeft !== null && Math.abs(track.scrollLeft - targetScrollLeft) > 8) {
      return;
    }
    pendingTarget = null;
    targetScrollLeft = null;

    const settledIdx = findNearestDomIndex();
    current = settledIdx;
    applyParking(settledIdx, { lockOverflow: true });
    updateIndicators(settledIdx);

    if (settledIdx !== lastAnnounced) {
      lastAnnounced = settledIdx;
      if (statusEl) {
        statusEl.textContent = `Slide ${settledIdx + 1} of ${total}`;
      }
    }
  }

  prevBtn.addEventListener('click', () => stepBy(-1));
  nextBtn.addEventListener('click', () => stepBy(1));

  track.addEventListener('scroll', () => {
    if (pendingTarget !== null) return;
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const nearest = findNearestDomIndex();
      if (nearest !== current) {
        current = nearest;
        updateIndicators(nearest);
      }
    });
  }, { passive: true });

  if ('onscrollend' in window) {
    track.addEventListener('scrollend', settle);
  } else {
    track.addEventListener('scroll', () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(settle, 120);
    }, { passive: true });
  }

  window.addEventListener('resize', () => {
    scrollInstantTo(slides[current].offsetLeft);
  });

  // Initial silent parking so Previous on Slide 01 immediately reveals Slide 03
  applyParking(0, { lockOverflow: false });
  updateIndicators(0);
}

function initTourForm() {
  const form = document.querySelector('[data-tour-form]');
  const previewDialog = document.getElementById('tour-preview-dialog');
  if (!form || !previewDialog) return;

  setupModalDialog(previewDialog);

  const select = form.querySelector('select[name="workspaceType"]');
  if (select) {
    const syncSelectStyle = () => {
      select.classList.toggle('has-value', Boolean(select.value));
    };

    const params = new URLSearchParams(window.location.search);
    const preset = params.get('workspace');
    if (preset) {
      const match = Array.from(select.options).find(
        (opt) => opt.value.toLowerCase() === preset.toLowerCase()
      );
      if (match) {
        select.value = match.value;
      }
    }
    syncSelectStyle();
    select.addEventListener('change', syncSelectStyle);
  }

  // Fallback for browsers without :user-invalid, plus aria-invalid sync
  const dirtyControls = new WeakMap();
  const updateValidity = (field) => {
    const valid = field.validity.valid;
    field.classList.toggle('user-invalid-fallback', !valid);
    field.setAttribute('aria-invalid', valid ? 'false' : 'true');
    const errorId = field.dataset.error;
    if (errorId) {
      const ids = (field.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (!valid) ids.push(errorId);
      if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
      else field.removeAttribute('aria-describedby');
    }
  };

  form.addEventListener('blur', (event) => {
    const target = event.target;
    if (!target || !('validity' in target)) return;
    if (dirtyControls.get(target)) updateValidity(target);
  }, true);

  form.addEventListener('input', (event) => {
    const target = event.target;
    if (!target || !('validity' in target)) return;
    dirtyControls.set(target, true);
    if (target.classList.contains('user-invalid-fallback')) {
      updateValidity(target);
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const emailInput = form.querySelector('input[type="email"]');
    if (emailInput && emailInput.value.trim() && !emailInput.validity.valid) {
      dirtyControls.set(emailInput, true);
      updateValidity(emailInput);
      emailInput.focus();
      return;
    }
    previewDialog.removeAttribute('data-closing');
    previewDialog.showModal();
  });
}

function initScrollLinks() {
  for (const link of document.querySelectorAll('[data-scroll-top]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      window.scrollTo({ top: 0 });
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initMobileNavigation();
  initWorkspaceGallery();
  initTourForm();
  initScrollLinks();
});
