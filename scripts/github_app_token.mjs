#!/usr/bin/env node
/**
 * scripts/github_app_token.mjs
 *
 * Wave 8O — Resilient GitHub App installation token generator scoped strictly to
 * one repository. Normalizes GitHub's default PKCS#1 (`BEGIN RSA PRIVATE KEY`)
 * or PKCS#8 (`BEGIN PRIVATE KEY`) PEM secrets (including escaped `\n`, CRLF,
 * or single-line base64-wrapped PEMs) so Node 20/24 never fail with
 * `DOMException: Invalid keyData`.
 *
 * Never prints private keys or tokens unmasked (emits `::add-mask::` before
 * writing to `GITHUB_OUTPUT`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';

/**
 * Normalizes a GitHub App PEM string into PKCS#8 PEM format without logging any
 * secret bytes. Throws a sanitized diagnostic code if the secret is malformed.
 *
 * @param {string} rawKey
 * @returns {{ pkcs8Pem: string, detectedFormat: string }}
 */
export function normalizeGitHubAppPrivateKey(rawKey) {
  let text = String(rawKey || '').trim();
  if (!text) {
    throw new Error('EMPTY_PRIVATE_KEY_SECRET');
  }

  // Strip surrounding quotes if pasted with quotes
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }

  // Convert literal `\n` / `\r\n` sequences and normalize line endings
  text = text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();

  // Support base64-encoded PEM blobs if the user base64-encoded the .pem file
  if (!text.includes('-----BEGIN') && /^[A-Za-z0-9+/=\s]+$/.test(text) && text.length > 200) {
    try {
      const decoded = Buffer.from(text.replace(/\s+/g, ''), 'base64').toString('utf8').trim();
      if (decoded.includes('-----BEGIN')) {
        text = decoded.replace(/\r\n/g, '\n').trim();
      }
    } catch {
      // fall through to validation error below
    }
  }

  // Re-wrap single-line PEM headers/footers if newlines were stripped when pasting
  const headerMatch = text.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
  if (!headerMatch) {
    throw new Error(`MISSING_PEM_HEADERS (length=${text.length})`);
  }

  const label = headerMatch[1];
  const bodyClean = headerMatch[2].replace(/\s+/g, '');
  const chunked = bodyClean.match(/.{1,64}/g)?.join('\n') || '';
  const reconstructed = `-----BEGIN ${label}-----\n${chunked}\n-----END ${label}-----\n`;

  try {
    const keyObj = crypto.createPrivateKey({ key: reconstructed, format: 'pem' });
    const pkcs8Pem = keyObj.export({ type: 'pkcs8', format: 'pem' });
    return {
      pkcs8Pem: typeof pkcs8Pem === 'string' ? pkcs8Pem : pkcs8Pem.toString('utf8'),
      detectedFormat: label
    };
  } catch (err) {
    throw new Error(`UNPARSEABLE_PRIVATE_KEY (${label}): ${err.code || 'CRYPTO_ERR'}`);
  }
}

/**
 * Signs a short-lived RS256 GitHub App JWT.
 */
export function buildGitHubAppJwt(appId, pkcs8Pem, nowSec = Math.floor(Date.now() / 1000)) {
  const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = b64url({ alg: 'RS256', typ: 'JWT' });
  const payload = b64url({ iat: nowSec - 60, exp: nowSec + 540, iss: String(appId).trim() });
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), pkcs8Pem).toString('base64url');
  return `${signingInput}.${sig}`;
}

async function main() {
  const appId = String(process.env.AUTONOMOUS_APP_ID || '').trim();
  const privateKeyRaw = process.env.AUTONOMOUS_APP_PRIVATE_KEY || '';
  const fullRepo = String(process.env.GITHUB_REPOSITORY || '').trim();
  const [owner, repoName] = fullRepo.split('/');

  if (!appId || !privateKeyRaw || !owner || !repoName) {
    console.error('Missing required env: AUTONOMOUS_APP_ID, AUTONOMOUS_APP_PRIVATE_KEY, GITHUB_REPOSITORY');
    process.exit(2);
  }

  const { pkcs8Pem, detectedFormat } = normalizeGitHubAppPrivateKey(privateKeyRaw);
  console.log(`GitHub App private key parsed (${detectedFormat} -> PKCS#8).`);

  const jwt = buildGitHubAppJwt(appId, pkcs8Pem);
  const headers = {
    Authorization: `Bearer ${jwt}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'stihldecoder-autonomous-release',
    'X-GitHub-Api-Version': '2022-11-28'
  };

  // Look up installation strictly for the target repository
  const instRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/installation`, { headers });
  if (!instRes.ok) {
    const errText = await instRes.text();
    console.error(`Failed to resolve App installation for ${owner}/${repoName}: HTTP ${instRes.status} ${errText.slice(0, 300)}`);
    process.exit(1);
  }
  const inst = await instRes.json();

  const tokRes = await fetch(`https://api.github.com/app/installations/${inst.id}/access_tokens`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repositories: [repoName] })
  });
  if (!tokRes.ok) {
    const errText = await tokRes.text();
    console.error(`Failed to mint scoped installation token: HTTP ${tokRes.status} ${errText.slice(0, 300)}`);
    process.exit(1);
  }
  const tokData = await tokRes.json();
  if (!tokData?.token) {
    console.error('Installation token response missing token field');
    process.exit(1);
  }

  // Mask token immediately in GitHub Actions logs before writing output
  console.log(`::add-mask::${tokData.token}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `token=${tokData.token}\n`);
  }
  console.log(`Scoped GitHub App token generated for ${owner}/${repoName} (permissions: ${JSON.stringify(tokData.permissions || {})}).`);
}

const isCli = process.argv[1] && process.argv[1].endsWith('github_app_token.mjs');
if (isCli) {
  main().catch((err) => {
    console.error(`GitHub App auth error: ${err.message}`);
    process.exit(1);
  });
}
