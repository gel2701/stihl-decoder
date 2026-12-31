/**
 * Affiliate Offer Resolver for STIHLDecoder.nl
 * Phase 54A — Multi-Provider Orchestration & Decoupled Commercial Offers
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { AmazonAffiliateProvider, AMAZON_MATCH_TYPES } from './AmazonAffiliateProvider.js';
import { EbayAffiliateProvider } from './EbayAffiliateProvider.js';
import { BolAffiliateProvider } from './BolAffiliateProvider.js';
import { loadEbayCachedOffers } from './EbayOfferStore.js';
import { getEbayOfferStorePath } from './AffiliateStoragePaths.js';
import { VerifiedOfferRegistry, defaultVerifiedOfferRegistry } from './VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultOverridesPath = path.resolve(__dirname, '..', '..', 'data', 'affiliate', 'amazon_part_offers.json');

export class AffiliateOfferResolver {
  /**
   * @param {Object} [options]
   * @param {string} [options.overridesPath]
   * @param {string} [options.registryPath]
   * @param {Object} [options.verifiedRegistry]
   * @param {Map<string, Array<Object>>} [options.ebayCachedOffers] already-loaded eBay offers
   * @param {string} [options.ebayStorePath] canonical eBay offer store path
   */
  constructor(options = {}) {
    this.overridesPath = options.overridesPath || defaultOverridesPath;
    this.registryPath = options.registryPath || null;
    this.ebayStorePath = options.ebayStorePath || getEbayOfferStorePath();
    this.hasExplicitEbayCache = Boolean(options.ebayCachedOffers);
    this.lastEbayStoreStatAt = Date.now();
    this.ebayStoreMtimeMs = this.readFileMtimeMs(this.ebayStorePath);
    this.verifiedRegistry = options.verifiedRegistry || defaultVerifiedOfferRegistry;
    this.providers = new Map();
    this.manualOverridesMap = new Map();
    this.loaded = false;

    // Initialize default Amazon provider with attached VerifiedOfferRegistry (Phase 59D)
    this.amazonProvider = new AmazonAffiliateProvider({
      verifiedRegistry: this.verifiedRegistry
    });
    this.registerProvider(this.amazonProvider);
    if (process.env.EBAY_ENABLED === 'true') {
      // Phase 80: read the adjudicated offer store so ACTIVE eBay offers reach
      // the public chain without re-running a weaker product match.
      const cachedOffers = options.ebayCachedOffers || loadEbayCachedOffers(this.ebayStorePath);
      const ebayProvider = new EbayAffiliateProvider({ cachedOffers });
      if (ebayProvider.isEnabled()) {
        this.ebayProvider = ebayProvider;
        this.registerProvider(ebayProvider);
      }
    }
    if (options.bolProvider !== null) {
      this.bolProvider = options.bolProvider || new BolAffiliateProvider({ storePath: options.bolStorePath });
      if (this.bolProvider && this.bolProvider.isEnabled()) {
        this.registerProvider(this.bolProvider);
      }
    }
  }

  readFileMtimeMs(filePath) {
    try {
      return filePath ? fs.statSync(filePath).mtimeMs : null;
    } catch {
      return null;
    }
  }

  /**
   * Sets or attaches a custom VerifiedOfferRegistry.
   * @param {Object} registry
   */
  setVerifiedRegistry(registry) {
    this.verifiedRegistry = registry;
    if (this.amazonProvider) {
      this.amazonProvider.setVerifiedRegistry(registry);
    }
  }

  /**
   * Reloads the eBay offer cache from the store.
   *
   * The provider holds an in-memory snapshot that is loaded when this resolver
   * is constructed (module import). A boot-time reconciliation writes offers to
   * the store after that import, so without this the process keeps serving the
   * offers that existed before the publication until the next restart.
   *
   * @param {Object} [options]
   * @param {string} [options.ebayStorePath]
   * @param {Map<string, Array<Object>>} [options.cachedOffers]
   * @returns {boolean} whether an eBay offer snapshot is now loaded
   */
  refreshEbayOffers(options = {}) {
    if (process.env.EBAY_ENABLED !== 'true') return false;
    const cachedOffers = options.cachedOffers
      || loadEbayCachedOffers(options.ebayStorePath || this.ebayStorePath);
    if (!this.ebayProvider) {
      const ebayProvider = new EbayAffiliateProvider({ cachedOffers });
      if (!ebayProvider.isEnabled()) return false;
      this.ebayProvider = ebayProvider;
      this.registerProvider(ebayProvider);
      return cachedOffers.size > 0;
    }
    this.ebayProvider.cachedOffers = cachedOffers;
    return cachedOffers.size > 0;
  }

  /**
   * Registers a provider.
   * @param {import('./AffiliateProvider.js').AffiliateProvider} provider
   */
  registerProvider(provider) {
    if (provider && typeof provider.getName === 'function') {
      this.providers.set(provider.getName(), provider);
    }
  }

  /**
   * Loads manual ASIN overrides from JSON.
   */
  loadManualOverrides() {
    this.manualOverridesMap.clear();
    try {
      if (fs.existsSync(this.overridesPath)) {
        const raw = fs.readFileSync(this.overridesPath, 'utf8');
        const doc = JSON.parse(raw);
        if (Array.isArray(doc.offers)) {
          for (const item of doc.offers) {
            if (item && item.part_number) {
              const normKey = PartNormalizer.normalizePartNumber(item.part_number);
              if (normKey) {
                this.manualOverridesMap.set(normKey, item);
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn(`[AffiliateOfferResolver] Warning loading manual overrides: ${err.message}`);
    }

    if (this.amazonProvider) {
      this.amazonProvider.setManualOverrides(this.manualOverridesMap);
    }

    // Automatically load VerifiedOfferRegistry from file if available (Phase 59D.1)
    if (this.verifiedRegistry && typeof this.verifiedRegistry.loadFromFile === 'function') {
      const regPath = this.registryPath || this.verifiedRegistry.registryPath;
      if (regPath && fs.existsSync(regPath)) {
        this.verifiedRegistry.loadFromFile(regPath);
      }
    }

    this.loaded = true;
  }

  /**
   * Ensures manual overrides are loaded.
   */
  ensureLoaded() {
    if (!this.loaded) {
      this.loadManualOverrides();
    }
    this.ensureFreshEbayOffers();
  }

  ensureFreshEbayOffers() {
    if (this.hasExplicitEbayCache || process.env.EBAY_ENABLED !== 'true') return;
    const now = Date.now();
    if ((now - this.lastEbayStoreStatAt) < 15000) return;
    this.lastEbayStoreStatAt = now;
    const currentMtime = this.readFileMtimeMs(this.ebayStorePath);
    if (currentMtime !== null && currentMtime !== this.ebayStoreMtimeMs) {
      this.refreshEbayOffers();
      this.ebayStoreMtimeMs = currentMtime;
    }
  }

  /**
   * Reloads overrides (useful for testing or cache refresh).
   */
  reloadManualOverrides() {
    this.loaded = false;
    this.loadManualOverrides();
  }

  /**
   * Checks if global affiliate flag allows offers.
   * @returns {boolean}
   */
  isGlobalAffiliateEnabled() {
    if (process.env.AFFILIATE_ENABLED === 'false' || process.env.AFFILIATE_ENABLED === '0') {
      return false;
    }
    return true;
  }

  /**
   * Resolves commercial offers for a specific part number across all enabled providers.
   * Decoupled from canonical part database.
   *
   * @param {Object} params
   * @param {string} params.partNumber
   * @param {string} [params.partName]
   * @param {string} [params.model]
   * @param {string} [params.configuration]
   * @returns {Array<Object>} Prioritized commercial offers
   */
  resolveOffers(params = {}) {
    if (!this.isGlobalAffiliateEnabled()) {
      return [];
    }

    const rawPartNumber = params.partNumber;
    const canonicalPartNumber = PartNormalizer.normalizePartNumber(rawPartNumber);
    if (!canonicalPartNumber) {
      return [];
    }

    this.ensureLoaded();

    const resolvedParams = {
      ...params,
      canonicalPartNumber
    };

    const allOffers = [];

    for (const provider of this.providers.values()) {
      try {
        if (provider.isEnabled()) {
          const offers = provider.getOffers(resolvedParams);
          if (Array.isArray(offers)) {
            allOffers.push(...offers);
          } else if (offers && typeof offers.then === 'function') {
            console.warn(`[AffiliateOfferResolver] Provider "${provider.getName()}" returned a Promise to synchronous resolveOffers; use resolveOffersAsync for asynchronous providers.`);
          }
        }
      } catch (err) {
        console.warn(`[AffiliateOfferResolver] Error resolving offers from ${provider.getName()}: ${err.message}`);
      }
    }

    this.sortOffers(allOffers);
    return allOffers;
  }

  /**
   * Asynchronously resolves commercial offers across all enabled providers,
   * awaiting any provider that returns a Promise as well as synchronous providers.
   *
   * @param {Object} params
   * @param {string} params.partNumber
   * @param {string} [params.partName]
   * @param {string} [params.model]
   * @param {string} [params.configuration]
   * @returns {Promise<Array<Object>>} Prioritized commercial offers
   */
  async resolveOffersAsync(params = {}) {
    if (!this.isGlobalAffiliateEnabled()) {
      return [];
    }

    const rawPartNumber = params.partNumber;
    const canonicalPartNumber = PartNormalizer.normalizePartNumber(rawPartNumber);
    if (!canonicalPartNumber) {
      return [];
    }

    this.ensureLoaded();

    const resolvedParams = {
      ...params,
      canonicalPartNumber
    };

    const allOffers = [];

    for (const provider of this.providers.values()) {
      try {
        if (provider.isEnabled()) {
          const rawOffers = provider.getOffers(resolvedParams);
          const offers = (rawOffers && typeof rawOffers.then === 'function')
            ? await rawOffers
            : rawOffers;
          if (Array.isArray(offers)) {
            allOffers.push(...offers);
          }
        }
      } catch (err) {
        console.warn(`[AffiliateOfferResolver] Error resolving async offers from ${provider.getName()}: ${err.message}`);
      }
    }

    this.sortOffers(allOffers);
    return allOffers;
  }

  /**
   * Sorts offers with highest confidence / verified exact matches first.
   * @param {Array<Object>} offers
   */
  sortOffers(offers) {
    offers.sort((a, b) => {
      const priority = (offer) => {
        if (offer.match_type === AMAZON_MATCH_TYPES.MANUAL_ASIN || offer.confidence === 'HIGH') return 1;
        if (offer.match_type === AMAZON_MATCH_TYPES.SEARCH_LINK) return 2;
        return 3;
      };
      return priority(a) - priority(b);
    });
  }

  /**
   * Static helper for single-call resolution.
   */
  static resolveOffers(params = {}) {
    return defaultResolverInstance.resolveOffers(params);
  }

  /**
   * Static helper for single-call async resolution.
   */
  static async resolveOffersAsync(params = {}) {
    return defaultResolverInstance.resolveOffersAsync(params);
  }

  /**
   * Static helper: reload the shared resolver's eBay offers after a publication.
   */
  /**
   * Phase 113 — reload the shared Amazon registry after the continuous engine
   * added an ACTIVE offer to the persistent overlay. Without this the running
   * web process would keep serving its first registry snapshot until a restart.
   *
   * @returns {boolean} true when the shared resolver was refreshed
   */
  static refreshDefaultAmazonRegistry() {
    if (!defaultResolverInstance?.verifiedRegistry || typeof defaultResolverInstance.loadManualOverrides !== 'function') return false;
    defaultResolverInstance.loaded = false;
    defaultResolverInstance.loadManualOverrides();
    return true;
  }

  static refreshDefaultEbayOffers(options = {}) {
    return defaultResolverInstance.refreshEbayOffers(options);
  }
}

export const defaultResolverInstance = new AffiliateOfferResolver();
