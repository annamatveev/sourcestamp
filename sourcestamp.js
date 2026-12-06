/*!
 * SourceStamp for Squarespace v1.1.0
 * (c) 2026 AB Studio
 * Adds where each visitor came from (ad, campaign, referring site, landing
 * page) to native Squarespace form submissions through Hidden fields.
 * Licence: see LICENSE. One copy per licensed site.
 *
 * Install: Settings > Developer Tools > Code Injection > HEADER (not footer),
 * loaded as a normal script tag (not async or defer), so it runs before forms
 * load. Optional settings go in window.SourceStampConfig before this script.
 *
 * Never write a closing script tag inside this file, not even in a comment: it
 * would end an inline script early.
 *
 * How it works (each point was tested on a live Squarespace site):
 * - Squarespace fills a Hidden field labelled "Source" from ?SQF_SOURCE=... in
 *   the page URL, and only when the form loads (a pop-up form: when it opens).
 * - So this script remembers the visitor's first and latest visit and, before
 *   any form loads, writes them into the current URL as SQF_ parameters with
 *   history.replaceState. Once a form has loaded it puts the clean URL back.
 * - A value over 100 characters makes Squarespace reject the WHOLE submission,
 *   so every value is cut to 100 (UTF-16 length). Ad click IDs are never cut;
 *   one that is too long is left out.
 * - Every rewrite is signed with sst=<this browser's id>, so a copied link
 *   cannot pass one visitor's attribution to another.
 * - If the site uses Squarespace's cookie banner and the visitor has not
 *   accepted, nothing is stored; a form on the landing page still gets values.
 */
