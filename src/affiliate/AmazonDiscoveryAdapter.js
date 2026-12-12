import { AmazonCreatorsClient } from './AmazonCreatorsClient.js';
import { createAmazonCreatorsTransport } from './AmazonCreatorsTransport.js';

const RESOURCES = ['itemInfo.title', 'itemInfo.byLineInfo', 'itemInfo.externalIds', 'itemInfo.productInfo'];
const TAGS = { 'amazon.nl': 'AMAZON_CREATORS_PARTNER_TAG_NL', 'amazon.de': 'AMAZON_CREATORS_PARTNER_TAG_DE' };

export class AmazonDiscoveryAdapter {
  constructor({ env = process.env, transportFactory = createAmazonCreatorsTransport } = {}) {
    this.env = env;
    this.transportFactory = transportFactory;
    this.clients = new Map();
  }

  availability(marketplace) {
    const tag = TAGS[marketplace];
    if (!tag) throw new Error('UNSUPPORTED_MARKETPLACE');
    const keys = ['AMAZON_CREATORS_CLIENT_ID', 'AMAZON_CREATORS_CLIENT_SECRET', 'AMAZON_CREATORS_CREDENTIAL_VERSION', tag];
    const missing = keys.filter(key => !this.env[key] || (key === 'AMAZON_CREATORS_CREDENTIAL_VERSION' && this.env[key] !== '3.2'));
    return { available: missing.length === 0, missing };
  }

  async search({ marketplace, keywords, client }) {
    if (typeof keywords !== 'string' || !keywords.trim() || keywords.length > 200) throw new Error('INVALID_KEYWORDS');
    const { available } = this.availability(marketplace);
    if (!available && !client) return { status: 'SOURCE_UNAVAILABLE', items: [] };
    if (!client && !this.clients.has(marketplace)) this.clients.set(marketplace, new AmazonCreatorsClient({
      enabled: true,
      transport: this.transportFactory({ enabled: true, credentialVersion: this.env.AMAZON_CREATORS_CREDENTIAL_VERSION,
        clientId: this.env.AMAZON_CREATORS_CLIENT_ID, clientSecret: this.env.AMAZON_CREATORS_CLIENT_SECRET,
        marketplace, partnerTag: this.env[TAGS[marketplace]] }),
      marketplace, partnerTag: this.env[TAGS[marketplace]], perSecond: 1, daily: 5
    }));
    const configured = client || this.clients.get(marketplace);
    const result = await configured.searchItems({ keywords, resources: RESOURCES });
    const items = result?.searchResult?.items;
    if (!Array.isArray(items) || items.length > 10 || items.some(item => !/^[A-Z0-9]{10}$/.test(item?.asin || ''))) throw new Error('INVALID_CREATORS_RESPONSE');
    return { status: 'CANDIDATES_UNVERIFIED', items: items.map(item => ({
      asin: item.asin,
      marketplace,
      title: item.itemInfo?.title?.displayValue || '',
      brand: item.itemInfo?.byLineInfo?.brand?.displayValue || null,
      product_info: item.itemInfo?.productInfo || null,
      source: 'AMAZON_CREATORS_API'
    })) };
  }
}
