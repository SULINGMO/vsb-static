(function(){
  'use strict';

  // Every listener below is document-level, so a second copy of this file (the popup loads it on
  // demand) would double every handler — including submit, i.e. two payment intents.
  if(window.TZDForm) return;

  function $(selector, ctx){
    return (ctx || document).querySelector(selector);
  }

  function $$(selector, ctx){
    return Array.prototype.slice.call((ctx || document).querySelectorAll(selector));
  }

  function moneyToNumber(v){
    return Number(String(v).replace(/[^\d.,]/g,'').replace(',','.'));
  }

  function getPanels(wrap){
    return $$('.tzd-step-panel', wrap);
  }

  function ensureLoader(wrap){
    var existing = wrap.querySelector('.tzd-loader-overlay');
    if(existing) return existing;
    var overlay = document.createElement('div');
    overlay.className = 'tzd-loader-overlay';
    overlay.innerHTML = '<div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;"><div class="tzd-loader"></div><div class="tzd-loader-text">Loading...</div></div>';
    wrap.appendChild(overlay);
    return overlay;
  }

  function setLoader(wrap, show){
    var o = ensureLoader(wrap);
    o.classList.toggle('is-active', !!show);
  }

  function setStep(wrap, step){
    var panels = getPanels(wrap);
    var max = panels.length || 1;
    var next = Math.max(1, Math.min(step, max));
    wrap.dataset.step = String(next);

    panels.forEach(function(panel, idx){
      var active = (idx + 1 === next);
      var cssVar = panel.style.getPropertyValue('--tzd-step-progress');
      panel.style.cssText = '';
      if(cssVar){
        panel.style.setProperty('--tzd-step-progress', cssVar);
      }
      panel.classList.toggle('is-active', active);
    });

    if(next === max){
      updateOverview(wrap);
    }
    updatePaymentUi(wrap);
  }

  function setNotice(wrap, show){
    var notice = $('.tzd-form-notice', wrap);
    if(notice){
      notice.style.display = show ? 'block' : 'none';
    }
  }

  function validatePanel(panel){
    if(!panel) return true;
    var fields = Array.prototype.slice.call(panel.querySelectorAll('input, select, textarea')).filter(function(el){
      return !el.disabled && el.offsetParent !== null && el.hasAttribute('required');
    });
    for(var i = 0; i < fields.length; i++){
      var field = fields[i];
      if(!field.checkValidity()){
        if(field.reportValidity) field.reportValidity();
        if(field.focus) field.focus();
        return false;
      }
    }
    return true;
  }

  function syncIntentField(wrap){
    var input = wrap.querySelector('[name="donation_intent_id"]');
    if(!input) return;
    var key = intentStorageKey(wrap);
    var stored = '';
    try {
      stored = localStorage.getItem(key) || '';
    } catch (e) {}
    if(/^tzdi[a-f0-9]{32}$/.test(stored)){
      input.value = stored;
      return;
    }
    var bytes = new Uint8Array(16);
    if(window.crypto && crypto.getRandomValues){
      crypto.getRandomValues(bytes);
    } else {
      for(var i = 0; i < 16; i++){
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    var id = 'tzdi' + Array.from(bytes).map(function(b){
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
    storeIntentId(wrap, id);
  }

  function intentStorageKey(wrap){
    var el = wrap.querySelector('[name="campaign_id"]');
    return 'tzd_intent_' + (el ? el.value : '0');
  }

  function storeIntentId(wrap, intentId){
    if(!intentId || !/^tzdi[a-f0-9]{32}$/.test(intentId)) return;
    try {
      localStorage.setItem(intentStorageKey(wrap), intentId);
    } catch (e) {}
    var input = wrap.querySelector('[name="donation_intent_id"]');
    if(input){
      input.value = intentId;
    }
  }

  function tzdI18n(key, fallback){
    var cfg = window.tzdDonate || {};
    var i18n = cfg.i18n || {};
    return i18n[key] || fallback;
  }

  function isRecurringSelected(wrap){
    if(!wrap || wrap.getAttribute('data-paypal-active') !== '1') return false;
    var recurring = wrap.querySelector('input[name="payment_frequency"][value="recurring"]');
    if(!recurring) return false;
    // Radio buttons only count when checked; a hidden "monthly only" field is always considered selected.
    return recurring.type === 'radio' ? !!recurring.checked : true;
  }

  function getDonorType(wrap){
    var selected = wrap && wrap.querySelector('[name="donor_type"]:checked');
    return selected ? selected.value : 'personal';
  }

  function fieldValue(wrap, name){
    var el = wrap.querySelector('[name="' + name + '"]');
    return el ? String(el.value || '').trim() : '';
  }

  function setOverviewField(wrap, key, value){
    var el = wrap.querySelector('[data-tzd-overview="' + key + '"]');
    if(el){
      el.textContent = value || '—';
    }
  }

  function formatTotal(wrap){
    var currency = wrap.getAttribute('data-currency') || 'SGD';
    var amount = moneyToNumber(fieldValue(wrap, 'amount') || '0');
    if(isNaN(amount) || amount <= 0){
      return '—';
    }
    var formatted = currency + ' ' + amount.toFixed(2);
    if(isRecurringSelected(wrap)){
      formatted += ' / ' + tzdI18n('monthly', 'monthly');
    }
    return formatted;
  }

  function updateOverview(wrap){
    if(!wrap) return;
    var isPersonal = getDonorType(wrap) === 'personal';
    var isRecurring = isRecurringSelected(wrap);

    setOverviewField(wrap, 'name', (!isPersonal && fieldValue(wrap, 'company_name')) || fieldValue(wrap, 'full_name'));
    setOverviewField(wrap, 'type', isPersonal ? tzdI18n('personal', 'Personal') : tzdI18n('corporate', 'Corporate'));
    var showIdentifier = isPersonal ? isTaxDeductionSelected(wrap) : !!fieldValue(wrap, 'uen');
    setOverviewField(wrap, 'identifier', isPersonal ? fieldValue(wrap, 'nric_fin') : fieldValue(wrap, 'uen'));
    var idRow = wrap.querySelector('[data-tzd-overview-id-row]');
    if(idRow){
      idRow.hidden = !showIdentifier;
    }
    setOverviewField(wrap, 'email', (!isPersonal && fieldValue(wrap, 'company_email')) || fieldValue(wrap, 'email'));
    setOverviewField(wrap, 'phone', (!isPersonal && fieldValue(wrap, 'company_phone')) || fieldValue(wrap, 'phone'));
    setOverviewField(wrap, 'message', fieldValue(wrap, 'donor_message') || tzdI18n('none', '—'));
    // Custom Field answers; a row hides while its field is hidden (e.g. Corporate-only fields).
    $$('[data-tzd-overview-cf]', wrap).forEach(function(dd){
      var key = dd.getAttribute('data-tzd-overview-cf');
      var inputs = $$('[name="tzd_cf_' + key + '"]', wrap);
      var value = '';
      var hidden = !inputs.length;
      inputs.forEach(function(input){
        var block = input.closest('.tzd-fb-el');
        if(block && block.style.display === 'none'){ hidden = true; }
        if(input.type === 'checkbox'){ value = input.checked ? tzdI18n('yes', 'Yes') : tzdI18n('no', 'No'); }
        else if(input.type === 'radio'){ if(input.checked){ value = input.value; } }
        else if(input.tagName === 'SELECT'){ value = input.selectedIndex > 0 ? input.options[input.selectedIndex].text : ''; }
        else { value = String(input.value || '').trim(); }
      });
      dd.textContent = value || '—';
      var row = dd.closest('[data-tzd-overview-cf-row]');
      if(row){ row.hidden = hidden; }
    });
    setOverviewField(wrap, 'payment_type', isRecurring ? tzdI18n('recurring', 'Recurring') : tzdI18n('oneTime', 'One-time'));
    setOverviewField(wrap, 'total', formatTotal(wrap));

    var idLabel = wrap.querySelector('[data-tzd-overview-id-label]');
    if(idLabel){
      idLabel.textContent = isPersonal ? tzdI18n('nricFin', 'NRIC/FIN') : tzdI18n('uen', 'UEN');
    }
  }

  function updatePaymentUi(wrap){
    if(!wrap) return;
    var isRecurring = isRecurringSelected(wrap);
    var paypalActive = wrap.getAttribute('data-paypal-active') === '1';

    $$('.tzd-security-note', wrap).forEach(function(note){
      var axsImg = note.querySelector('.tzd-powered-axs');
      var paypalImg = note.querySelector('.tzd-powered-paypal');
      var poweredLabel = note.querySelector('.tzd-powered-by-label');
      var showPaypal = paypalActive && isRecurring;

      if(poweredLabel){
        poweredLabel.textContent = showPaypal
          ? tzdI18n('checkoutVia', 'Checkout via')
          : tzdI18n('poweredBy', 'Powered by');
      }
      if(axsImg){
        axsImg.style.display = showPaypal ? 'none' : 'inline';
        axsImg.setAttribute('aria-hidden', showPaypal ? 'true' : 'false');
      }
      if(paypalImg){
        paypalImg.style.display = showPaypal ? 'inline' : 'none';
        paypalImg.setAttribute('aria-hidden', showPaypal ? 'false' : 'true');
      }
    });

    var paymentBy = wrap.querySelector('[data-tzd-payment-by]');
    if(paymentBy){
      paymentBy.textContent = isRecurring
        ? tzdI18n('paymentByPaypal', 'Payment by PayPal')
        : tzdI18n('paymentByAxs', 'Payment by AXS');
    }

    wrap.classList.toggle('tzd-form-wrap--recurring', isRecurring);
  }

  function togglePaymentFrequency(wrap){
    updatePaymentUi(wrap);
    if(Number(wrap.dataset.step || '1') === getPanels(wrap).length){
      updateOverview(wrap);
    }
  }

  function isTaxDeductionSelected(wrap){
    var checkbox = wrap && wrap.querySelector('[data-tzd-tax-deduction]');
    return !!(checkbox && checkbox.checked && getDonorType(wrap) === 'personal');
  }

  function validateNricField(input){
    if(!input) return true;
    var value = String(input.value || '').trim();
    var valid = !input.required || /^[A-Za-z][0-9]+[A-Za-z]$/.test(value);
    var message = valid ? '' : 'Please enter your full NRIC/FIN No. in this format: S1234567A.';
    input.setCustomValidity(message);
    var error = input.closest('.tzd-field-block') && input.closest('.tzd-field-block').querySelector('[data-tzd-nric-error]');
    if(error){
      error.hidden = valid;
    }
    return valid;
  }

  function toggleTaxDeduction(wrap){
    if(!wrap) return;
    var selected = isTaxDeductionSelected(wrap);
    var fieldWrap = wrap.querySelector('[data-tzd-nric-field]');
    var input = wrap.querySelector('[name="nric_fin"]');
    if(fieldWrap){
      fieldWrap.hidden = !selected;
    }
    if(input){
      input.required = selected;
      input.dataset.req = selected ? '1' : '0';
      if(!selected){
        input.value = '';
        input.setCustomValidity('');
        var error = fieldWrap && fieldWrap.querySelector('[data-tzd-nric-error]');
        if(error) error.hidden = true;
      } else {
        validateNricField(input);
      }
    }
    updateOverview(wrap);
  }

  function toggleDonorFields(wrap, type){
    if(!wrap) return;
    var isPersonal = type === 'personal';
    $$('[data-personal]', wrap).forEach(function(el){
      el.style.display = isPersonal ? '' : 'none';
      $$('.tzd-input', el).forEach(function(input){
        input.required = isPersonal && input.dataset.req === '1';
      });
    });
    $$('[data-company]', wrap).forEach(function(el){
      el.style.display = isPersonal ? 'none' : '';
      $$('.tzd-input', el).forEach(function(input){
        input.required = !isPersonal && input.dataset.req === '1';
      });
    });
    toggleTaxDeduction(wrap);
  }

  /* ------------------------------------------------------------------ quantity */

  /**
   * Quantity x unit price.
   *
   * Like the preset chips, this drives the shared input[name="amount"] rather than submitting
   * its own figure — so the server still reads one amount and nothing about the payment
   * pipeline changes. The renderer guarantees exactly one [name="amount"] exists.
   */
  function syncQuantity(wrap){
    var box = wrap && wrap.querySelector('[data-tzd-qty]');
    if(!box) return;
    var input = box.querySelector('[data-tzd-qty-input]');
    if(!input) return;

    var min = parseInt(box.getAttribute('data-min') || '1', 10);
    var max = parseInt(box.getAttribute('data-max') || '99', 10);
    var price = parseFloat(box.getAttribute('data-unit-price') || '0') || 0;
    var currency = box.getAttribute('data-currency') || wrap.getAttribute('data-currency') || 'SGD';

    var qty = parseInt(input.value, 10);
    if(isNaN(qty)) qty = min;
    qty = Math.max(min, Math.min(max, qty));
    input.value = String(qty);

    var total = qty * price;

    var mirror = box.querySelector('[data-tzd-qty-mirror]');
    if(mirror) mirror.value = String(qty);

    var amount = wrap.querySelector('[name="amount"]');
    if(amount) amount.value = total.toFixed(2);

    var totalEl = box.querySelector('[data-tzd-qty-total]');
    if(totalEl) totalEl.textContent = currency + ' ' + total.toFixed(2);

    var breakdown = box.querySelector('[data-tzd-qty-breakdown]');
    if(breakdown){
      var noun = qty === 1 ? (box.getAttribute('data-singular') || '') : (box.getAttribute('data-plural') || '');
      breakdown.textContent = qty + (noun ? ' ' + noun : '') + ' × ' + currency + ' ' + price.toFixed(2);
    }

    // The amount now comes from the stepper, so no preset chip is the active choice.
    $$('.tzd-chip--amount', wrap).forEach(function(c){ c.classList.remove('is-active'); });

    var steppers = $$('[data-tzd-qty-step]', box);
    steppers.forEach(function(btn){
      var dir = parseInt(btn.getAttribute('data-tzd-qty-step'), 10);
      btn.disabled = (dir < 0 && qty <= min) || (dir > 0 && qty >= max);
    });
  }

  /* ---------------------------------------------------------------- conditions */

  /** Current value of a field a visibility rule can test. */
  function conditionValue(wrap, field){
    var el = wrap.querySelector('[name="' + field + '"]');
    if(!el) return '';
    if(el.type === 'checkbox'){
      return el.checked ? (el.value || '1') : '';
    }
    if(el.type === 'radio'){
      var checked = wrap.querySelector('[name="' + field + '"]:checked');
      return checked ? String(checked.value) : '';
    }
    return String(el.value == null ? '' : el.value);
  }

  function ruleMatches(wrap, rule){
    var actual = conditionValue(wrap, rule.field);
    var expected = String(rule.value == null ? '' : rule.value);
    var a = parseFloat(actual);
    var b = parseFloat(expected);
    var bothNumeric = !isNaN(a) && !isNaN(b) && actual.trim() !== '' && expected.trim() !== '';

    switch(rule.operator){
      // Compare numerically when both sides are numbers, so "50" matches "50.00".
      case 'is':        return bothNumeric ? a === b : actual === expected;
      case 'is_not':    return bothNumeric ? a !== b : actual !== expected;
      case 'contains':  return actual.toLowerCase().indexOf(expected.toLowerCase()) !== -1;
      case 'gt':        return bothNumeric && a > b;
      case 'lt':        return bothNumeric && a < b;
      case 'gte':       return bothNumeric && a >= b;
      case 'lte':       return bothNumeric && a <= b;
      case 'empty':     return actual.trim() === '';
      case 'not_empty': return actual.trim() !== '';
    }
    return true;
  }

  /**
   * Hiding an input is not enough: a `required` field that is invisible makes the browser
   * refuse to submit without firing the event this script listens for. So visibility changes
   * always take `required` with them, and restore it from data-req on the way back.
   */
  function setConditionalVisible(el, visible){
    if(el.dataset.tzdCondState === (visible ? '1' : '0')) return;
    el.dataset.tzdCondState = visible ? '1' : '0';
    el.style.display = visible ? '' : 'none';

    $$('input, select, textarea', el).forEach(function(input){
      if(!visible){
        if(input.required){
          input.dataset.tzdCondReq = '1';
          input.required = false;
        }
        return;
      }
      if(input.hasAttribute('data-req')){
        input.required = input.getAttribute('data-req') === '1';
      } else if(input.dataset.tzdCondReq === '1'){
        input.required = true;
      }
      delete input.dataset.tzdCondReq;
    });
  }

  function applyConditions(wrap){
    if(!wrap) return;
    $$('[data-tzd-cond]', wrap).forEach(function(el){
      var cfg;
      try {
        cfg = JSON.parse(el.getAttribute('data-tzd-cond'));
      } catch(err){
        return;
      }
      var rules = (cfg && cfg.rules) || [];
      if(!rules.length) return;

      var results = rules.map(function(rule){ return ruleMatches(wrap, rule); });
      var visible = (cfg.relation === 'any')
        ? results.some(Boolean)
        : results.every(Boolean);

      setConditionalVisible(el, visible);
    });
    // The summary mirrors what is visible, so it refreshes whenever visibility may change.
    updateOverview(wrap);
  }

  /** One pass after anything changes: quantity first, then visibility, then the overview. */
  function refresh(wrap){
    if(!wrap) return;
    syncQuantity(wrap);
    applyConditions(wrap); // also refreshes the overview
  }

  document.addEventListener('click', function(e){
    var step = e.target.closest('[data-tzd-qty-step]');
    if(!step) return;
    var wrap = step.closest('.tzd-form-wrap');
    var box = step.closest('[data-tzd-qty]');
    if(!wrap || !box) return;
    e.preventDefault();
    var input = box.querySelector('[data-tzd-qty-input]');
    if(!input) return;
    var current = parseInt(input.value, 10);
    if(isNaN(current)) current = 0;
    input.value = String(current + (parseInt(step.getAttribute('data-tzd-qty-step'), 10) || 0));
    refresh(wrap);
  });

  document.addEventListener('click', function(e){
    var chip = e.target.closest('.tzd-chip');
    if(!chip) return;
    var wrap = chip.closest('.tzd-form-wrap');
    if(!wrap) return;

    if(chip.classList.contains('tzd-chip--amount')){
      var val = moneyToNumber(chip.getAttribute('data-amount'));
      var input = $('input[name="amount"]', wrap);
      if(input){
        input.value = val.toFixed(2);
      }
      $$('.tzd-chip--amount', wrap).forEach(function(c){
        c.classList.toggle('is-active', c === chip);
      });
      if(Number(wrap.dataset.step || '1') === getPanels(wrap).length){
        updateOverview(wrap);
      }
    }
  });

  document.addEventListener('click', function(e){
    var btn = e.target.closest('[data-tzd-next],[data-tzd-prev]');
    if(!btn) return;
    var wrap = btn.closest('.tzd-form-wrap');
    if(!wrap) return;

    e.preventDefault();
    var panels = getPanels(wrap);
    var max = panels.length || 1;
    var step = Number(wrap.dataset.step || '1');
    var goingNext = btn.hasAttribute('data-tzd-next');

    if(goingNext){
      var currentPanel = panels[Math.max(0, step - 1)];
      if(!validatePanel(currentPanel)){
        setNotice(wrap, true);
        return;
      }
    }

    setNotice(wrap, false);
    var next = goingNext ? Math.min(step + 1, max) : Math.max(step - 1, 1);

    setLoader(wrap, true);
    setTimeout(function(){
      setStep(wrap, next);
      setTimeout(function(){
        setLoader(wrap, false);
      }, 250);
    }, 250);
  });

  document.addEventListener('change', function(e){
    var target = e.target;
    if(target && target.name === 'donor_type' && target.type === 'radio'){
      var wrap = target.closest('.tzd-form-wrap');
      toggleDonorFields(wrap, target.value);
      updateOverview(wrap);
    }
    if(target && target.name === 'payment_frequency' && target.type === 'radio'){
      togglePaymentFrequency(target.closest('.tzd-form-wrap'));
    }
    if(target && target.hasAttribute && target.hasAttribute('data-tzd-tax-deduction')){
      toggleTaxDeduction(target.closest('.tzd-form-wrap'));
    }
    var wrapChange = target && target.closest ? target.closest('.tzd-form-wrap') : null;
    if(wrapChange){
      setNotice(wrapChange, false);
      applyConditions(wrapChange);
    }
  });

  document.addEventListener('input', function(e){
    var wrap = e.target.closest && e.target.closest('.tzd-form-wrap');
    if(wrap){
      setNotice(wrap, false);
      if(e.target && e.target.name === 'nric_fin'){
        e.target.value = e.target.value.toUpperCase().replace(/\s+/g, '');
        validateNricField(e.target);
      }
      // Typing in the stepper re-derives the amount; typing elsewhere only re-tests conditions.
      if(e.target && e.target.hasAttribute('data-tzd-qty-input')){
        syncQuantity(wrap);
      }
      applyConditions(wrap);
      if(Number(wrap.dataset.step || '1') === getPanels(wrap).length){
        updateOverview(wrap);
      }
    }
  });

  document.addEventListener('keydown', function(e){
    var input = e.target;
    if(!input || !input.classList || !input.classList.contains('tzd-input--custom')) return;
    if(e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    var current = parseFloat(input.value || '0');
    if(isNaN(current)) current = 0;
    current += (e.key === 'ArrowUp') ? 1 : -1;
    if(current < 0.01) current = 0.01;
    input.value = current.toFixed(2);
  });

  /*
   * Settles a form's initial state. Every other behaviour in this file is a document-level
   * delegated listener, so a form inserted after page load (the popup) only needs this call to
   * become fully live. Guarded so a wrap is never initialised twice.
   */
  function initForm(wrap){
    if(!wrap || wrap.getAttribute('data-tzd-ready') === '1') return;
    wrap.setAttribute('data-tzd-ready', '1');
    syncIntentField(wrap);
    var donorTypeInput = wrap.querySelector('[name="donor_type"]:checked') || wrap.querySelector('[name="donor_type"][value="personal"]');
    if(donorTypeInput){
      toggleDonorFields(wrap, donorTypeInput.value);
    }
    toggleTaxDeduction(wrap);
    setStep(wrap, Number(wrap.dataset.step || '1'));
    setNotice(wrap, false);
    togglePaymentFrequency(wrap);
    // After donor/tax state is settled, so conditions see the final `required` flags.
    refresh(wrap);
  }

  function initAll(ctx){
    $$('.tzd-form-wrap', ctx).forEach(initForm);
  }

  window.TZDForm = { init: initForm, initAll: initAll };

  // This script may be injected after DOMContentLoaded (the popup loads it on demand).
  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', function(){ initAll(document); });
  } else {
    initAll(document);
  }

  document.addEventListener('submit', function(e){
    var form = e.target.closest('form.tzd-donate');
    if(!form) return;
    e.preventDefault();

    var wrap = form.closest('.tzd-form-wrap');
    var panels = getPanels(wrap);
    var currentStep = Number(wrap.dataset.step || '1');
    var overviewStep = panels.length;

    if(currentStep !== overviewStep){
      return;
    }

    var currentPanel = panels[Math.max(0, currentStep - 1)];
    var detailsPanel = panels[Math.max(0, overviewStep - 2)];
    if(!validatePanel(detailsPanel)){
      setStep(wrap, overviewStep - 1);
      setNotice(wrap, true);
      return;
    }

    if(isRecurringSelected(wrap) && wrap.getAttribute('data-paypal-ready') !== '1'){
      alert(tzdI18n('recurringUnavailable', 'Monthly donations are not available yet. Please choose one-time or contact us.'));
      return;
    }

    var currency = wrap.getAttribute('data-currency') || 'SGD';
    var amount = moneyToNumber(fieldValue(wrap, 'amount'));

    if(typeof fbq !== 'undefined'){
      fbq('track', 'InitiateCheckout', {
        currency: currency,
        value: amount
      });
    }

    var data = new FormData(form);
    setLoader(wrap, true);
    fetch(form.getAttribute('action'), {
      method: 'POST',
      body: data,
      credentials: 'same-origin'
    })
    .then(function(r){
      return r.json();
    })
    .then(function(j){
      setLoader(wrap, false);
      if(j.success && j.data && j.data.redirect){
        // Off to the gateway: this checkout is done, so the next donation from this browser
        // starts a fresh intent (giving again is not a duplicate).
        try { localStorage.removeItem(intentStorageKey(wrap)); } catch (e) {}
        window.location.href = j.data.redirect;
        return;
      }
      // An error keeps the intent, so retrying this same checkout reuses its row.
      if(j.data && j.data.intent_id){
        storeIntentId(wrap, j.data.intent_id);
      }
      alert((j.data && j.data.message) || 'Error');
    })
    .catch(function(){
      setLoader(wrap, false);
      alert('Error');
    });
  });
})();