(function (window, document) {
  'use strict';

  if (window.SourceStamp && window.SourceStamp.version) return; // loaded twice

  var VERSION = '1.1.0';
  var MAX = 100;                       // Squarespace's Hidden field limit
  var STORAGE_KEY = 'sourcestamp_v1';
  var DEBUG_KEY = 'sourcestamp_debug';
  var MARK = 'sst';
  var FORM_BLOCK = '.sqs-block-form';
  var NEVER_CUT = { gclid: 1, gbraid: 1, wbraid: 1, msclkid: 1 };

  var DEFAULTS = {
    expiryDays: 90,
    // 'banner': respect Squarespace's cookie banner when the site uses one.
    // 'ignore': always store (only if you have another legal basis).
    consent: 'banner',
    // The cookie banner category that must be accepted before storing:
    // 'performance' ("Performance and Analytics" in the banner) or 'marketing'
    // ("Advertising"). 'analytics' and 'advertising' work as aliases.
    consentCategory: 'performance',
    // Paths that get the values, e.g. ['/contact', '/quote']. null = every page
    // (needed for pop-up forms and forms in the footer).
    pages: null,
    // Put the clean URL back once a form has loaded.
    cleanUrl: true,
    // Ms to wait on pages with no form block before cleaning the URL.
    cleanDelay: 4000,
    debug: false
  };

  // Hidden field (SQF_ + label in capitals, spaces as underscores) -> value.
  // Labels: "Source" -> SQF_SOURCE, "Latest Source" -> SQF_LATEST_SOURCE.
  // Fields already labelled "utm_source" (or "UTM Source") -> SQF_UTM_SOURCE
  // get the same values as Source and so on, so existing forms work unchanged.
  var FIELDS = {
    SQF_SOURCE: ['first', 'source'],
    SQF_MEDIUM: ['first', 'medium'],
    SQF_CAMPAIGN: ['first', 'campaign'],
    SQF_TERM: ['first', 'term'],
    SQF_CONTENT: ['first', 'content'],
    SQF_UTM_ID: ['first', 'utm_id'],
    SQF_LANDING: ['first', 'landing'],
    SQF_REFERRER: ['first', 'referrer'],
    SQF_GCLID: ['first', 'gclid'],
    SQF_GBRAID: ['first', 'gbraid'],
    SQF_WBRAID: ['first', 'wbraid'],
    SQF_MSCLKID: ['first', 'msclkid'],
    SQF_LATEST_SOURCE: ['last', 'source'],
    SQF_LATEST_MEDIUM: ['last', 'medium'],
    SQF_LATEST_CAMPAIGN: ['last', 'campaign'],
    SQF_LATEST_TERM: ['last', 'term'],
    SQF_LATEST_CONTENT: ['last', 'content'],
    SQF_LATEST_LANDING: ['last', 'landing'],
    SQF_LATEST_REFERRER: ['last', 'referrer'],
    SQF_UTM_SOURCE: ['first', 'source'],
    SQF_UTM_MEDIUM: ['first', 'medium'],
    SQF_UTM_CAMPAIGN: ['first', 'campaign'],
    SQF_UTM_TERM: ['first', 'term'],
    SQF_UTM_CONTENT: ['first', 'content']
  };

  var IGNORE_REFERRERS = ['checkout.stripe.com', 'paypal.com', 'acuityscheduling.com'];
  var SEARCH_ENGINES = ['google.', 'bing.com', 'duckduckgo.com', 'search.yahoo.com', 'yandex.', 'baidu.com', 'ecosia.org'];

  // ---- settings -----------------------------------------------------------
  var cfg = {};
  var user = window.SourceStampConfig || {};
  Object.keys(DEFAULTS).forEach(function (k) {
    cfg[k] = Object.prototype.hasOwnProperty.call(user, k) ? user[k] : DEFAULTS[k];
  });

  var loc = window.location;
  var params = new URLSearchParams(loc.search);

  // ---- small helpers ------------------------------------------------------
  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }
  function storageRemove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* blocked */ }
  }

  if (params.get('sst_debug') === '1') storageSet(DEBUG_KEY, '1');
  if (params.get('sst_debug') === '0') storageRemove(DEBUG_KEY);
  var debug = !!cfg.debug || storageGet(DEBUG_KEY) === '1';
  function log() {
    if (!debug || !window.console) return;
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[SourceStamp]');
    window.console.log.apply(window.console, args);
  }

  // Cut to MAX UTF-16 units (what Squarespace counts), never inside an emoji.
  function cut(value) {
    var s = String(value);
    if (s.length <= MAX) return s;
    var out = '';
    Array.from(s).some(function (ch) {
      if (out.length + ch.length > MAX) return true;
      out += ch;
      return false;
    });
    return out;
  }

  function bareHost(h) { return String(h || '').toLowerCase().replace(/^www\./, ''); }

  // ---- consent ------------------------------------------------------------
  // Verified on a live site (2026-12-06):
  // - Static.SQUARESPACE_CONTEXT.cookieSettings, set earlier in the page, says
  //   whether the banner is on (isCookieBannerEnabled) and whether it holds back
  //   non-essential cookies until the visitor agrees
  //   (isRestrictiveCookiePolicyEnabled).
  // - window.getSquarespaceCookies() returns { performance, marketing }, each
  //   'accepted' or 'declined'. It only reads two cookies, so it says 'declined'
  //   whenever the visitor has not chosen, including on sites with no banner;
  //   that is why the banner setting is checked first.
  // - window.onCookieBannerInteraction() is called after every banner choice.
  var CATEGORY_ALIASES = { analytics: 'performance', advertising: 'marketing' };
  function bannerSettings() {
    var s = window.Static && window.Static.SQUARESPACE_CONTEXT;
    return (s && s.cookieSettings) || null;
  }
  function consentGranted() {
    if (cfg.consent === 'ignore') return true;
    var banner = bannerSettings();
    if (banner) {
      // Cookies not held back (no banner, or a banner that only informs).
      if (!banner.isRestrictiveCookiePolicyEnabled) return true;
      // Held back with no banner to opt in: the site owner's choice, follow it.
      if (!banner.isCookieBannerEnabled) return false;
    }
    var get = window.getSquarespaceCookies;
    if (typeof get !== 'function') return !banner;   // banner on but no way to ask: do not store
    var prefs;
    try { prefs = get(); } catch (e) { return false; }
    var category = CATEGORY_ALIASES[cfg.consentCategory] || cfg.consentCategory;
    return !!prefs && prefs[category] === 'accepted';
  }
  var canStore = consentGranted();

  // ---- stored attribution -------------------------------------------------
  function load() {
    if (!canStore) return {};
    try {
      var d = JSON.parse(storageGet(STORAGE_KEY) || 'null');
      if (!d || typeof d !== 'object') return {};
      if (d.first && Date.now() - d.first.ts > cfg.expiryDays * 864e5) {
        log('stored attribution expired');
        storageRemove(STORAGE_KEY);
        return {};
      }
      return d;
    } catch (e) {
      return {};
    }
  }
  function save() {
    if (canStore && storageSet(STORAGE_KEY, JSON.stringify(data))) return true;
    return false;
  }

  // ---- read this visit ----------------------------------------------------
  function externalReferrer() {
    if (!document.referrer) return '';
    try {
      var host = new URL(document.referrer).hostname;
      if (!host || bareHost(host) === bareHost(loc.hostname)) return '';
      if (/\.squarespace\.com$/.test(host)) return '';   // the site's own built-in address
      if (IGNORE_REFERRERS.some(function (h) { return bareHost(host) === h; })) return '';
      return host;
    } catch (e) { return ''; }
  }
  function isSearchEngine(host) {
    var h = bareHost(host);
    return SEARCH_ENGINES.some(function (s) { return h.indexOf(s) === 0 || h.indexOf('.' + s) > 0; });
  }

  function readTouch() {
    var t = {};
    ['source', 'medium', 'campaign', 'term', 'content', 'id'].forEach(function (k) {
      var v = params.get('utm_' + k);
      if (v) t[k === 'id' ? 'utm_id' : k] = v;
    });
    ['gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid'].forEach(function (k) {
      var v = params.get(k);
      if (v) t[k] = v;
    });
    var ref = externalReferrer();
    if (ref) t.referrer = ref;
    if (!Object.keys(t).length) return null;   // internal navigation or a direct revisit

    var hasUtm = !!params.get('utm_source');
    if (!t.source) {
      if (t.gclid || t.gbraid || t.wbraid) t.source = 'google';
      else if (t.msclkid) t.source = 'bing';
      else if (t.fbclid) t.source = 'facebook';
      else if (t.referrer) t.source = bareHost(t.referrer);
    }
    if (!t.medium) {
      // Google and Microsoft click IDs only appear on paid clicks. Facebook
      // adds fbclid to organic clicks too, so it does not prove an ad.
      if (t.gclid || t.gbraid || t.wbraid || t.msclkid) t.medium = 'cpc';
      else if (t.fbclid) t.medium = 'social';
      else if (t.referrer && !hasUtm) t.medium = isSearchEngine(t.referrer) ? 'organic' : 'referral';
    }
    delete t.fbclid;   // real values are ~177 characters: never sent (decided for v1)
    t.landing = loc.pathname;
    t.ts = Date.now();
    return t;
  }

  var data = load();
  var touch = readTouch();
  if (touch) {
    if (!data.first) data.first = touch;
    data.last = touch;
    save();
    log('visit', touch);
  }
  log('stored', canStore ? data : '(not stored: no cookie consent)', data);

  // ---- write into the URL ---------------------------------------------------
  var changed = false;

  // A marker from another browser = a copied link: drop the sharer's values.
  var ownLeftover = false;
  if (params.has(MARK)) {
    if (data.id && params.get(MARK) === data.id) {
      ownLeftover = true;
    } else {
      Object.keys(FIELDS).forEach(function (k) { params.delete(k); });
      params.delete(MARK);
      changed = true;
      log('removed attribution carried by a shared link');
    }
  }

  // Hand-made SQF_ links win, but are cut so they cannot block the form.
  params.forEach(function (v, k) {
    if (k.indexOf('SQF_') === 0 && v.length > MAX) {
      params.set(k, cut(v));
      changed = true;
    }
  });

  var onPage = !cfg.pages || cfg.pages.some(function (p) {
    return loc.pathname.replace(/\/$/, '') === String(p).replace(/\/$/, '');
  });

  var added = [];
  if (onPage && data.first) {
    Object.keys(FIELDS).forEach(function (sqf) {
      var touchData = data[FIELDS[sqf][0]];
      var key = FIELDS[sqf][1];
      var value = touchData && touchData[key];
      if (!value) return;
      if (NEVER_CUT[key] && String(value).length > MAX) {
        log('left out', sqf, '(click ID over ' + MAX + ' characters)');
        return;
      }
      if (params.has(sqf)) {
        if (ownLeftover) added.push(sqf);   // ours, from a refresh: clean it up later
        return;                              // otherwise a hand-made link: keep it
      }
      params.set(sqf, cut(value));
      added.push(sqf);
      changed = true;
    });
  }

  if (added.length) {
    if (!data.id) {
      data.id = Math.random().toString(36).slice(2, 10);
      save();
    }
    if (params.get(MARK) !== data.id) { params.set(MARK, data.id); changed = true; }
    added.push(MARK);
  }

  // Built by hand: URLSearchParams.toString() would write spaces as "+".
  function query(p) {
    var parts = [];
    p.forEach(function (v, k) { parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v)); });
    return parts.length ? '?' + parts.join('&') : '';
  }
  if (changed) {
    var url = loc.pathname + query(params) + loc.hash;
    window.history.replaceState(window.history.state, '', url);
    log('URL set to', url, '| form already loaded:', !!document.querySelector('form'));
  }

  // ---- clean URL once a form has loaded -------------------------------------
  var cleaned = false;
  var observer = null;
  function formLoaded() { return !!document.querySelector('form input[name^="SQF_"]'); }
  function clean(reason) {
    if (cleaned) return;
    cleaned = true;
    var p = new URLSearchParams(loc.search);
    added.forEach(function (k) { p.delete(k); });
    window.history.replaceState(window.history.state, '', loc.pathname + query(p) + loc.hash);
    log('URL cleaned (' + reason + ')');
    if (observer) observer.disconnect();
  }
  if (cfg.cleanUrl && added.length) {
    if (typeof window.MutationObserver === 'function') {
      observer = new window.MutationObserver(function () {
        if (formLoaded()) window.requestAnimationFrame(function () { clean('form loaded'); });
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    window.addEventListener('load', function () {
      window.setTimeout(function () {
        if (formLoaded()) clean('form loaded');
        else if (document.querySelector(FORM_BLOCK)) log('form not loaded yet (pop-up?), keeping URL until it opens');
        else clean('no form on this page');
      }, cfg.cleanDelay);
    });
  }

  // ---- react to the cookie banner -----------------------------------------
  function onConsentChange() {
    var now = consentGranted();
    if (now === canStore) return;
    canStore = now;
    if (canStore) {
      if (data.first) save();
      log('consent given: attribution stored');
    } else {
      storageRemove(STORAGE_KEY);
      log('consent withdrawn: stored attribution removed');
    }
  }
  if (cfg.consent !== 'ignore') {
    // Chain with any handler the site sets, before or after this script.
    var siteHandler = window.onCookieBannerInteraction;
    var combined = function () {
      if (typeof siteHandler === 'function') {
        try { siteHandler.apply(this, arguments); } catch (e) { log('site banner handler failed', e); }
      }
      onConsentChange();
    };
    try {
      Object.defineProperty(window, 'onCookieBannerInteraction', {
        configurable: true,
        get: function () { return combined; },
        set: function (fn) { siteHandler = fn; }
      });
    } catch (e) {
      window.onCookieBannerInteraction = combined;
    }
  }

  // ---- small public API for support and testing -------------------------------
  window.SourceStamp = {
    version: VERSION,
    get: function () { return JSON.parse(JSON.stringify(data)); },
    consent: function () { return canStore; },
    clear: function () { storageRemove(STORAGE_KEY); data = {}; }
  };
})(window, document);
