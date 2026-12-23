/* ==========================================================================
   MAGARI. HUB — SIGNATURE MOTION & INTERACTION ENGINE
   ========================================================================== */

import { escapeHtml } from './supabase.js';

export function vibrate(pattern = 12) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignora su browser che bloccano la vibrazione senza gesto attivo
    }
  }
}

/* ==========================================================================
   1. MAGARI. NEON SQUARE BRAND LOADER
   ========================================================================== */
let loaderHideTimer = null;

export function showBrandLoader(label = 'CARICAMENTO') {
  const el = document.getElementById('brand-loader');
  const textEl = document.getElementById('brand-loader-label');
  if (!el) return;

  clearTimeout(loaderHideTimer);
  if (textEl) textEl.textContent = label.toUpperCase();
  el.classList.remove('is-hidden', 'is-fading');
}

export function hideBrandLoader() {
  const el = document.getElementById('brand-loader');
  if (!el || el.classList.contains('is-hidden')) return;

  el.classList.add('is-fading');
  clearTimeout(loaderHideTimer);
  loaderHideTimer = setTimeout(() => {
    el.classList.add('is-hidden');
    el.classList.remove('is-fading');
  }, 260);
}

export async function transitionWithLoader(label, callback, minDuration = 460) {
  showBrandLoader(label);
  const start = performance.now();
  try {
    await callback?.();
  } finally {
    const elapsed = performance.now() - start;
    const wait = Math.max(0, minDuration - elapsed);
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    hideBrandLoader();
  }
}

/* ==========================================================================
   2. TOAST NOTIFICATIONS
   ========================================================================== */
export function showToast(message, tone = 'neon', duration = 3000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${tone}`;
  toast.innerHTML = `
    <span class="toast__dot"></span>
    <span>${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 240);
  }, duration);
}

/* ==========================================================================
   3. TOGGLE SQUASH
   ========================================================================== */
export function triggerSquash(el) {
  if (!el) return;
  el.classList.remove('is-squashing');
  void el.offsetWidth;
  el.classList.add('is-squashing');
  vibrate(10);
  setTimeout(() => el.classList.remove('is-squashing'), 450);
}

/* ==========================================================================
   4. BUTTON-TO-PROGRESS MORPH
   ========================================================================== */
export async function runButtonProgress(btn, asyncTask) {
  if (!btn) return asyncTask();
  if (btn.classList.contains('is-loading')) return;

  btn.disabled = true;
  btn.classList.remove('is-success');
  btn.classList.add('is-loading');

  try {
    const result = await asyncTask();
    btn.classList.remove('is-loading');
    btn.classList.add('is-success');
    vibrate([12, 24, 18]);

    await new Promise((r) => setTimeout(r, 520));
    btn.classList.remove('is-success');
    btn.disabled = false;
    return result;
  } catch (err) {
    btn.classList.remove('is-loading', 'is-success');
    btn.disabled = false;
    throw err;
  }
}

/* ==========================================================================
   5. HOLD-TO-CONFIRM (ELIMINAZIONE SICURA 850ms — EVENT DELEGATION)
   ========================================================================== */
export function initHoldToConfirm(onConfirmed) {
  const HOLD_DURATION = 850;
  let activeBtn = null;
  let holdTimer = null;

  function resetHold() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (activeBtn) {
      activeBtn.classList.remove('is-holding');
      const textEl = activeBtn.querySelector('.hold-btn__text');
      if (textEl && activeBtn.dataset.originalLabel) {
        textEl.textContent = activeBtn.dataset.originalLabel;
      }
      activeBtn = null;
    }
  }

  document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.hold-btn');
    if (!btn) return;
    if (e.button && e.button !== 0) return;

    e.stopPropagation();
    resetHold();

    activeBtn = btn;
    const textEl = btn.querySelector('.hold-btn__text');
    if (textEl && !btn.dataset.originalLabel) {
      btn.dataset.originalLabel = textEl.textContent;
    }
    if (textEl) {
      textEl.textContent = 'Tieni premuto...';
    }

    btn.classList.add('is-holding');
    vibrate(8);

    holdTimer = setTimeout(async () => {
      const targetBtn = activeBtn;
      const action = targetBtn?.dataset.holdAction;
      const id = targetBtn?.dataset.holdId;
      const extra = targetBtn?.dataset.holdExtra || '';

      vibrate([18, 28, 32]);
      resetHold();

      if (action && typeof onConfirmed === 'function') {
        await onConfirmed({ action, id, extra, btn: targetBtn });
      }
    }, HOLD_DURATION);
  });

  ['pointerup', 'pointerleave', 'pointercancel'].forEach((evt) => {
    document.addEventListener(evt, () => {
      if (activeBtn) resetHold();
    });
  });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.hold-btn');
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
}

