import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.PHASE136_BASE_URL || 'http://127.0.0.1:3146';
const OUT_DIR = path.resolve('output/phase136/screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const oneMachine = [{
  schema_version: 2,
  dossier_id: 'dos_capture_ms260',
  id: 'dos_capture_ms260',
  created_at: '2025-02-01T10:00:00.000Z',
  updated_at: '2026-11-15T10:00:00.000Z',
  identity: {
    model_slug: 'ms-260',
    model_name: 'MS 260',
    category: 'Kettingzagen',
    identity_status: 'USER_CONFIRMED_MODEL',
    identity_source: 'MODEL_PAGE_SELECTION'
  },
  machine: {
    serial_number: '161441572',
    serial_status: 'SERIAL_UNVERIFIED',
    owner_declared_year: 2005,
    purchase_year: 2012,
    nickname: 'Oude betrouwbare zaag',
    usage_intensity: 'REGULAR',
    photos: []
  },
  maintenance: {
    last_service_date: '2026-11-15',
    events: [
      { id: 'ev_1', date: '2026-11-15', type: 'SPARK_PLUG', label: 'Bougie en luchtfilter vervangen', cost_eur: 29.5, source: 'USER_PROVIDED' }
    ],
    reminders: [
      { id: 'rem_1', due_date: '2027-03-01', type: 'GENERAL_SERVICE', label: 'Voorjaarsbeurt', completed: false }
    ],
    notes: []
  },
  repairs: []
}];

const multiMachines = [
  ...oneMachine,
  {
    schema_version: 2,
    dossier_id: 'dos_capture_ms261',
    id: 'dos_capture_ms261',
    created_at: '2025-05-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    identity: {
      model_slug: 'ms-261',
      model_name: 'MS 261',
      category: 'Kettingzagen',
      identity_status: 'EXACT_MODEL_IDENTIFIED',
      identity_source: 'OFFICIAL_STIHL_LOOKUP'
    },
    machine: {
      serial_number: '184592301',
      serial_status: 'SERIAL_OFFICIALLY_VERIFIED',
      owner_declared_year: 2019,
      verified_build_year: 2018,
      nickname: 'Pro Zaag',
      usage_intensity: 'PRO',
      operating_hours: 48.5,
      photos: []
    },
    maintenance: {
      last_service_date: '2026-12-01',
      events: [
        { id: 'ev_2', date: '2026-12-01', type: 'GENERAL_SERVICE', label: 'Grote beurt met carbrateur afstelling', cost_eur: 64.95, source: 'USER_PROVIDED' }
      ],
      reminders: [
        { id: 'rem_2', due_date: '2027-01-15', type: 'AIR_FILTER', label: 'Luchtfilter controleren', completed: false }
      ],
      notes: []
    },
    repairs: [
      { id: 'rep_1', date: '2026-12-10', status: 'OPEN', symptom_title: 'Koud starten moeilijk' }
    ]
  },
  {
    schema_version: 2,
    dossier_id: 'dos_capture_hsa45',
    id: 'dos_capture_hsa45',
    created_at: '2026-06-01T10:00:00.000Z',
    updated_at: '2026-06-01T10:00:00.000Z',
    identity: {
      model_slug: 'hsa-45',
      model_name: 'HSA 45',
      category: 'Accu-kettingzagen',
      identity_status: 'USER_CONFIRMED_MODEL',
      identity_source: 'USER_CONFIRMED'
    },
    machine: {
      serial_number: null,
      serial_status: 'SERIAL_UNVERIFIED',
      owner_declared_year: 2022,
      nickname: 'Accuheggenschaar',
      photos: []
    },
    maintenance: { last_service_date: null, events: [], reminders: [], notes: [] },
    repairs: []
  }
];

async function preparePage(browser, viewport, seed) {
  const context = await browser.newContext({ viewport, locale: 'nl-NL' });
  await context.addInitScript((data) => {
    window.localStorage.setItem('stihl_cookie_consent', 'denied');
    if (data && data.length) {
      window.localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
    }
  }, seed);
  const page = await context.newPage();
  return { context, page };
}

async function settle(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForSelector('#machinegarage-overview-body');
  await page.waitForTimeout(2200);
}

const browser = await chromium.launch({ headless: true });
try {
  {
    const { context, page } = await preparePage(browser, { width: 1440, height: 1000 }, []);
    await page.goto(`${BASE_URL}/stihl-paspoort/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'nl-desktop-empty-garage.png'), fullPage: true });
    await context.close();
  }
  {
    const { context, page } = await preparePage(browser, { width: 1440, height: 1000 }, oneMachine);
    await page.goto(`${BASE_URL}/stihl-paspoort/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'nl-desktop-one-machine.png'), fullPage: true });
    await context.close();
  }
  {
    const { context, page } = await preparePage(browser, { width: 1440, height: 1000 }, multiMachines);
    await page.goto(`${BASE_URL}/stihl-paspoort/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'nl-desktop-multiple-machines.png'), fullPage: true });
    await context.close();
  }
  {
    const { context, page } = await preparePage(browser, { width: 390, height: 844 }, multiMachines);
    await page.goto(`${BASE_URL}/stihl-paspoort/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'nl-mobile-390-multiple-machines.png'), fullPage: true });
    await context.close();
  }
  {
    const { context, page } = await preparePage(browser, { width: 360, height: 780 }, oneMachine);
    await page.goto(`${BASE_URL}/stihl-paspoort/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'nl-mobile-360-one-machine.png'), fullPage: true });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-DE' });
    await context.addInitScript((data) => {
      window.localStorage.setItem('stihl_cookie_consent', 'denied');
      window.localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
    }, multiMachines);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/de/meine-maschinen/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'de-desktop-multiple-machines.png'), fullPage: true });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE' });
    await context.addInitScript((data) => {
      window.localStorage.setItem('stihl_cookie_consent', 'denied');
      window.localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
    }, multiMachines);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/de/meine-maschinen/`);
    await settle(page);
    await page.screenshot({ path: path.join(OUT_DIR, 'de-mobile-390-multiple-machines.png'), fullPage: true });
    await context.close();
  }
  console.log('Phase 136 screenshots written to', OUT_DIR);
} finally {
  await browser.close();
}
