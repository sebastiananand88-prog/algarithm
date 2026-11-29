/* Algarithm landing page behaviour: GHL form/calendar embeds, Meta events, Clarity events, video facades, sticky CTA. */
(function () {
  var cfg = window.SITE || {};
  var params = new URLSearchParams(location.search);

  function track(name, data, eventId) {
    if (window.fbq) {
      window.fbq('track', name, data || {}, eventId ? { eventID: eventId } : undefined);
    }
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: name, page: cfg.page, eventId: eventId }, data));
    clarityEvent(slugify(name));
  }

  function trackCustom(name, data) {
    if (window.fbq) window.fbq('trackCustom', name, data || {});
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: name, page: cfg.page }, data));
  }

  // Microsoft Clarity: behaviour-only events (not sent to Meta). Each one becomes a filter in
  // Clarity, so you can watch e.g. only the recordings where someone started the Typeform but
  // never submitted it. Clarity only exists once consent rules allow it (see pixel.html).
  function slugify(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
  function clarityEvent(name) { if (window.clarity) window.clarity('event', name); }
  function clarityTag(key, value) { if (window.clarity) window.clarity('set', key, String(value)); }

  // ---- GoHighLevel embeds: lead form (landing page) and calendar (/book/) ----
  // UTMs and fbclid from the ad URL are passed into the embed so GHL records the campaign /
  // ad set / ad on the contact. The calendar also receives any contact details the form's
  // redirect put on the URL, so people don't have to type them twice.
  var ATTRIBUTION = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];
  var PREFILL = ['first_name', 'last_name', 'name', 'full_name', 'email', 'phone', 'contact_id'];

  function embedGHL(frame) {
    var url = frame.getAttribute('data-src');
    if (!url || url.indexOf('REPLACE') !== -1) {
      frame.hidden = true;
      frame.parentNode.querySelector('.embed-missing').hidden = false;
      return;
    }
    var isCalendar = url.indexOf('/widget/booking/') !== -1;
    var pass = new URLSearchParams();
    ATTRIBUTION.concat(isCalendar ? PREFILL : []).forEach(function (k) {
      if (params.get(k)) pass.set(k, params.get(k));
    });
    if (!pass.has('utm_source')) pass.set('utm_source', 'meta');
    if (!pass.has('utm_campaign')) pass.set('utm_campaign', cfg.page);
    // GHL's resize script matches calendar iframes by an id of the form <calendarId>_<timestamp>.
    if (isCalendar) frame.id = url.replace(/\/+$/, '').split('/').pop() + '_' + Date.now();
    frame.src = url + (url.indexOf('?') === -1 ? '?' : '&') + pass.toString();
    var embed = document.createElement('script');
    embed.src = 'https://link.msgsndr.com/js/form_embed.js';
    document.body.appendChild(embed);
    // form_embed.js may hide the iframe until it reports it has loaded. Keep the space
    // reserved until then; if that message never arrives, show the embed anyway.
    var box = frame.parentNode;
    var started = Date.now();
    (function waitForEmbed() {
      var hidden = frame.style.visibility === 'hidden' || frame.style.display === 'none';
      if (!hidden && frame.style.height) {
        box.classList.remove('loading');
      } else if (Date.now() - started > 4000) {
        ['opacity', 'visibility', 'pointer-events', 'left', 'position', 'display'].forEach(function (p) {
          frame.style.removeProperty(p);
        });
        box.classList.remove('loading');
      } else {
        setTimeout(waitForEmbed, 150);
      }
    })();
  }
  document.querySelectorAll('.ghl-embed').forEach(embedGHL);

  // ---- Cookie consent (UK/EEA timezones only; see the pixel snippet) ----
  if (cfg.needsConsent) {
    var bar = document.createElement('div');
    bar.className = 'consent';
    bar.innerHTML = '<p>We use cookies to measure our ads. See our <a href="/privacy/">privacy policy</a>.</p>' +
      '<div class="consent-actions"><button type="button" class="consent-no" data-choice="denied">Decline</button>' +
      '<button type="button" class="btn consent-yes" data-choice="granted">Accept</button></div>';
    bar.addEventListener('click', function (e) {
      var choice = e.target.getAttribute && e.target.getAttribute('data-choice');
      if (!choice) return;
      try { localStorage.setItem('algarithm-consent', choice); } catch (err) {}
      if (choice === 'granted') cfg.loadPixel();
      bar.remove();
    });
    document.body.appendChild(bar);
  }

  // ---- CTA clicks ----
  document.querySelectorAll('[data-cta]').forEach(function (el) {
    el.addEventListener('click', function () {
      trackCustom('CTAClick', { location: el.getAttribute('data-cta') });
      clarityEvent('cta_click_' + el.getAttribute('data-cta'));
    });
  });

  // ---- Videos ----
  // Desktop: a thumbnail facade that swaps in the player (and autoplays) on the first click.
  // Phones block autoplay with sound in a just-created iframe, so a facade would need two taps.
  // There we load the real player straight away (lazily, as it nears the screen) so one tap plays.
  var touch = window.matchMedia && window.matchMedia('(hover: none)').matches;

  function playerFor(btn, autoplay) {
    var iframe = document.createElement('iframe');
    var src = btn.getAttribute('data-embed');
    if (!autoplay) src = src.replace(/([?&])autoplay=1&?/, '$1').replace(/[?&]$/, '');
    iframe.src = src;
    iframe.allow = 'autoplay; fullscreen; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.title = btn.getAttribute('data-name') || 'Video';
    return iframe;
  }

  // YouTube reports player state to the page once asked to (needs enablejsapi=1 on the embed).
  // We use it to count real plays and to switch captions off when a video first starts:
  // YouTube turns them on by itself for some viewers (their account or phone accessibility
  // settings), and cc_load_policy=0 alone doesn't stop that. Viewers can still turn them back on.
  var players = [];
  function command(frame, func, args) {
    frame.el.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func: func, args: args || [], id: frame.id, channel: 'widget' }), '*');
  }
  function watch(iframe, name) {
    var frame = { el: iframe, name: name };
    var id = frame.id = players.push(frame) - 1;
    // The player only talks back to a page that names its origin and says it's listening.
    iframe.src += '&origin=' + encodeURIComponent(location.origin);
    iframe.addEventListener('load', function () {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: id, channel: 'widget' }), '*');
    });
    return iframe;
  }
  window.addEventListener('message', function (e) {
    if (!/^https:\/\/(www\.)?youtube(-nocookie)?\.com$/.test(e.origin)) return;
    var d; try { d = JSON.parse(e.data); } catch (err) { return; }
    // Match by sender, not d.id: the player doesn't always echo the id back.
    var frame = players.filter(function (f) { return f.el.contentWindow === e.source; })[0];
    if (!frame) return;
    var info = d.info || {};
    var state = d.event === 'onStateChange' ? d.info : info.playerState;
    if (info.duration) frame.duration = info.duration;
    // How far they watched: video_<name>_25 / 50 / 75 / 100 in Clarity, plus a watched_<name> tag.
    if (frame.started && info.currentTime && frame.duration) {
      var pct = info.currentTime / frame.duration * 100;
      [25, 50, 75, 95].forEach(function (m) {
        if (pct >= m && !(frame.marks = frame.marks || {})[m]) {
          frame.marks[m] = true;
          var label = m === 95 ? 100 : m;
          clarityEvent('video_' + slugify(frame.name) + '_' + label);
          clarityTag('watched_' + slugify(frame.name), label + '%');
        }
      });
    }
    if (state !== 1 || frame.started) return;
    // First play: captions can load a moment after playback starts, so switch them off a few times.
    frame.started = true;
    [0, 1000, 3000].forEach(function (ms) {
      setTimeout(function () { command(frame, 'unloadModule', ['captions']); }, ms);
    });
    trackCustom('VideoPlay', { video: frame.name });
    clarityEvent('video_' + slugify(frame.name) + '_play');
  });

  document.querySelectorAll('.video[data-embed]').forEach(function (btn) {
    var name = btn.getAttribute('data-name');
    if (touch) {
      // Each YouTube player is ~0.5MB+, so swap one in only as its video nears the screen.
      var swap = function () {
        var box = document.createElement('div');
        box.className = 'video video-live';
        box.appendChild(watch(playerFor(btn, false), name));
        btn.replaceWith(box);
      };
      if (!('IntersectionObserver' in window)) return swap();
      var io = new IntersectionObserver(function (en) {
        if (en[0].isIntersecting) { io.disconnect(); swap(); }
      }, { rootMargin: '400px 0px' });
      io.observe(btn);
      return;
    }
    btn.addEventListener('click', function () {
      btn.innerHTML = '';
      btn.appendChild(watch(playerFor(btn, true), name));
    }, { once: true });
  });

  // ---- Scroll depth and sections reached (Clarity) ----
  var depths = [25, 50, 75, 100], maxDepth = 0;
  function onScroll() {
    var doc = document.documentElement;
    var pct = (window.scrollY + window.innerHeight) / doc.scrollHeight * 100;
    while (depths.length && pct >= depths[0] - 1) {
      maxDepth = depths.shift();
      clarityEvent('scroll_' + maxDepth);
      clarityTag('max_scroll', maxDepth + '%');
    }
    if (!depths.length) window.removeEventListener('scroll', onScroll);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  if ('IntersectionObserver' in window) {
    [['#book', 'saw_form'], ['.proof', 'saw_case_studies'], ['.final', 'saw_final_cta'],
     ['.faq-section', 'saw_faqs']].forEach(function (pair) {
      var el = document.querySelector(pair[0]);
      if (!el) return;
      var seen = new IntersectionObserver(function (en) {
        if (en[0].isIntersecting) { seen.disconnect(); clarityEvent(pair[1]); }
      }, { threshold: 0.3 });
      seen.observe(el);
    });
  }

  // ---- Typeform progress (Clarity) ----
  // Clarity can't see inside the Typeform iframe, but the form reports its progress to the page.
  var tfScreens = 0;
  window.addEventListener('message', function (e) {
    if (!/^https:\/\/([a-z0-9-]+\.)*typeform\.com$/.test(e.origin)) return;
    var d = e.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (err) { return; } }
    if (!d || !d.type) return;
    if (d.type === 'form-started') { clarityEvent('typeform_started'); clarityTag('typeform', 'started'); }
    if (d.type === 'form-screen-changed') {
      tfScreens += 1;
      clarityEvent('typeform_question_' + (tfScreens + 1));
      clarityTag('typeform_last_question', tfScreens + 1);
    }
    if (d.type === 'form-submit') { clarityEvent('typeform_submitted'); clarityTag('typeform', 'submitted'); }
  });

  // ---- Sticky mobile CTA: visible once the form is scrolled past ----
  var sticky = document.querySelector('.sticky-cta');
  var book = document.getElementById('book');
  if (sticky && book && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (en) {
      var e0 = en[0];
      sticky.classList.toggle('show', !e0.isIntersecting && e0.boundingClientRect.top < 0);
    }).observe(book);
  }
})();
