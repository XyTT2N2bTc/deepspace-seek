(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};

  const RING_SELECTOR = '.htz .ffykw';
  const SIDE_BTN_SELECTOR = '.htz .r2fs-dock button[data-key="side"]';

  let ringEl = null;
  let ringObserver = null;
  let docObserver = null;
  let pollTimer = null;
  let uiHooked = false;
  let lastSelected = false;
  let autoOpened = false;
  let programmaticClick = false;
  const boundButtons = new WeakSet();

  function getRing() {
    if (typeof document === 'undefined' || !document.querySelector) return null;
    return document.querySelector(RING_SELECTOR);
  }

  function getSideBtn() {
    if (typeof document === 'undefined' || !document.querySelector) return null;
    return document.querySelector(SIDE_BTN_SELECTOR);
  }

  function isRingVisible(el) {
    if (!el || !el.style) return false;
    const disp = String(el.style.display || '').trim().toLowerCase();
    return disp !== '' && disp !== 'none';
  }

  function bindSideButton(btn) {
    if (!btn || boundButtons.has(btn) || typeof btn.addEventListener !== 'function') return;
    boundButtons.add(btn);
    btn.addEventListener('click', function () {
      if (!programmaticClick) {
        autoOpened = false;
      }
    }, true);
  }

  function clickSideButton(btn) {
    if (!btn || typeof btn.click !== 'function') return false;
    programmaticClick = true;
    try {
      btn.click();
      return true;
    } finally {
      programmaticClick = false;
    }
  }

  function sync() {
    const ring = getRing();
    const sideBtn = getSideBtn();
    if (sideBtn) bindSideButton(sideBtn);

    if (ring && ring !== ringEl) {
      observeRing(ring);
    }

    const isSelected = isRingVisible(ring);

    if (isSelected && !lastSelected) {
      if (sideBtn && typeof sideBtn.getAttribute === 'function' && sideBtn.getAttribute('aria-expanded') === 'false') {
        if (clickSideButton(sideBtn)) {
          autoOpened = true;
        }
      }
    } else if (!isSelected && lastSelected) {
      if (autoOpened && sideBtn && typeof sideBtn.getAttribute === 'function' && sideBtn.getAttribute('aria-expanded') === 'true') {
        clickSideButton(sideBtn);
        autoOpened = false;
      } else if (autoOpened) {
        autoOpened = false;
      }
    }

    lastSelected = isSelected;
    return getState();
  }

  function disconnectRingObserver() {
    if (ringObserver && typeof ringObserver.disconnect === 'function') {
      ringObserver.disconnect();
    }
    ringObserver = null;
    ringEl = null;
  }

  function observeRing(el) {
    disconnectRingObserver();
    if (!el || typeof MutationObserver !== 'function') {
      ringEl = el || null;
      return;
    }
    ringEl = el;
    ringObserver = new MutationObserver(function () {
      sync();
    });
    ringObserver.observe(el, { attributes: true, attributeFilter: ['style'] });
  }

  function hookUiShow() {
    if (uiHooked || !R2.ui || typeof R2.ui.show !== 'function') return;
    if (R2.ui.show._r3SelectPopupWrapped) {
      uiHooked = true;
      return;
    }
    const origShow = R2.ui.show;
    const wrapped = function (screenName) {
      const res = origShow.apply(this, arguments);
      if (screenName === 'base') {
        lastSelected = false;
        autoOpened = false;
        if (typeof setTimeout === 'function') {
          setTimeout(function () {
            attach();
            sync();
          }, 50);
        }
      } else {
        disconnectRingObserver();
        lastSelected = false;
        autoOpened = false;
      }
      return res;
    };
    wrapped._r3SelectPopupWrapped = true;
    R2.ui.show = wrapped;
    uiHooked = true;
  }

  function attach() {
    hookUiShow();
    if (typeof document === 'undefined' || !document.querySelector) return;

    const ring = getRing();
    if (ring && ring !== ringEl) {
      observeRing(ring);
    }
    const sideBtn = getSideBtn();
    if (sideBtn) bindSideButton(sideBtn);

    if (!docObserver && typeof MutationObserver === 'function' && document.body) {
      docObserver = new MutationObserver(function () {
        const curRing = getRing();
        if (curRing && curRing !== ringEl) {
          observeRing(curRing);
          sync();
        }
        const curBtn = getSideBtn();
        if (curBtn) bindSideButton(curBtn);
      });
      docObserver.observe(document.body, { childList: true, subtree: true });
    }

    if (!pollTimer && typeof setInterval === 'function') {
      pollTimer = setInterval(function () {
        const curRing = getRing();
        if (curRing && curRing !== ringEl) {
          observeRing(curRing);
          sync();
        }
        const curBtn = getSideBtn();
        if (curBtn) bindSideButton(curBtn);
      }, 400);
    }

    sync();
  }

  function detach() {
    disconnectRingObserver();
    if (docObserver && typeof docObserver.disconnect === 'function') {
      docObserver.disconnect();
    }
    docObserver = null;
    if (pollTimer && typeof clearInterval === 'function') {
      clearInterval(pollTimer);
    }
    pollTimer = null;
    lastSelected = false;
    autoOpened = false;
  }

  function getState() {
    return {
      lastSelected: lastSelected,
      autoOpened: autoOpened,
      attached: Boolean(ringEl || docObserver || pollTimer),
    };
  }

  R2.r3SelectPopup = {
    attach: attach,
    detach: detach,
    sync: sync,
    getState: getState,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
      attach();
    }
  }
})();
