/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';

export interface StandardWebhookVerifyInput {
  secret: string;
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  rawBody: string;
  nowSec?: number;
}

export function verifyStandardWebhookSignaturePayload(input: StandardWebhookVerifyInput): {
  ok: boolean;
  webhookId?: string;
  error?: string;
} {
  const secret = (input.secret || '').trim();
  if (!secret) {
    return { ok: false, error: 'POLAR_WEBHOOK_SECRET is not configured on the server.' };
  }

  const webhookId = (input.webhookId || '').trim();
  const webhookTs = (input.webhookTimestamp || '').trim();
  const webhookSig = (input.webhookSignature || '').trim();

  if (!webhookId || !webhookTs || !webhookSig) {
    return {
      ok: false,
      error: 'Missing required Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature).',
    };
  }

  const tsNum = Number(webhookTs);
  const nowSec = typeof input.nowSec === 'number' ? input.nowSec : Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
    return { ok: false, error: 'Webhook timestamp is outside the allowed 300-second replay window.' };
  }

  const signedPayload = `${webhookId}.${webhookTs}.${input.rawBody || '{}'}`;
  const keyBytes = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice(6), 'base64')
    : Buffer.from(secret, 'utf8');
  const expectedB64 = crypto.createHmac('sha256', keyBytes).update(signedPayload, 'utf8').digest('base64');

  const sigParts = webhookSig.split(/\s+/).filter(Boolean);
  const expectedBuf = Buffer.from(expectedB64, 'utf8');
  let matched = false;
  for (const part of sigParts) {
    const [ver, sigB64] = part.split(',', 2);
    if (ver !== 'v1' || !sigB64) continue;
    const providedBuf = Buffer.from(sigB64, 'utf8');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      matched = true;
      break;
    }
  }

  if (!matched) {
    return { ok: false, error: 'Invalid Polar Standard Webhook signature.' };
  }
  return { ok: true, webhookId };
}
