/**
 * Site-wide GA4 consent updates + click tracking for STIHLDecoder.nl.
 * The Google tag itself is injected directly into every HTML <head>.
 */
(() => {
  const CONSENT_KEY = 'stihl_cookie_consent';
  const testMode = window.__stihlTestMode === true;

  function getConsent() {
    try {
      return localStorage.getItem(CONSENT_KEY);
    } catch {
      return null;
    }
  }

  function setConsent(value) {
    try {
      localStorage.setItem(CONSENT_KEY, value);
    } catch {
      // Consent remains in-memory for this page if storage is unavailable.
    }
    try {
      var isSecure = window.location.protocol === 'https:';
      var secureFlag = isSecure ? '; Secure' : '';
      document.cookie = CONSENT_KEY + '=' + encodeURIComponent(value) + '; Path=/; SameSite=Lax; Max-Age=31536000' + secureFlag;
    } catch (e) {}
  }

  // Shared with InstructionVideo.js: a video started in this session gives
  // later searches and affiliate clicks a privacy-safe after-video context.
  function activeInstructionVideoContext() {
    try {
      var raw = sessionStorage.getItem('stihl_instruction_video_viewed_v1');
      if (!raw) return null;
      var state = JSON.parse(raw);
      var startedAt = Number(state && state.started_at);
      if (!Number.isFinite(startedAt) || Date.now() - startedAt < 0 || Date.now() - startedAt > 30 * 60 * 1000) return null;
      if (!state.video_id) return null;
      return {
        video_id: String(state.video_id).slice(0, 32),
        video_key: state.video_key ? String(state.video_key).slice(0, 64) : null,
        video_placement: state.video_placement ? String(state.video_placement).slice(0, 64) : null,
        after_video: true
      };
    } catch (e) {
      return null;
    }
  }

  // Landing context from a YouTube video description: the UTM parameters carry
  // the video key (utm_content) and market/locale term. This keeps the video
  // attribution and delivery market when the visitor clicks a product link.
  function landingVideoContext() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('utm_campaign') !== 'video_commerce') return null;
      var key = params.get('utm_content');
      if (!key || !/^[a-z0-9:_-]{1,64}$/i.test(key)) return null;
      var term = params.get('utm_term') || '';
      var isDe = /^de-/i.test(term) || params.get('lang') === 'de' || /^\/de(\/|$)/.test(window.location.pathname || '');
      return {
        video_id: null,
        video_key: String(key).slice(0, 64),
        video_placement: 'youtube_landing',
        video_topic: null,
        after_video: false,
        landing_market: isDe ? 'DE' : 'NL'
      };
    } catch (e) {
      return null;
    }
  }

  // Diagnosis context from the interactive start helper. Used only for coarse
  // non-personal attribution on later searches and affiliate clicks.
  function activeStartDiagnosisContext() {
    try {
      var raw = sessionStorage.getItem('stihl_start_diagnosis_v1');
      if (!raw) return null;
      var state = JSON.parse(raw);
      var startedAt = Number(state && state.started_at);
      if (!Number.isFinite(startedAt) || Date.now() - startedAt < 0 || Date.now() - startedAt > 30 * 60 * 1000) return null;
      var clean = function (value, max) {
        var text = String(value || '').trim();
        return /^[a-z0-9:_ .+()\/-]+$/i.test(text) ? text.slice(0, max) : null;
      };
      var engine = String(state.engine_technology || '').toUpperCase();
      return {
        model_slug: state.model_slug ? String(state.model_slug).slice(0, 64) : null,
        variant: state.variant ? clean(state.variant, 40) : null,
        diagnosis_symptom: state.diagnosis_symptom ? String(state.diagnosis_symptom).slice(0, 64) : null,
        diagnosis_cause: state.diagnosis_cause ? String(state.diagnosis_cause).slice(0, 64) : null,
        diagnosis_part_group: state.diagnosis_part_group ? String(state.diagnosis_part_group).slice(0, 64) : null,
        engine_technology: ['PETROL_2STROKE', 'M_TRONIC', 'INJECTION'].indexOf(engine) >= 0 ? engine : null,
        after_diagnosis: true
      };
    } catch (e) {
      return null;
    }
  }

  function ensureGtag() {
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function gtag() {
      window.dataLayer.push(arguments);
    };
  }

  function updateAnalyticsConsent(granted) {
    if (testMode) return;
    ensureGtag();
    window.gtag('consent', 'update', {
      analytics_storage: granted ? 'granted' : 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
  }

  // Microsoft Clarity is session-recording analytics: load only on canonical
  // production hosts (NL + DE pages on www.stihldecoder.nl / stihldecoder.nl)
  // and only after explicit consent. Never load on preview/dev/test/staging
  // domains (e.g. *.freebuff.site, *.onrender.com, localhost).
  const CLARITY_PROJECT_ID = 'zc7idfdot7';
  const CLARITY_ALLOWED_HOSTS = {
    'www.stihldecoder.nl': true,
    'stihldecoder.nl': true
  };
  let clarityLoaded = false;

  function isClarityAllowedHost() {
    try {
      var rawHost = window.location && window.location.hostname ? String(window.location.hostname) : '';
      var normalizedHost = rawHost.trim().toLowerCase().replace(/\.+$/, '');
      return Object.prototype.hasOwnProperty.call(CLARITY_ALLOWED_HOSTS, normalizedHost);
    } catch (e) {
      return false;
    }
  }

  function loadClarityWithConsent() {
    if (testMode || clarityLoaded || getConsent() !== 'granted') return;
    if (!isClarityAllowedHost()) return;
    if (document.querySelector('script[data-stihl-clarity]')) return;
    clarityLoaded = true;
    window.clarity = window.clarity || function() {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.clarity.ms/tag/' + CLARITY_PROJECT_ID;
    script.dataset.stihlClarity = CLARITY_PROJECT_ID;
    document.head.appendChild(script);
  }

  var RETENTION_TELEMETRY_EVENTS = {
    machine_added: true,
    passport_view: true,
    passport_started: true,
    passport_created: true,
    passport_exported: true,
    maintenance_added: true,
    maintenance_plan_created: true,
    maintenance_completed: true,
    repair_history_saved: true,
    maintenance_part_click: true,
    returning_visitor: true,
    machinegarage_opened: true,
    machinegarage_calendar_export: true,
    machinegarage_parts_click: true,
    machinegarage_affiliate_click: true,
    machinegarage_part_saved: true,
    machinegarage_part_watch: true,
    machinegarage_watch_availability: true,
    instruction_video_open: true,
    instruction_video_start: true,
    instruction_video_followup_click: true,
    serial_search_after_video: true,
    part_search_after_video: true,
    start_diagnosis_started: true,
    start_diagnosis_symptom_selected: true,
    start_diagnosis_cause_selected: true,
    start_diagnosis_machine_selected: true,
    start_diagnosis_part_search: true,
    parts_search: true,
    parts_search_success: true,
    parts_search_no_results: true,
    parts_diagram_open: true,
    parts_diagram_position_click: true,
    parts_visual_type_click: true,
    part_detail_view: true,
    buy_options_view: true,
    passport_start: true,
    passport_complete: true,
    external_link_click: true,
    INSTRUCTION_VIDEO_OPEN: 'instruction_video_open',
    INSTRUCTION_VIDEO_START: 'instruction_video_start',
    INSTRUCTION_VIDEO_FOLLOWUP_CLICK: 'instruction_video_followup_click',
    SERIAL_SEARCH_AFTER_VIDEO: 'serial_search_after_video',
    PART_SEARCH_AFTER_VIDEO: 'part_search_after_video',
    START_DIAGNOSIS_STARTED: 'start_diagnosis_started',
    START_DIAGNOSIS_SYMPTOM_SELECTED: 'start_diagnosis_symptom_selected',
    START_DIAGNOSIS_CAUSE_SELECTED: 'start_diagnosis_cause_selected',
    START_DIAGNOSIS_MACHINE_SELECTED: 'start_diagnosis_machine_selected',
    START_DIAGNOSIS_PART_SEARCH: 'start_diagnosis_part_search',
    PARTS_SEARCH: 'parts_search',
    PARTS_SEARCH_SUCCESS: 'parts_search_success',
    PARTS_SEARCH_NO_RESULTS: 'parts_search_no_results',
    PARTS_DIAGRAM_OPEN: 'parts_diagram_open',
    PARTS_DIAGRAM_POSITION_CLICK: 'parts_diagram_position_click',
    PARTS_VISUAL_TYPE_CLICK: 'parts_visual_type_click',
    PART_DETAIL_VIEW: 'part_detail_view',
    BUY_OPTIONS_VIEW: 'buy_options_view',
    PASSPORT_START: 'passport_start',
    PASSPORT_COMPLETE: 'passport_complete',
    EXTERNAL_LINK_CLICK: 'external_link_click',
    MACHINE_ADDED: 'machine_added',
    PASSPORT_CREATED: 'passport_created',
    PASSPORT_EXPORTED: 'passport_exported',
    MAINTENANCE_PLAN_CREATED: 'maintenance_plan_created',
    MAINTENANCE_COMPLETED: 'maintenance_completed',
    REPAIR_HISTORY_SAVED: 'repair_history_saved',
    MAINTENANCE_PART_CLICK: 'maintenance_part_click',
    RETURNING_VISITOR: 'returning_visitor'
  };

  function dispatchRetentionTelemetry(eventName, params) {
    try {
      if (getConsent() !== 'granted') return;
      var mapped = RETENTION_TELEMETRY_EVENTS[eventName];
      if (!mapped) return;
      var canonicalEvent = typeof mapped === 'string' ? mapped : eventName;
      var safePayload = {
        event_type: canonicalEvent,
        model_slug: params && params.model_slug ? String(params.model_slug).slice(0, 64) : null,
        part_number: params && params.part_number ? String(params.part_number).slice(0, 24) : null,
        provider: params && params.provider ? String(params.provider).slice(0, 24) : null,
        marketplace: params && params.marketplace ? String(params.marketplace).slice(0, 32) : null,
        page_path: (params && params.page_path) || window.location.pathname || '/',
        source_page: (params && params.source_page) || window.location.pathname || '/',
        section_context: params && params.section_context ? String(params.section_context).slice(0, 64) : null,
        action_context: params && params.action_context ? String(params.action_context).slice(0, 64) : null,
        video_id: params && params.video_id ? String(params.video_id).slice(0, 32) : null,
        video_key: params && params.video_key ? String(params.video_key).slice(0, 64) : null,
        video_placement: params && params.video_placement ? String(params.video_placement).slice(0, 64) : null,
        after_video: params && params.after_video === true ? true : undefined,
        diagnosis_symptom: params && params.diagnosis_symptom ? String(params.diagnosis_symptom).slice(0, 64) : null,
        diagnosis_cause: params && params.diagnosis_cause ? String(params.diagnosis_cause).slice(0, 64) : null,
        diagnosis_part_group: params && params.diagnosis_part_group ? String(params.diagnosis_part_group).slice(0, 64) : null,
        after_diagnosis: params && params.after_diagnosis === true ? true : undefined,
        variant: params && params.variant ? String(params.variant).slice(0, 40) : null,
        engine_technology: params && params.engine_technology ? String(params.engine_technology).slice(0, 24) : null,
        result_status: params && params.result_status ? String(params.result_status).slice(0, 24) : null,
        page_type: params && params.page_type ? String(params.page_type).slice(0, 32) : null,
        placement: params && params.placement ? String(params.placement).slice(0, 64) : null,
        diagram_position: params && params.diagram_position ? String(params.diagram_position).slice(0, 12) : null,
        partner: params && params.partner ? String(params.partner).slice(0, 32) : null,
        external_destination: params && params.external_destination ? String(params.external_destination).slice(0, 32) : null,
        has_official_intervals: params && params.has_official_intervals !== undefined ? Boolean(params.has_official_intervals) : undefined,
        visibility_state: document.visibilityState || 'visible'
      };
      var serialized = JSON.stringify(safePayload);
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/telemetry/event', new Blob([serialized], { type: 'application/json' }));
      } else if (typeof fetch === 'function') {
        fetch('/api/telemetry/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: serialized,
          keepalive: true
        }).catch(function() {});
      }
    } catch (e) {}
  }

  function recordReturningVisitorIfEligible() {
    try {
      if (getConsent() !== 'granted') return;
      var d = new Date();
      var today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      var lastDay = localStorage.getItem('stihl_last_visit_day');
      if (lastDay && lastDay !== today) {
        var sentToday = sessionStorage.getItem('stihl_returning_sent_day');
        if (sentToday !== today) {
          sessionStorage.setItem('stihl_returning_sent_day', today);
          dispatchRetentionTelemetry('returning_visitor', {
            page_path: window.location.pathname || '/',
            source_page: window.location.pathname || '/',
            section_context: 'returning_visitor_daily'
          });
        }
      }
      localStorage.setItem('stihl_last_visit_day', today);
    } catch (e) {}
  }

  window.initGoogleAnalytics = function initGoogleAnalytics() {
    setConsent('granted');
    updateAnalyticsConsent(true);
    loadClarityWithConsent();
    recordReturningVisitorIfEligible();
  };

  // DE-18: every affiliate click is measurable per country and marketplace.
  // The marketplace decides the market (amazon.de / ebay.de = DE), the URL path
  // decides the interface language, and the link type decides the button type.
  function marketForClick(marketplace, el) {
    var raw = String(marketplace || '').toLowerCase();
    if (!raw && el && el.dataset) raw = String(el.dataset.marketplace || '').toLowerCase();
    if (raw.slice(-3) === '.de' || raw === 'de' || raw === 'amazon.de' || raw === 'ebay.de') return 'DE';
    if (raw.slice(-3) === '.nl' || raw === 'nl' || raw === 'amazon.nl' || raw === 'ebay.nl') return 'NL';
    var path = window.location.pathname || '';
    return (path === '/de' || path.indexOf('/de/') === 0) ? 'DE' : 'NL';
  }

  function localeForPage() {
    var path = window.location.pathname || '';
    return (path === '/de' || path.indexOf('/de/') === 0) ? 'de-DE' : 'nl-NL';
  }

  // Phase 119 — normalise the eight non-personal affiliate_click fields for
  // both the first-party beacon and GA4. The server repeats these rules so a
  // cached/legacy payload still lands in the same canonical shape.
  window.stihlAffiliateClickFields = function stihlAffiliateClickFields(data, el) {
    var info = data || {};
    var dataset = (el && el.dataset) || {};
    var href = '';
    try { href = el && typeof el.href === 'string' ? el.href : ''; } catch (e) { href = ''; }
    var host = '';
    try { host = href ? new URL(href).hostname.toLowerCase().replace(/^www\./, '') : ''; } catch (e) { host = ''; }
    var hostMarketplace = /^(amazon|ebay)\.(nl|de|com)$/.test(host) ? host : '';
    var rawProvider = String(info.provider || dataset.provider || '').toLowerCase();
    var rawMarketplace = String(info.marketplace || dataset.marketplace || '').toLowerCase();
    var provider = hostMarketplace
      ? (hostMarketplace.indexOf('ebay') === 0 ? 'ebay' : 'amazon')
      : (rawProvider === 'ebay' || rawProvider === 'amazon' ? rawProvider : ((rawMarketplace.indexOf('ebay') !== -1 || host.indexOf('ebay') !== -1) ? 'ebay' : 'amazon'));
    var marketplace = hostMarketplace || (/^(amazon|ebay)(\.[a-z]{2,6})?$/.test(rawMarketplace) ? rawMarketplace : (provider === 'ebay' ? 'ebay.nl' : 'amazon.nl'));
    var rawPlacement = String(info.placement || dataset.placement || '').toLowerCase();
    var placement = rawPlacement;
    if (rawPlacement !== 'primary' && rawPlacement !== 'alternative' && rawPlacement !== 'listing') {
      if (rawPlacement.indexOf('alternative') !== -1) placement = 'alternative';
      else if (rawPlacement === 'model_parts_table' || rawPlacement === 'model_table' || rawPlacement === 'guide_content' || rawPlacement === 'search_results' || rawPlacement.indexOf('listing') !== -1) placement = 'listing';
      else placement = 'primary';
    }
    var rawProductClass = String(info.product_class || dataset.productClass || '').toLowerCase();
    var packageClass = String(info.package_class || '').toUpperCase();
    var productClass = rawProductClass === 'kit' ? 'kit' : (rawProductClass === 'oem' ? 'OEM' : (rawProductClass === 'aftermarket' ? 'aftermarket' : null));
    if (!productClass && (packageClass === 'SERVICE_KIT' || packageClass.indexOf('KIT') !== -1)) productClass = 'kit';
    if (!productClass && (info.is_genuine_oem === true || info.condition === 'ORIGINAL')) productClass = 'OEM';
    if (!productClass && info.is_genuine_oem === false && (info.product_verified === true || info.offer_type !== 'SEARCH_LINK')) productClass = 'aftermarket';
    var rawPageType = String(info.page_type || dataset.pageType || '').toLowerCase();
    var pageType = rawPageType;
    if (pageType !== 'part_detail' && pageType !== 'repair' && pageType !== 'search') {
      var path = String(window.location.pathname || '');
      if (path.indexOf('/onderdeelnummer/') === 0 || path.indexOf('/de/ersatzteilnummer/') === 0) pageType = 'part_detail';
      else if (path.indexOf('/reparatie/') === 0 || path.indexOf('/reparatur/') === 0 || path.indexOf('/storingen/') === 0 || path.indexOf('/gids/') === 0 || path.indexOf('/gidsen/') === 0 || path.indexOf('/de/ratgeber/') === 0) pageType = 'repair';
      else pageType = 'search';
    }
    var offerId = info.offer_id || dataset.offerId || info.asin_if_known || '';
    if (!offerId && href) {
      var asinMatch = /\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/i.exec(href);
      var itemMatch = /\/itm\/(\d{6,})/i.exec(href);
      if (asinMatch) offerId = asinMatch[1].toUpperCase();
      else if (itemMatch) offerId = itemMatch[1];
    }
    return {
      provider: provider,
      marketplace: marketplace,
      offer_id: offerId ? String(offerId).slice(0, 64) : null,
      placement: placement,
      product_class: productClass,
      page_type: pageType,
      model: info.model || dataset.model || ''
    };
  };

  // The parts templates carry their own inline click handler, so they cannot use
  // the closure above. They read the market fields and Phase 119 click fields
  // from this one helper instead of each holding a copy of the derivation.
  window.stihlAffiliateEventParams = function stihlAffiliateEventParams(data, el) {
    var marketplace = (data && data.marketplace) || (el && el.dataset && el.dataset.marketplace) || 'amazon.nl';
    var linkType = (data && data.link_type) || ((data && data.offer_type === 'SEARCH_LINK') ? 'SEARCH_FALLBACK' : 'DIRECT_OFFER');
    var fields = window.stihlAffiliateClickFields ? window.stihlAffiliateClickFields(data, el) : {};
    var diagnosis = activeStartDiagnosisContext() || {};
    var diagnosisParams = {};
    if ((data && data.after_diagnosis === true) || activeStartDiagnosisContext()) {
      diagnosisParams.after_diagnosis = true;
      if ((data && data.diagnosis_symptom) || diagnosis.diagnosis_symptom) diagnosisParams.diagnosis_symptom = (data && data.diagnosis_symptom) || diagnosis.diagnosis_symptom;
      if ((data && data.diagnosis_cause) || diagnosis.diagnosis_cause) diagnosisParams.diagnosis_cause = (data && data.diagnosis_cause) || diagnosis.diagnosis_cause;
      if ((data && data.diagnosis_part_group) || diagnosis.diagnosis_part_group) diagnosisParams.diagnosis_part_group = (data && data.diagnosis_part_group) || diagnosis.diagnosis_part_group;
      if ((data && data.variant) || diagnosis.variant) diagnosisParams.variant = (data && data.variant) || diagnosis.variant;
      if ((data && data.engine_technology) || diagnosis.engine_technology) diagnosisParams.engine_technology = (data && data.engine_technology) || diagnosis.engine_technology;
    }
    return {
      market: marketForClick(marketplace, el),
      locale: localeForPage(),
      button_type: linkType === 'DIRECT_OFFER' ? 'BUY_DIRECT' : 'SEARCH_FALLBACK',
      provider: fields.provider || 'amazon',
      marketplace: fields.marketplace || marketplace,
      offer_id: fields.offer_id || '',
      placement: fields.placement || 'primary',
      product_class: fields.product_class || '',
      page_type: fields.page_type || 'search',
      model: fields.model || (data && data.model) || '',
      ...diagnosisParams
    };
  };

  // Phase 135: privacy-safe, aggregated UX measurements. Only after consent,
  // only fixed event names and a small allowlist of non-personal coarse fields.
  // Never accepts queries, serial numbers, model input or form content.
  const UX_TELEMETRY_EVENTS = {
    ux_model_missing: true,
    ux_model_selected: true,
    ux_search_result: true,
    ux_search_no_result: true,
    ux_part_navigation: true,
    ux_passport_created: true
  };
  const UX_TELEMETRY_ALLOWED_KEYS = [
    'placement', 'intent', 'result_type', 'has_results', 'match_count_bucket', 'source', 'model_slug'
  ];

  window.trackStihlUx = function trackStihlUx(eventName, params = {}) {
    try {
      if (testMode || getConsent() !== 'granted') return;
      if (!UX_TELEMETRY_EVENTS[eventName]) return;
      const input = params && typeof params === 'object' ? params : {};
      const safe = { transport_type: 'beacon' };
      for (const key of UX_TELEMETRY_ALLOWED_KEYS) {
        const value = input[key];
        if (value === undefined || value === null) continue;
        if (typeof value === 'boolean') {
          safe[key] = value;
        } else {
          safe[key] = String(value).replace(/[<>]/g, '').slice(0, 64);
        }
      }
      safe.page_path = window.location.pathname || '/';
      if (typeof window.gtag === 'function') {
        window.gtag('event', eventName, safe);
      }
    } catch (e) {}
  };

  const VIDEO_CONTEXT_EVENT_NAMES = {
    affiliate_click: true,
    machinegarage_affiliate_click: true,
    machinegarage_parts_click: true,
    maintenance_part_click: true,
    part_search_after_video: true,
    instruction_video_followup_click: true
  };

  window.trackStihlEvent = function trackStihlEvent(eventName, params = {}) {
    var enrichedParams = params || {};
    if (VIDEO_CONTEXT_EVENT_NAMES[eventName] && !enrichedParams.video_id) {
      var videoContext = activeInstructionVideoContext();
      if (videoContext) enrichedParams = { ...videoContext, ...enrichedParams };
    }
    if (!testMode && getConsent() === 'granted' && typeof window.gtag === 'function') {
      window.gtag('event', eventName, {
        ...enrichedParams,
        transport_type: 'beacon'
      });
    }
    dispatchRetentionTelemetry(eventName, enrichedParams);
  };

  if (getConsent() === 'granted') {
    recordReturningVisitorIfEligible();
  }

  if (!window.handleAffiliateClick) {
    window.handleAffiliateClick = function handleAffiliateClick(el, ev, data) {
      try {
        if (getConsent() !== 'granted') return;
        if (el && el.dataset && el.dataset.clickedRecently === '1') return;
        if (el && el.dataset) {
          el.dataset.clickedRecently = '1';
          setTimeout(function() { el.dataset.clickedRecently = '0'; }, 1200);
        }
        // Phase 105: geautomatiseerde browsers, crawlers en verborgen pagina's
        // worden nooit als commerciële klik geregistreerd. De klik gaat gewoon
        // door naar de marketplace; alleen de meting wordt als test gemarkeerd.
        var automated = false;
        var visibilityState = 'visible';
        var automationReason = null;
        try {
          visibilityState = (typeof document !== 'undefined' && document && document.visibilityState) ? document.visibilityState : 'visible';
          if (typeof navigator !== 'undefined' && navigator && navigator.webdriver === true) {
            automationReason = 'WEBDRIVER_FLAG';
          } else if (typeof navigator !== 'undefined' && navigator && /playwright|puppeteer|headlesschrome|headless firefox|lighthouse|internal-test|selenium|webdriverio/i.test(navigator.userAgent || '')) {
            automationReason = 'AUTOMATION_USER_AGENT';
          } else if (visibilityState === 'hidden' || (typeof document !== 'undefined' && document && document.hidden === true)) {
            visibilityState = 'hidden';
            automationReason = 'HIDDEN_PAGE';
          }
          automated = automationReason !== null;
        } catch (e) {
          automated = false;
        }
        var isTest = automated || window.location.search.indexOf('test=1') !== -1 || Boolean(data && data.is_test);
        var isMobile = /mobile|android|iphone|ipad|ipod|blackberry|opera mini|iemobile/i.test(navigator.userAgent || '');
        var deviceType = isMobile ? 'mobile' : 'desktop';
        var placement = (data && data.placement) || ((data && data.product_verified) ? 'verified_product_card' : 'guide_content');
        var eventId = 'aff_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
        var linkType = (data && data.link_type) || ((data && data.offer_type === 'SEARCH_LINK') ? 'SEARCH_FALLBACK' : 'DIRECT_OFFER');
        var offerPosition = (data && data.offer_position != null) ? Number(data.offer_position) : null;
        var sectionContext = (data && data.section_context) || null;
        var modelName = (data && data.model) || null;
        var marketplace = (data && data.marketplace) || 'amazon.nl';
        var market = marketForClick(marketplace, el);
        var locale = localeForPage();
        var trafficSource = (data && data.traffic_source) || (function () {
          try {
            var utm = new URLSearchParams(window.location.search).get('utm_source');
            if (utm) return String(utm).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32);
            return /youtube\.com|youtu\.be/i.test(document.referrer || '') ? 'youtube' : 'internal';
          } catch (e) { return 'internal'; }
        })();
        var videoTopic = (data && data.video_topic) || null;
        var buttonType = linkType === 'DIRECT_OFFER' ? 'BUY_DIRECT' : 'SEARCH_FALLBACK';
        var partNumber = (data && data.part_number) || '';
        var isGenuineOem = (data && typeof data.is_genuine_oem === 'boolean') ? data.is_genuine_oem : (data && data.condition === 'ORIGINAL' ? true : null);
        var packageClass = (data && data.package_class) || null;
        var clickFields = window.stihlAffiliateClickFields ? window.stihlAffiliateClickFields(data || {}, el) : {
          provider: (data && data.provider) || 'amazon',
          marketplace: marketplace,
          offer_id: (data && (data.offer_id || data.asin_if_known)) || null,
          placement: placement,
          product_class: null,
          page_type: 'search',
          model: modelName || ''
        };
        marketplace = clickFields.marketplace || marketplace;
        market = marketForClick(marketplace, el);
        var videoContext = activeInstructionVideoContext() || landingVideoContext();
        if (!videoTopic && videoContext) videoTopic = videoContext.video_topic || null;
        if (!videoContext && (data && data.video_key)) {
          videoContext = {
            video_id: (data && data.video_id) || null,
            video_key: String(data.video_key).slice(0, 64),
            video_placement: (data && data.video_placement) || 'product_card',
            video_topic: videoTopic,
            after_video: false
          };
        }
        var diagnosisContext = activeStartDiagnosisContext();
        var afterDiagnosis = Boolean((data && data.after_diagnosis === true) || diagnosisContext);
        var diagnosisSymptom = (data && data.diagnosis_symptom) || (diagnosisContext && diagnosisContext.diagnosis_symptom) || null;
        var diagnosisCause = (data && data.diagnosis_cause) || (diagnosisContext && diagnosisContext.diagnosis_cause) || null;
        var diagnosisPartGroup = (data && data.diagnosis_part_group) || (diagnosisContext && diagnosisContext.diagnosis_part_group) || null;
        var diagnosisVariant = (data && data.variant) || (diagnosisContext && diagnosisContext.variant) || null;
        var diagnosisEngineTech = (data && data.engine_technology) || (diagnosisContext && diagnosisContext.engine_technology) || null;
        var payload = JSON.stringify({
          event_id: eventId,
          provider: clickFields.provider || (data && data.provider) || 'amazon',
          marketplace: marketplace,
          part_number: partNumber,
          model: clickFields.model || modelName,
          model_slug: (data && data.model_slug) || (diagnosisContext && diagnosisContext.model_slug) || null,
          section_context: sectionContext,
          wave_identifier: (data && data.wave_identifier) || null,
          offer_type: (data && data.offer_type) || 'MANUAL_ASIN',
          match_type: (data && data.match_type) || 'MANUAL_ASIN',
          link_type: linkType,
          offer_position: offerPosition,
          is_genuine_oem: isGenuineOem,
          package_class: packageClass,
          revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
          asin_if_known: (data && data.asin_if_known) || null,
          product_verified: Boolean(data && data.product_verified),
          destination_url: el ? el.href : null,
          page_path: window.location.pathname,
          offer_id: clickFields.offer_id,
          placement: clickFields.placement,
          product_class: clickFields.product_class,
          page_type: clickFields.page_type,
          device_type: deviceType,
          is_mobile: isMobile,
          visibility_state: visibilityState,
          automation_reason: automationReason,
          video_id: videoContext ? videoContext.video_id : null,
          video_key: videoContext ? videoContext.video_key : null,
          video_placement: videoContext ? videoContext.video_placement : null,
          video_topic: videoTopic,
          product_id: (data && data.product_id) || (partNumber ? 'stihl:' + String(partNumber).replace(/[^0-9]/g, '') : null),
          delivery_market: market,
          traffic_source: trafficSource,
          after_video: videoContext && videoContext.after_video === true ? true : undefined,
          after_diagnosis: afterDiagnosis ? true : undefined,
          diagnosis_symptom: diagnosisSymptom,
          diagnosis_cause: diagnosisCause,
          diagnosis_part_group: diagnosisPartGroup,
          variant: diagnosisVariant,
          engine_technology: diagnosisEngineTech,
          is_test: isTest ? 1 : 0
        });
        if (!isTest && !testMode && typeof window.gtag === 'function') {
          var affiliateGaParams = {
            event_category: 'commercial_outbound',
            provider: clickFields.provider || (data && data.provider) || 'amazon',
            offer_id: clickFields.offer_id || '',
            placement: clickFields.placement,
            product_class: clickFields.product_class || '',
            page_type: clickFields.page_type,
            model: clickFields.model || modelName || '',
            part_number: partNumber,
            marketplace: marketplace,
            market: market,
            locale: locale,
            button_type: buttonType,
            offer_position: offerPosition,
            section_context: sectionContext || placement,
            link_type: linkType,
            is_genuine_oem: isGenuineOem,
            package_class: packageClass || '',
            revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
            video_topic: videoTopic || '',
            product_id: (data && data.product_id) || (partNumber ? 'stihl:' + String(partNumber).replace(/[^0-9]/g, '') : ''),
            delivery_market: market,
            traffic_source: trafficSource,
            transport_type: 'beacon'
          };
          if (videoContext) {
            if (videoContext.video_id) affiliateGaParams.video_id = videoContext.video_id;
            affiliateGaParams.video_key = videoContext.video_key;
            affiliateGaParams.video_placement = videoContext.video_placement;
            if (videoContext.after_video === true) affiliateGaParams.after_video = true;
          }
          if (afterDiagnosis) {
            affiliateGaParams.after_diagnosis = true;
            if (diagnosisSymptom) affiliateGaParams.diagnosis_symptom = diagnosisSymptom;
            if (diagnosisCause) affiliateGaParams.diagnosis_cause = diagnosisCause;
            if (diagnosisPartGroup) affiliateGaParams.diagnosis_part_group = diagnosisPartGroup;
            if (diagnosisVariant) affiliateGaParams.variant = diagnosisVariant;
            if (diagnosisEngineTech) affiliateGaParams.engine_technology = diagnosisEngineTech;
          }
          window.gtag('event', 'affiliate_click', affiliateGaParams);
        }
        if (!isTest && !testMode && isClarityAllowedHost() && typeof window.clarity === 'function') {
          try {
            window.clarity('set', 'market', market);
            window.clarity('set', 'provider', clickFields.provider || (data && data.provider) || 'amazon');
            window.clarity('set', 'marketplace', marketplace);
            window.clarity('set', 'placement', clickFields.placement || placement);
            window.clarity('set', 'button_type', buttonType);
            window.clarity('set', 'page_type', clickFields.page_type || 'search');
            if (clickFields.model || modelName) window.clarity('set', 'model', String(clickFields.model || modelName).slice(0, 64));
            if (partNumber) window.clarity('set', 'part_number', String(partNumber).slice(0, 24));
            window.clarity('event', 'affiliate_click');
          } catch (ce) {}
        }
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/affiliate/track', new Blob([payload], { type: 'application/json' }));
        } else if (window.fetch) {
          window.fetch('/api/affiliate/track', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true
          }).catch(function() {});
        }
      } catch (err) {}
    };
  }

  function normalizedClickLabel(element) {
    const aria = element.getAttribute('aria-label');
    const title = element.getAttribute('title');
    const text = (element.textContent || '').replace(/\s+/g, ' ').trim();
    return (aria || title || text || element.id || element.tagName || 'unknown').slice(0, 120);
  }

  function normalizedLinkUrl(element) {
    if (!(element instanceof HTMLAnchorElement)) return '';
    const href = element.getAttribute('href');
    if (!href) return '';

    try {
      const url = new URL(href, window.location.href);
      if (url.origin === window.location.origin) {
        return `${url.pathname}${url.search}${url.hash}`;
      }
      // DE-18: Analytics never receives a full external URL. A marketplace link
      // carries the affiliate tag and a product identifier, so only the host is
      // sent (for example "amazon.de").
      return url.host;
    } catch {
      return '';
    }
  }

  // An affiliate click already sends its own event. Sending site_click for the
  // same click would double-count the outbound conversion.
  function isAffiliateElement(element) {
    if (!element || !element.getAttribute) return false;
    if (element.hasAttribute('data-provider') || element.hasAttribute('data-marketplace')) return true;
    const handler = element.getAttribute('onclick') || '';
    return handler.indexOf('handleAffiliateClick') !== -1;
  }

  function trackSiteClick(event) {
    if (testMode || getConsent() !== 'granted' || typeof window.gtag !== 'function') return;

    const origin = event.target;
    if (!(origin instanceof Element)) return;

    const element = origin.closest('a,button,[role="button"],input[type="button"],input[type="submit"]');
    if (!element) return;
    if (isAffiliateElement(element)) return;

    window.gtag('event', 'site_click', {
      event_category: 'engagement',
      element_type: element.tagName.toLowerCase(),
      element_id: (element.id || '').slice(0, 100),
      element_label: normalizedClickLabel(element),
      link_url: normalizedLinkUrl(element),
      page_path: window.location.pathname + window.location.search,
      transport_type: 'beacon'
    });
  }

  function createConsentBanner() {
    if (document.getElementById('cookie-consent-banner')) return;

    // The German pages get their own consent copy and their own privacy link;
    // showing Dutch interface text on /de/ would be a launch defect.
    var isGermanPage = window.location.pathname === '/de' || window.location.pathname.indexOf('/de/') === 0;
    var consentCopy = isGermanPage
      ? {
        ariaLabel: 'Datenschutz und Cookies',
        title: 'Datenschutz & Cookies',
        body: 'Google Analytics und Microsoft Clarity (Klickverhalten und Sitzungsaufzeichnungen) starten erst nach Ihrer Einwilligung. Externe Links zu Amazon und eBay können Cookies Dritter setzen. <a href="/de/datenschutz/" style="color:#f97316;text-decoration:underline">Datenschutzerklärung</a>.',
        reject: 'Ablehnen',
        accept: 'Zustimmen'
      }
      : {
        ariaLabel: 'Privacy en cookies',
        title: 'Privacy & Cookies',
        body: 'Google Analytics en Microsoft Clarity (klikgedrag en sessieopnamen) starten pas na uw toestemming. Externe links naar Amazon kunnen cookies van derden plaatsen. <a href="/privacy" style="color:#f97316;text-decoration:underline">Privacy- en cookiebeleid</a>.',
        reject: 'Weigeren',
        accept: 'Accepteren'
      };

    const banner = document.createElement('div');
    banner.id = 'cookie-consent-banner';
    banner.className = 'cookie-consent-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-label', consentCopy.ariaLabel);
    banner.style.cssText = [
      'position:fixed',
      'left:0',
      'right:0',
      'bottom:0',
      // Below the page modals (z-index 50 and up). A first-time visitor must be
      // able to use the machine passport without dismissing the notice first.
      'z-index:40',
      'background:#0a0a0a',
      'color:#e5e7eb',
      'border-top:1px solid #262626',
      'box-shadow:0 -8px 30px rgba(0,0,0,.35)',
      // A phone screen must keep showing the page behind the notice: cap the
      // height and let long copy scroll instead of covering the content.
      'max-height:45vh',
      'overflow-y:auto',
      'overscroll-behavior:contain'
    ].join(';');

    banner.innerHTML = `
      <div class="cookie-consent-inner">
        <div class="cookie-consent-copy">
          <strong style="display:block;color:#fff;margin-bottom:3px">${consentCopy.title}</strong>
          <span style="color:#a3a3a3">${consentCopy.body}</span>
        </div>
        <div class="cookie-consent-actions">
          <button id="cookie-reject-btn" type="button" style="border:1px solid #404040;background:#262626;color:#f5f5f5">${consentCopy.reject}</button>
          <button id="cookie-accept-btn" type="button" style="border:1px solid #c2410c;background:#c2410c;color:#fff">${consentCopy.accept}</button>
        </div>
      </div>`;

    document.body.appendChild(banner);

    banner.querySelector('#cookie-accept-btn')?.addEventListener('click', () => {
      window.initGoogleAnalytics();
      banner.remove();
    });

    banner.querySelector('#cookie-reject-btn')?.addEventListener('click', () => {
      setConsent('denied');
      updateAnalyticsConsent(false);
      banner.remove();
    });
  }

  function boot() {
    const consent = getConsent();
    if (consent) {
      try {
        var isSecure = window.location.protocol === 'https:';
        var secureFlag = isSecure ? '; Secure' : '';
        document.cookie = CONSENT_KEY + '=' + encodeURIComponent(consent) + '; Path=/; SameSite=Lax; Max-Age=31536000' + secureFlag;
      } catch (e) {}
    }

    updateAnalyticsConsent(consent === 'granted');
    if (consent === 'granted') loadClarityWithConsent();

    if (!consent && !document.getElementById('cookie-consent-banner')) {
      createConsentBanner();
    }

    document.addEventListener('click', trackSiteClick, false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
