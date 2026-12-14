/*
 * Popup donation forms — see includes/Popup.php for the trigger contract.
 *
 * Loads site-wide and stays tiny: nothing is fetched until a visitor hovers, focuses or clicks a
 * trigger. Each campaign/form pair gets one modal that is built once and then only shown and
 * hidden, so closing the popup never loses what the donor typed.
 *
 * While open the popup is blocking: clicks anywhere outside the dialog are swallowed (the
 * dialog nudges instead), so it closes only via the × button — or Esc, kept for keyboard users.
 */
(function(){
  'use strict';

  var cfg = window.tzdPopup || {};
  var i18n = cfg.i18n || {};
  var HASH_RE = /^#tzd-donate-(\d+)(?:-form-(\d+))?$/;
  var CLASS_RE = /^tzd-donate-(\d+)(?:-form-(\d+))?$/;
  var TRIGGER_SELECTOR = '[data-tzd-donate], a[href*="#tzd-donate-"], [class*="tzd-donate-"]';

  var modals = {};        // key -> { root, dialog, body, ready: Promise }
  var fetches = {};       // key -> Promise<payload>
  var formScript = null;  // Promise, form.js loaded once
  var active = null;      // currently open modal
  var lastFocus = null;

  /* ---------- trigger parsing ---------- */

  function parseTrigger(el){
    var campaign = 0, form = 0;
    if(el.hasAttribute('data-tzd-donate')){
      campaign = parseInt(el.getAttribute('data-tzd-donate'), 10) || 0;
      form = parseInt(el.getAttribute('data-tzd-form') || '0', 10) || 0;
    }
    if(!campaign && el.tagName === 'A'){
      var href = el.getAttribute('href') || '';
      var m = HASH_RE.exec(href.slice(href.indexOf('#')));
      if(m){ campaign = +m[1]; form = +(m[2] || 0); }
    }
    if(!campaign && el.classList){
      for(var i = 0; i < el.classList.length; i++){
        var c = CLASS_RE.exec(el.classList[i]);
        if(c){ campaign = +c[1]; form = +(c[2] || 0); break; }
      }
    }
    if(!campaign) return null;
    var width = parseInt(el.getAttribute('data-tzd-width') || '0', 10) || 0;
    return { campaign: campaign, form: form, width: width, key: campaign + '-' + form };
  }

  function findTrigger(target){
    var el = target && target.closest ? target.closest(TRIGGER_SELECTOR) : null;
    // Nothing inside an open popup is a trigger (e.g. a link back to the same campaign).
    while(el && !el.closest('.tzd-popup')){
      var t = parseTrigger(el);
      if(t) return t;
      el = el.parentElement ? el.parentElement.closest(TRIGGER_SELECTOR) : null;
    }
    return null;
  }

  /* ---------- loading ---------- */

  function fetchForm(t){
    if(fetches[t.key]) return fetches[t.key];
    var url = cfg.ajaxUrl + (cfg.ajaxUrl.indexOf('?') === -1 ? '?' : '&')
      + 'action=tzd_popup_form&campaign=' + t.campaign + '&form=' + t.form;
    fetches[t.key] = fetch(url, { credentials: 'same-origin' })
      .then(function(r){ return r.json(); })
      .then(function(j){
        if(!j || !j.success || !j.data) throw new Error('bad response');
        return j.data;
      })
      .catch(function(err){
        delete fetches[t.key]; // allow a retry on the next click
        throw err;
      });
    return fetches[t.key];
  }

  function loadStyles(styles){
    return Promise.all((styles || []).map(function(s){
      var wait = Promise.resolve();
      // WordPress prints enqueued stylesheets as <link id="{handle}-css">; reuse an inline form's.
      if(s.href && !document.getElementById(s.handle + '-css')){
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.id = s.handle + '-css';
        link.href = s.href;
        wait = new Promise(function(resolve){
          link.onload = link.onerror = function(){ resolve(); };
        });
        document.head.appendChild(link);
      }
      if(s.inline){
        // Builder CSS is scoped per form id, so repeating it across popups is harmless.
        var style = document.createElement('style');
        style.setAttribute('data-tzd-popup-style', s.handle);
        style.textContent = s.inline;
        document.head.appendChild(style);
      }
      return wait;
    }));
  }

  function loadFormScript(){
    if(window.TZDForm) return Promise.resolve();
    if(formScript) return formScript;
    if(!window.tzdDonate && cfg.donate) window.tzdDonate = cfg.donate;
    formScript = new Promise(function(resolve, reject){
      var s = document.createElement('script');
      s.src = cfg.formScript;
      s.onload = function(){ resolve(); };
      s.onerror = function(){ formScript = null; reject(new Error('form.js')); };
      document.body.appendChild(s);
    });
    return formScript;
  }

  function prefetch(t){
    fetchForm(t).catch(function(){});
  }

  /* ---------- modal ---------- */

  function closeButton(variant){
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tzd-popup__close tzd-popup__close--' + variant;
    btn.setAttribute('data-tzd-popup-close', '');
    btn.setAttribute('aria-label', i18n.close || 'Close');
    btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    return btn;
  }

  /** Loading / error placeholder — a small card of its own, carrying its own × so it is never a trap. */
  function statusCard(modal, text, isError){
    var card = document.createElement('div');
    card.className = 'tzd-popup__status' + (isError ? ' tzd-popup__status--error' : '');
    card.setAttribute('role', isError ? 'alert' : 'status');
    if(!isError){
      var spin = document.createElement('span');
      spin.className = 'tzd-popup__spinner';
      spin.setAttribute('aria-hidden', 'true');
      card.appendChild(spin);
    }
    var label = document.createElement('span');
    label.textContent = text;
    card.appendChild(label);
    card.appendChild(closeButton('status'));
    modal.body.innerHTML = '';
    modal.body.appendChild(card);
  }

  /**
   * One × per step, inside that step's header bar next to the title (the Back button sits on
   * the left). A builder step can have its header switched off, so such a step gets its × in the
   * card's top-right corner instead. Only the active step is visible, hence only one × at a time.
   */
  function placeCloseButtons(modal){
    Array.prototype.forEach.call(modal.body.querySelectorAll('.tzd-step-panel'), function(panel){
      var header = panel.querySelector('.tzd-step-panel__header');
      if(header){
        header.classList.add('tzd-step-panel__header--popup');
        header.appendChild(closeButton('header'));
      } else {
        panel.classList.add('tzd-step-panel--popup-headless');
        panel.insertBefore(closeButton('panel'), panel.firstChild);
      }
    });
  }

  function isSheet(){
    return window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
  }

  /**
   * Makes the dialog exactly as wide as the form. The dialog starts full width, so a form width
   * set in % (Form settings → Container width) resolves against the viewport just as it would
   * against a page; that measured width is then pinned on both the form and the dialog so the
   * two can never drift apart. Re-run on resize. On phones the form fills the sheet instead.
   */
  function fit(modal){
    var wrap = modal.loaded && modal.body.querySelector('.tzd-form-wrap');
    if(!wrap) return;
    var d = modal.dialog;
    d.style.width = '';
    wrap.style.removeProperty('width');
    if(isSheet() || modal.root.hidden) return;
    if(modal.formWidth) wrap.style.width = modal.formWidth + 'px';
    // offsetWidth, not getBoundingClientRect(): the latter includes the dialog's opening
    // scale(0.98) transform, so measuring mid-animation pinned the form ~2% too narrow.
    var w = wrap.offsetWidth;
    if(w > 0){
      wrap.style.width = w + 'px';
      d.style.width = w + 'px';
    }
  }

  function buildModal(t){
    var root = document.createElement('div');
    root.className = 'tzd-popup';
    root.hidden = true;
    root.innerHTML =
      '<div class="tzd-popup__backdrop"></div>' +
      '<div class="tzd-popup__dialog" role="dialog" aria-modal="true" tabindex="-1">' +
        '<div class="tzd-popup__body"></div>' +
      '</div>';
    var dialog = root.querySelector('.tzd-popup__dialog');
    var body = root.querySelector('.tzd-popup__body');
    dialog.setAttribute('aria-label', i18n.dialog || 'Donation form');
    document.body.appendChild(root);

    // data-tzd-width / [tzd_donate_button width=""] sets the FORM's width; the popup follows it.
    var modal = { root: root, dialog: dialog, body: body, formWidth: t.width || 0 };
    statusCard(modal, i18n.loading || 'Loading…', false);
    modal.ready = fetchForm(t)
      .then(function(data){
        return Promise.all([loadStyles(data.styles), loadFormScript()]).then(function(){ return data; });
      })
      .then(function(data){
        body.innerHTML = data.html;
        if(window.TZDForm) window.TZDForm.initAll(body);
        placeCloseButtons(modal);
        var title = body.querySelector('.tzd-step-panel__header span, h1, h2, h3');
        if(title && title.textContent.trim()) dialog.setAttribute('aria-label', title.textContent.trim());
        modal.loaded = true;
        fit(modal);
        if(active === modal) focusFirst(modal);
      })
      .catch(function(){
        statusCard(modal, i18n.error || 'The donation form could not be loaded.', true);
        // Rebuilt from scratch on the next click; this node goes when the popup closes.
        modal.failed = true;
        delete modals[t.key];
        if(active !== modal && root.parentNode) root.parentNode.removeChild(root);
      });
    return modal;
  }

  function focusables(modal){
    return Array.prototype.filter.call(
      modal.dialog.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      function(el){ return !el.disabled && el.offsetParent !== null && el.getAttribute('tabindex') !== '-1'; }
    );
  }

  function focusFirst(modal){
    var list = focusables(modal).filter(function(el){ return !el.hasAttribute('data-tzd-popup-close'); });
    (list[0] || modal.dialog).focus({ preventScroll: true });
  }

  function lockScroll(lock){
    var html = document.documentElement;
    if(lock){
      var gap = window.innerWidth - html.clientWidth;
      if(gap > 0) html.style.setProperty('--tzd-popup-scrollbar', gap + 'px');
      html.classList.add('tzd-popup-open');
    } else {
      html.classList.remove('tzd-popup-open');
      html.style.removeProperty('--tzd-popup-scrollbar');
    }
  }

  function open(t){
    if(!cfg.ajaxUrl) return;
    if(active) close();
    var modal = modals[t.key] || (modals[t.key] = buildModal(t));
    lastFocus = document.activeElement;
    active = modal;
    modal.root.hidden = false;
    lockScroll(true);
    // Force a style flush so the opening transition runs, then show it in the same tick. Not
    // requestAnimationFrame: browsers pause rAF on pages that are not painting, which left the
    // popup un-hidden but stuck at opacity 0 — invisible, yet trapping focus and scroll.
    void modal.root.offsetWidth;
    modal.root.classList.add('is-open');
    fit(modal); // the viewport may have changed since it was last open
    if(modal.loaded) focusFirst(modal); else modal.dialog.focus({ preventScroll: true });
  }

  function close(){
    if(!active) return;
    var modal = active;
    active = null;
    modal.root.classList.remove('is-open');
    modal.root.hidden = true;
    lockScroll(false);
    if(modal.failed && modal.root.parentNode) modal.root.parentNode.removeChild(modal.root);
    if(lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  /** Brief bounce telling the donor the popup needs the × button. */
  function nudge(modal){
    var d = modal.dialog;
    d.classList.remove('is-nudged');
    void d.offsetWidth; // restart the animation on repeated clicks
    d.classList.add('is-nudged');
    setTimeout(function(){ d.classList.remove('is-nudged'); }, 400);
    // Every step has its own ×; focus the one on the step being shown.
    var btn = Array.prototype.filter.call(modal.root.querySelectorAll('.tzd-popup__close'), function(el){
      return el.offsetParent !== null;
    })[0];
    if(btn) btn.focus({ preventScroll: true });
  }

  var resizeTimer = null;
  window.addEventListener('resize', function(){
    if(!active) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function(){ if(active) fit(active); }, 100);
  });

  /* ---------- events ---------- */

  // Capture phase: runs before page-builder smooth-scroll handlers claim the #hash link.
  document.addEventListener('click', function(e){
    if(active){
      if(e.target.closest && e.target.closest('[data-tzd-popup-close]')){
        e.preventDefault();
        close();
        return;
      }
      // Blocking: nothing outside the dialog is clickable while it is open — not the backdrop,
      // and not page elements stacked above it (sticky headers, widgets with huge z-index).
      if(!active.dialog.contains(e.target)){
        e.preventDefault();
        e.stopPropagation();
        nudge(active);
      }
      return;
    }
    if(e.defaultPrevented || e.button !== 0) return;
    var t = findTrigger(e.target);
    if(!t) return;
    e.preventDefault();
    e.stopPropagation();
    open(t);
  }, true);

  function onIntent(e){
    var t = findTrigger(e.target);
    if(t) prefetch(t);
  }
  document.addEventListener('mouseover', onIntent, { passive: true });
  document.addEventListener('focusin', onIntent);
  document.addEventListener('touchstart', onIntent, { passive: true });

  document.addEventListener('keydown', function(e){
    if(!active) return;
    if(e.key === 'Escape'){
      e.preventDefault();
      close();
      return;
    }
    if(e.key !== 'Tab') return;
    var list = focusables(active);
    if(!list.length){ e.preventDefault(); active.dialog.focus(); return; }
    var first = list[0], last = list[list.length - 1];
    if(e.shiftKey && (document.activeElement === first || document.activeElement === active.dialog)){
      e.preventDefault(); last.focus();
    } else if(!e.shiftKey && document.activeElement === last){
      e.preventDefault(); first.focus();
    }
  });

  /* ---------- deep links: ?tzd_donate=12[&tzd_form=5] or #tzd-donate-12 ---------- */

  function openFromUrl(){
    var params = new URLSearchParams(window.location.search);
    var campaign = parseInt(params.get('tzd_donate') || '0', 10);
    var form = parseInt(params.get('tzd_form') || '0', 10) || 0;
    if(!campaign){
      var m = HASH_RE.exec(window.location.hash);
      if(m){ campaign = +m[1]; form = +(m[2] || 0); }
    }
    if(campaign > 0) open({ campaign: campaign, form: form, width: 0, key: campaign + '-' + form });
  }

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', openFromUrl);
  } else {
    openFromUrl();
  }

  window.TZDPopup = {
    open: function(campaign, form){
      campaign = parseInt(campaign, 10) || 0;
      form = parseInt(form, 10) || 0;
      if(campaign) open({ campaign: campaign, form: form, width: 0, key: campaign + '-' + form });
    },
    close: close
  };
})();
