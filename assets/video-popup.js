/*
 * Video popup for buttons that open an Elementor popup containing a YouTube video.
 * Opens a fixed overlay over the current view, so the page never scrolls or jumps.
 * Other Elementor popups (Code of Conduct, Privacy Policy, ...) are left to Elementor.
 */
(function () {
  function popupIdFromHref(href) {
    if (!href || href.indexOf('elementor-action') === -1) return null;
    try {
      var decoded = decodeURIComponent(href);
      if (decoded.indexOf('action=popup:open') === -1) return null;
      var m = decoded.match(/settings=([A-Za-z0-9+/=]+)/);
      return m ? JSON.parse(atob(m[1])).id : null;
    } catch (e) {
      return null;
    }
  }

  // Elementor removes popup templates from the page when it starts, so read the
  // video IDs now (this script runs at the end of <body>, before Elementor's init).
  var videoByPopup = {};
  document.querySelectorAll('[data-elementor-type="popup"][data-elementor-id]').forEach(function (popup) {
    var widget = popup.querySelector('.elementor-widget-video[data-settings]');
    if (!widget) return;
    try {
      var url = JSON.parse(widget.getAttribute('data-settings')).youtube_url || '';
      var m = url.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/);
      if (m) videoByPopup[popup.getAttribute('data-elementor-id')] = m[1];
    } catch (e) {}
  });

  function youtubeIdForPopup(id) {
    return videoByPopup[String(id)] || null;
  }

  var overlay, lastFocus;

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.documentElement.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (lastFocus) lastFocus.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
  }

  function open(videoId, trigger) {
    close();
    lastFocus = trigger;
    overlay = document.createElement('div');
    overlay.className = 'vsb-video-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Video');
    overlay.innerHTML =
      '<div class="vsb-video-box">' +
      '<button type="button" class="vsb-video-close" aria-label="Close video">&times;</button>' +
      '<div class="vsb-video-frame"><iframe src="https://www.youtube.com/embed/' + videoId +
      '?autoplay=1&rel=0&playsinline=1" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>' +
      '</div>';
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay || e.target.closest('.vsb-video-close')) close();
    });
    document.body.appendChild(overlay);
    document.documentElement.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    overlay.querySelector('.vsb-video-close').focus({ preventScroll: true });
  }

  // Capture phase: runs before Elementor's own handler, which we then stop.
  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a[href*="elementor-action"]');
    if (!link) return;
    var popupId = popupIdFromHref(link.getAttribute('href'));
    var videoId = popupId && youtubeIdForPopup(popupId);
    if (!videoId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    open(videoId, link);
  }, true);
})();