/* ==========================================================================
   6. SWIPE ACTIONS (TOUCH & POINTER SU RIGHE LISTA)
   ========================================================================== */
export function initSwipeActions(onRightSwipe) {
  let startX = 0;
  let startY = 0;
  let currentX = 0;
  let draggingContent = null;
  let draggingRow = null;
  let isHorizontal = null;
  let openContent = null;

  const OPEN_OFFSET = -156;
  const RIGHT_TRIGGER = 74;

  function closeOpenRow(except = null) {
    if (openContent && openContent !== except) {
      openContent.style.transform = 'translateX(0px)';
      openContent = null;
    }
  }

  document.addEventListener(
    'touchstart',
    (e) => {
      const content = e.target.closest('.swipe-row__content');
      if (!content) {
        if (!e.target.closest('.swipe-row__right')) closeOpenRow();
        return;
      }

      if (e.target.closest('button, input, a, select')) return;

      closeOpenRow(content);
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      currentX = openContent === content ? OPEN_OFFSET : 0;
      draggingContent = content;
      draggingRow = content.closest('.swipe-row');
      isHorizontal = null;
      content.classList.add('is-dragging');
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!draggingContent) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (isHorizontal === null) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        isHorizontal = Math.abs(dx) > Math.abs(dy);
        if (!isHorizontal) {
          draggingContent.classList.remove('is-dragging');
          draggingContent = null;
          draggingRow = null;
          return;
        }
      }

      const hasRightAction = Boolean(draggingRow?.dataset.swipeRightAction);
      let nextX = currentX + dx;

      if (!hasRightAction && nextX > 0) {
        nextX = nextX * 0.2;
      } else {
        nextX = Math.max(OPEN_OFFSET - 28, Math.min(110, nextX));
      }

      draggingContent.style.transform = `translateX(${nextX}px)`;
    },
    { passive: true }
  );

  document.addEventListener('touchend', () => {
    if (!draggingContent) return;

    const matrix = new DOMMatrixReadOnly(getComputedStyle(draggingContent).transform);
    const finalX = matrix.m41;
    const row = draggingRow;
    const content = draggingContent;

    content.classList.remove('is-dragging');
    draggingContent = null;
    draggingRow = null;

    if (finalX >= RIGHT_TRIGGER && row?.dataset.swipeRightAction) {
      vibrate(16);
      content.style.transform = 'translateX(0px)';
      openContent = null;
      onRightSwipe?.({
        action: row.dataset.swipeRightAction,
        id: row.dataset.swipeId,
      });
    } else if (finalX <= -54) {
      content.style.transform = `translateX(${OPEN_OFFSET}px)`;
      openContent = content;
      vibrate(8);
    } else {
      content.style.transform = 'translateX(0px)';
      if (openContent === content) openContent = null;
    }
  });

  document.addEventListener('click', (e) => {
    if (openContent && !e.target.closest('.swipe-row')) {
      closeOpenRow();
    }
  });
}

/* ==========================================================================
   7. ORIGIN-AWARE MENU
   ========================================================================== */
