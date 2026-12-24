#!/usr/bin/env node
/**
 * scripts/phase139_access_and_demand.mjs
 *
 * Phase 139 — read-only partner-access and production-demand check.
 * Reuses existing capability declarations (SupplierFeedAdapter), environment
 * variable presence (names only, never values), the saved production analytics
 * snapshot and the saved Amazon continuous endpoint snapshot. No network calls,
 * no affiliate links created, no activations.
 *
 * Output: output/phase139/partner_access_and_demand.json
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  SUPPLIER_PROGRAMS,
  SUPPLIER_ADAPTER_CAPABILITIES,
  buildSupplierConnectionPlan
} from '../src/affiliate/SupplierFeedAdapter.js';

const outDir = path.join(projectRoot, 'output', 'phase139');
const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const envPresent = (name) => Boolean(process.env[name] && String(process.env[name]).trim());

const analytics = readJson(path.join(outDir, 'analytics_at_start.json'), {});
const amazon = readJson(path.join(outDir, 'amazon_continuous_before.json'), {});

const ENV_NAMES = [
  'BOL_CLIENT_ID', 'BOL_SECRET', 'BOL_AFFILIATE_SITE_ID', 'BOL_SITE_ID', 'BOL_API_KEY',
  'AWIN_API_TOKEN', 'AWIN_PUBLISHER_ID', 'AWIN_FEED_URL'
];
const envStatus = Object.fromEntries(ENV_NAMES.map((name) => [name, envPresent(name)]));

const bolProgram = SUPPLIER_PROGRAMS.bol_com_site_1573864 || {};
const simonProgram = SUPPLIER_PROGRAMS.simon_profi_technik_awin_113884 || {};
const bolCredsPresent = envStatus.BOL_CLIENT_ID && envStatus.BOL_SECRET
  && (envStatus.BOL_AFFILIATE_SITE_ID || envStatus.BOL_SITE_ID) && envStatus.BOL_API_KEY;
const awinCredsPresent = envStatus.AWIN_API_TOKEN && envStatus.AWIN_PUBLISHER_ID && envStatus.AWIN_FEED_URL;
const bolAuthorized = bolProgram.authorized === true && bolCredsPresent;
const awinAuthorized = simonProgram.authorized === true && awinCredsPresent;

const rawConnectionPlan = buildSupplierConnectionPlan();
const connectionPrograms = Array.isArray(rawConnectionPlan)
  ? rawConnectionPlan
  : (Array.isArray(rawConnectionPlan?.programs) ? rawConnectionPlan.programs : []);
const planSummary = {
  program_count: connectionPrograms.length,
  active_authorized: connectionPrograms
    .filter((p) => p.status === 'ACTIVE_AUTHORIZED' || (p.authorized === true && p.feed_url)).length,
  statuses: connectionPrograms
    .reduce((acc, p) => { const key = String(p.status || 'UNKNOWN'); acc[key] = (acc[key] || 0) + 1; return acc; }, {})
};

const usage = analytics.machinegarage_usage || {};
const demand = analytics.user_demand_intelligence || {};
const passport = analytics.passport_usage || {};
const clicks = analytics.real_clicks_breakdown || {};
const totals = analytics.totals || {};
const amazonSources = amazon.active_sources || amazon.affiliate_overview || null;

const output = {
  schema_version: 'phase139-partner-access-and-demand-v1',
  phase: '139',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  affiliate_links_created: 0,
  bol: {
    site_id: 1573864,
    env_present: envStatus,
    capabilities: SUPPLIER_ADAPTER_CAPABILITIES.bol || null,
    program: {
      id: bolProgram.id || 'bol_com_site_1573864',
      network: bolProgram.network || 'BOL',
      program_id: bolProgram.program_id ?? 1573864,
      status: bolProgram.status || 'NEEDS_AUTHORIZATION',
      authorized: bolProgram.authorized === true,
      feed_available: bolProgram.feed_available ?? null,
      feed_url: bolProgram.feed_url || null,
      missing_authorization: bolProgram.missing_authorization || [
        'CONFIRMED_PARTNER_ACCESS', 'AUTHORIZED_API_OR_FEED_ACCESS', 'TRACKING_TEMPLATE', 'OWNER_ACTIVATION_CONSENT'
      ]
    },
    credentials_present: bolCredsPresent,
    access_confirmed: bolAuthorized,
    pilot_candidates: 0,
    activations: 0,
    blocker: bolAuthorized ? null : 'BOL_NEEDS_AUTHORIZATION_NO_CREDENTIALS_OR_FEED'
  },
  awin: {
    publisher_id_env_present: envStatus.AWIN_PUBLISHER_ID,
    token_env_present: envStatus.AWIN_API_TOKEN,
    feed_url_env_present: envStatus.AWIN_FEED_URL,
    simon_profi_technik: {
      adapter: 'SupplierFeedAdapter (generic CSV)',
      status: simonProgram.status || 'NEEDS_AUTHORIZATION',
      program_id: simonProgram.program_id ?? 113884,
      network: simonProgram.network || 'AWIN',
      feed_available: simonProgram.feed_available ?? null,
      authorized: simonProgram.authorized === true,
      activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES'
    },
    program: {
      id: simonProgram.id || 'simon_profi_technik_awin_113884',
      network: simonProgram.network || 'AWIN',
      program_id: simonProgram.program_id ?? 113884,
      status: simonProgram.status || 'NEEDS_AUTHORIZATION',
      authorized: simonProgram.authorized === true,
      feed_available: simonProgram.feed_available ?? null,
      feed_url: simonProgram.feed_url || null,
      missing_authorization: simonProgram.missing_authorization || [
        'OWNER_CONTRACT_CONSENT', 'AWIN_PUBLISHER_ACCOUNT', 'AUTHORIZED_FEED_URL', 'PUBLISHER_DEEPLINK_TEMPLATE'
      ]
    },
    credentials_present: awinCredsPresent,
    access_confirmed: awinAuthorized,
    pilot_candidates: 0,
    activations: 0,
    blocker: awinAuthorized ? null : 'AWIN_NEEDS_AUTHORIZATION_PUBLISHER_ACCOUNT_FEED_URL_DEEPLINK_TEMPLATE'
  },
  supplier_programs: Object.values(SUPPLIER_PROGRAMS).map((p) => ({
    id: p.id,
    network: p.network,
    program_id: p.program_id,
    merchant: p.merchant || null,
    status: p.status,
    authorized: p.authorized === true,
    feed_available: p.feed_available ?? null,
    feed_url: p.feed_url || null,
    missing_authorization: p.missing_authorization || []
  })),
  connection_plan_summary: planSummary,
  amazon_activation: {
    generated_at: amazon.generated_at || null,
    queue_total: amazon.queue_total ?? null,
    statuses: amazon.statuses || null,
    ready_for_activation: amazon.statuses?.READY_FOR_ACTIVATION ?? null,
    production_activation_allowed: amazon.production_activation_allowed === true,
    paused: amazon.paused === true,
    killed: amazon.killed === true,
    daily_limit: amazon.daily_limit ?? null,
    daily_processed: amazon.daily_processed ?? null,
    last_cycle_at: amazon.last_cycle_at || null,
    new_active_today: amazon.new_active_today ?? null,
    new_active_7d: amazon.new_active_7d ?? null,
    runtime_activated_offers: amazon.runtime_activated_offers ?? null,
    sources_snapshot: amazonSources
  },
  machinegarage_user_demand: {
    analytics_generated_at: analytics.generatedAt || null,
    status: demand.status || 'NOT_MEASURED',
    user_demand_totals: demand.totals || null,
    machinegarage_usage: {
      opened: usage.opened ?? 0,
      machines_added: usage.machines_added ?? 0,
      passports_exported: usage.passports_exported ?? 0,
      maintenance_registered: usage.maintenance_registered ?? 0,
      maintenance_completed: usage.maintenance_completed ?? 0,
      parts_clicks: usage.parts_clicks ?? 0,
      affiliate_clicks: usage.affiliate_clicks ?? 0,
      returning_visitors: usage.returning_visitors ?? 0,
      parts_saved: usage.parts_saved ?? 0,
      parts_watched: usage.parts_watched ?? 0,
      watch_first_availability: usage.watch_first_availability ?? 0,
      watch_offers: usage.watch_offers ?? 0
    },
    passport_usage: {
      views: passport.views ?? 0,
      machines_added: passport.machines_added ?? 0,
      maintenance_part_clicks: passport.maintenance_part_clicks ?? 0,
      returning_visitors: passport.returning_visitors ?? 0
    },
    totals: {
      total_events: totals.total_events ?? null,
      real_production_events: totals.real_production_events ?? null,
      test_or_bot_events: totals.test_or_bot_events ?? null,
      real_affiliate_clicks: totals.real_affiliate_clicks ?? null,
      real_passport_views: totals.real_passport_views ?? null
    },
    affiliate_clicks_by_provider: clicks.by_provider || null,
    note: 'Alleen consent-gated, gededupliceerde productievraag; test/bot/automatisering uitgesloten. Geen fictieve vraag of conversie.'
  }
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'partner_access_and_demand.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  bol: { access_confirmed: output.bol.access_confirmed, credentials_present: output.bol.credentials_present, blocker: output.bol.blocker },
  awin: { access_confirmed: output.awin.access_confirmed, credentials_present: output.awin.credentials_present, blocker: output.awin.blocker },
  amazon: output.amazon_activation,
  user_demand: { status: output.machinegarage_user_demand.status, totals: output.machinegarage_user_demand.totals, usage: output.machinegarage_user_demand.machinegarage_usage },
  planSummary
}, null, 2));