export function openOriginMenu(triggerEl, items = []) {
  const menu = document.getElementById('origin-menu');
  const backdrop = document.getElementById('origin-menu-backdrop');
  if (!menu || !backdrop || !triggerEl) return;

  menu.innerHTML = items
    .map(
      (item, idx) => `
      <button class="origin-menu__item" type="button" data-menu-idx="${idx}">
        <span class="origin-menu__dot" ${item.color ? `style="background:${item.color}"` : ''}></span>
        <span>${escapeHtml(item.label)}</span>
      </button>
    `
    )
    .join('');

  backdrop.classList.remove('is-hidden');
  menu.classList.remove('is-hidden');

  const triggerRect = triggerEl.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 12;

  const anchorX = triggerRect.left + triggerRect.width / 2;
  const anchorY = triggerRect.top + triggerRect.height / 2;

  let left = triggerRect.right - menuRect.width;
  if (left < margin) left = triggerRect.left;
  if (left + menuRect.width > window.innerWidth - margin) {
    left = window.innerWidth - menuRect.width - margin;
  }

  let top = triggerRect.bottom + 10;
  if (top + menuRect.height > window.innerHeight - margin) {
    top = triggerRect.top - menuRect.height - 10;
  }
  if (top < margin) top = margin;

  const originX = Math.max(0, Math.min(menuRect.width, anchorX - left));
  const originY = Math.max(0, Math.min(menuRect.height, anchorY - top));

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.setProperty('--origin-x', `${originX}px`);
  menu.style.setProperty('--origin-y', `${originY}px`);

  menu.style.animation = 'none';
  void menu.offsetWidth;
  menu.style.animation = '';

  vibrate(10);

  menu.querySelectorAll('.origin-menu__item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.menuIdx);
      closeOriginMenu();
      items[idx]?.onSelect?.();
    });
  });

  backdrop.onclick = closeOriginMenu;
}

export function closeOriginMenu() {
  document.getElementById('origin-menu')?.classList.add('is-hidden');
  document.getElementById('origin-menu-backdrop')?.classList.add('is-hidden');
}

/* ==========================================================================
   8. UNIVERSAL MODAL / MOBILE BOTTOM-SHEET
   ========================================================================== */
export function openModal({ eyebrow = 'MAGARI. HUB', title = '', html = '', wide = false, onMount = null }) {
  const backdrop = document.getElementById('modal-backdrop');
  const sheet = document.getElementById('modal-sheet');
  const eyebrowEl = document.getElementById('modal-eyebrow');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');

  if (!backdrop || !sheet || !bodyEl) return;

  eyebrowEl.textContent = eyebrow;
  titleEl.textContent = title;
  bodyEl.innerHTML = html;
  sheet.classList.toggle('modal-sheet--wide', Boolean(wide));

  backdrop.classList.remove('is-hidden');
  backdrop.setAttribute('aria-hidden', 'false');
  document.body.classList.add('no-scroll');

  if (typeof onMount === 'function') {
    onMount(bodyEl);
  }
}

export function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  if (!backdrop) return;
  backdrop.classList.add('is-hidden');
  backdrop.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('no-scroll');
}

export function initModalChrome() {
  const backdrop = document.getElementById('modal-backdrop');
  const closeBtn = document.getElementById('modal-close');

  closeBtn?.addEventListener('click', closeModal);
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeOriginMenu();
      closeModal();
    }
  });
}

/* ==========================================================================
   9. CAROUSEL DEPTH 3D (HUB LAUNCHER)
   ========================================================================== */
export class CarouselDepth {
  constructor({ onSelectModule }) {
    this.stage = document.getElementById('carousel-stage');
    this.track = document.getElementById('carousel-track');
    this.dotsEl = document.getElementById('carousel-dots');
    this.prevBtn = document.getElementById('carousel-prev');
    this.nextBtn = document.getElementById('carousel-next');
    this.onSelectModule = onSelectModule;

    this.items = [];
    this.activeIndex = 0;
    this.dragStartX = 0;
    this.isPointerDown = false;
    this.wheelLock = false;

    this.bindEvents();
  }

  setItems(items) {
    this.items = items;
    if (this.activeIndex >= items.length) this.activeIndex = 0;
    this.render();
  }

  render() {
    if (!this.track || !this.dotsEl) return;

    this.track.innerHTML = this.items
      .map(
        (item, idx) => `
        <article class="depth-card" data-idx="${idx}" data-route="${item.route}">
          <div class="depth-card__top">
            <div class="depth-card__icon">${item.icon}</div>
            <span class="depth-card__index">0${idx + 1} / 0${this.items.length}</span>
          </div>

          <div class="depth-card__body">
            <p class="eyebrow" style="margin-bottom:6px;">${escapeHtml(item.eyebrow)}</p>
            <h2 class="depth-card__title">${escapeHtml(item.title)}</h2>
            <p class="depth-card__desc">${escapeHtml(item.desc)}</p>

            <div class="depth-card__metric">
              <span class="text-muted">${escapeHtml(item.metricLabel)}</span>
              <span class="depth-card__metric-val ${item.sensitive ? 'sensitive-amount' : ''} ${item.metricClass || ''}">
                ${escapeHtml(item.metricValue)}
              </span>
            </div>
          </div>

          <div class="depth-card__cta">
            <span>Apri modulo</span>
            <span>→</span>
          </div>
        </article>
      `
      )
      .join('');

    this.dotsEl.innerHTML = this.items
      .map(
        (_, idx) =>
          `<button class="carousel-dot" type="button" data-dot="${idx}" aria-label="Modulo ${idx + 1}"></button>`
      )
      .join('');

    this.track.querySelectorAll('.depth-card').forEach((card) => {
      card.addEventListener('click', () => {
        const idx = Number(card.dataset.idx);
        if (idx === this.activeIndex) {
          vibrate(14);
          const item = this.items[idx];
          this.onSelectModule?.(item.route, item.title);
        } else {
          this.goTo(idx);
        }
      });
    });

    this.dotsEl.querySelectorAll('.carousel-dot').forEach((dot) => {
      dot.addEventListener('click', () => this.goTo(Number(dot.dataset.dot)));
    });

    this.updateTransforms();
  }

  goTo(index) {
    if (!this.items.length) return;
    const len = this.items.length;
    this.activeIndex = ((index % len) + len) % len;
    vibrate(8);
    this.updateTransforms();
  }

  next() {
    this.goTo(this.activeIndex + 1);
  }

  prev() {
    this.goTo(this.activeIndex - 1);
  }

  updateTransforms() {
    const cards = this.track?.querySelectorAll('.depth-card') || [];
    const dots = this.dotsEl?.querySelectorAll('.carousel-dot') || [];
    const len = this.items.length;

    cards.forEach((card, idx) => {
      let offset = idx - this.activeIndex;
      if (offset > len / 2) offset -= len;
      if (offset < -len / 2) offset += len;

      const abs = Math.abs(offset);
      card.classList.toggle('is-active', offset === 0);

      if (offset === 0) {
        card.style.transform = 'translateX(0%) translateZ(0px) rotateY(0deg) scale(1)';
        card.style.opacity = '1';
        card.style.filter = 'blur(0px)';
        card.style.zIndex = '10';
        card.style.pointerEvents = 'auto';
      } else if (abs === 1) {
        const dir = Math.sign(offset);
        card.style.transform = `translateX(${dir * 62}%) translateZ(-140px) rotateY(${-dir * 22}deg) scale(0.84)`;
        card.style.opacity = '0.58';
        card.style.filter = 'blur(1.5px)';
        card.style.zIndex = '6';
        card.style.pointerEvents = 'auto';
      } else {
        const dir = Math.sign(offset);
        card.style.transform = `translateX(${dir * 102}%) translateZ(-270px) rotateY(${-dir * 34}deg) scale(0.7)`;
        card.style.opacity = '0.22';
        card.style.filter = 'blur(3.5px)';
        card.style.zIndex = '2';
        card.style.pointerEvents = 'none';
      }
    });

    dots.forEach((dot, idx) => {
      dot.classList.toggle('is-active', idx === this.activeIndex);
    });
  }

  bindEvents() {
    this.prevBtn?.addEventListener('click', () => this.prev());
    this.nextBtn?.addEventListener('click', () => this.next());

    this.stage?.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      this.isPointerDown = true;
      this.dragStartX = e.clientX;
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      const dx = e.clientX - this.dragStartX;
      if (Math.abs(dx) > 42) {
        if (dx < 0) this.next();
        else this.prev();
      }
    });

    this.stage?.addEventListener(
      'wheel',
      (e) => {
        if (this.wheelLock) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) < 18) return;
        this.wheelLock = true;
        if (delta > 0) this.next();
        else this.prev();
        setTimeout(() => {
          this.wheelLock = false;
        }, 320);
      },
      { passive: true }
    );

    document.addEventListener('keydown', (e) => {
      const launcher = document.getElementById('hub-launcher');
      if (!launcher || launcher.classList.contains('is-hidden')) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.prev();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = this.items[this.activeIndex];
        if (item) this.onSelectModule?.(item.route, item.title);
      }
    });
  }
}