/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  canUseCloudOsForDbTier,
  DB_CLOUD_OS_REQUIRED_TIER,
  DB_CONCURRENT_VM_LIMITS,
  DB_MIN_CLOUD_BOOT_MINUTES,
  DB_VM_TOKEN_BURN_RATES,
  getCloudAppByIdFromDb,
  getCloudDeviceByIdFromDb,
  getCurrentMonthEstimatedCloudSpendUsd,
  getGlobalActiveCloudVmCount,
  getInfraBudgetConfigFromEnv,
  getWalletAndLedger,
  listCloudDevicesForUserFromDb,
  normalizeDbPlanTier,
  recordSecurityAuditEvent,
  upsertCloudDeviceInDb,
  type DbCloudDeviceSession,
  type DbCloudOsType,
} from './db.ts';
import { runCloudVmComputeMeteringCycle } from './workerQueue.ts';

const execFileAsync = promisify(execFile);

export class CloudVmProvisionError extends Error {
  statusCode: number;
  code: string;
  requiredTier?: string;
  requiredTokens?: number;
  currentTokens?: number;

  constructor(
    message: string,
    statusCode: number = 402,
    code: string = 'CLOUD_VM_LOCKED',
    extra?: { requiredTier?: string; requiredTokens?: number; currentTokens?: number }
  ) {
    super(message);
    this.name = 'CloudVmProvisionError';
    this.statusCode = statusCode;
    this.code = code;
    this.requiredTier = extra?.requiredTier;
    this.requiredTokens = extra?.requiredTokens;
    this.currentTokens = extra?.currentTokens;
  }
}

export function resolveProviderForOs(osType: DbCloudOsType): string {
  if (osType === 'android') {
    return (process.env.CLOUD_ANDROID_PROVIDER || 'mock_local').trim().toLowerCase();
  }
  if (osType === 'linux') {
    return (process.env.CLOUD_LINUX_PROVIDER || 'mock_local').trim().toLowerCase();
  }
  if (osType === 'windows') {
    return (process.env.CLOUD_WINDOWS_PROVIDER || 'mock_local').trim().toLowerCase();
  }
  return (process.env.CLOUD_IOS_PROVIDER || 'mock_local').trim().toLowerCase();
}

export function getResolutionForOs(osType: DbCloudOsType): string {
  if (osType === 'android') return '1080x2400';
  if (osType === 'ios') return '1179x2556';
  return '1280x800';
}

export async function assertInfraCapacityAvailable(osType: DbCloudOsType): Promise<{
  activeGlobalVms: number;
  maxGlobalActiveVms: number;
  currentMonthEstimatedSpendUsd: number;
  maxMonthlyCloudSpendUsd: number;
  projectedReserveCostUsd: number;
}> {
  const config = getInfraBudgetConfigFromEnv();
  const [activeGlobalVms, currentMonthEstimatedSpendUsd] = await Promise.all([
    getGlobalActiveCloudVmCount(),
    getCurrentMonthEstimatedCloudSpendUsd(),
  ]);

  const estimatedPerMinUsd = config.estimatedCostPerMinuteUsd[osType] ?? 0;
  const projectedReserveCostUsd = Number((estimatedPerMinUsd * DB_MIN_CLOUD_BOOT_MINUTES).toFixed(6));

  if (activeGlobalVms >= config.maxGlobalActiveVms) {
    void recordSecurityAuditEvent({
      severity: 'warn',
      eventType: 'INFRA_CIRCUIT_BREAKER_TRIPPED',
      details: `Global active VM ceiling reached (${activeGlobalVms}/${config.maxGlobalActiveVms}) while requesting ${osType.toUpperCase()} VM.`,
    });
    throw new CloudVmProvisionError(
      'Cloud nodes are currently at full capacity. Please try again shortly—no tokens were deducted.',
      503,
      'INFRA_CAPACITY_LIMIT_REACHED'
    );
  }

  if (currentMonthEstimatedSpendUsd + projectedReserveCostUsd > config.maxMonthlyCloudSpendUsd) {
    void recordSecurityAuditEvent({
      severity: 'warn',
      eventType: 'INFRA_CIRCUIT_BREAKER_TRIPPED',
      details: `Monthly cloud spend ceiling reached ($${currentMonthEstimatedSpendUsd.toFixed(4)} + $${projectedReserveCostUsd.toFixed(4)} > $${config.maxMonthlyCloudSpendUsd}) for ${osType.toUpperCase()} VM.`,
    });
    throw new CloudVmProvisionError(
      'Cloud nodes are currently at full capacity. Please try again shortly—no tokens were deducted.',
      503,
      'INFRA_MONTHLY_BUDGET_REACHED'
    );
  }

  return {
    activeGlobalVms,
    maxGlobalActiveVms: config.maxGlobalActiveVms,
    currentMonthEstimatedSpendUsd,
    maxMonthlyCloudSpendUsd: config.maxMonthlyCloudSpendUsd,
    projectedReserveCostUsd,
  };
}

export async function bootCloudDevice(input: {
  userId: string;
  osType: DbCloudOsType;
}): Promise<{
  device: DbCloudDeviceSession;
  appTokenBalanceRemaining: number;
  concurrentRunning: number;
  concurrentLimit: number;
}> {
  const { userId, osType } = input;
  const { wallet } = await getWalletAndLedger(userId);
  const tier = normalizeDbPlanTier(wallet.planTier);

  if (tier === 'free' || !canUseCloudOsForDbTier(tier, osType)) {
    const reqTier = DB_CLOUD_OS_REQUIRED_TIER[osType];
    const reqLabel =
      reqTier === 'enterprise' ? '$150 Enterprise' : reqTier === 'business' ? '$55 Business' : '$15 Pro';
    throw new CloudVmProvisionError(
      `${osType.toUpperCase()} Cloud VM requires the ${reqLabel} tier or higher. Free accounts remain on the Browser Simulated Phone.`,
      402,
      'CLOUD_OS_TIER_LOCKED',
      { requiredTier: reqTier }
    );
  }

  const ratePerMin = DB_VM_TOKEN_BURN_RATES[osType];
  const minTokensNeeded = ratePerMin * DB_MIN_CLOUD_BOOT_MINUTES;
  const currentTokens = Math.max(0, Number(wallet.appTokenBalance) || 0);
  if (currentTokens < minTokensNeeded) {
    throw new CloudVmProvisionError(
      `Insufficient Tokens to boot ${osType.toUpperCase()} VM. Need at least ${minTokensNeeded.toLocaleString()} tokens (${DB_MIN_CLOUD_BOOT_MINUTES} min @ ${ratePerMin.toLocaleString()} tok/min); balance is ${currentTokens.toLocaleString()}. Top up 15M rollover tokens for $12 to continue.`,
      402,
      'INSUFFICIENT_TOKENS',
      { requiredTokens: minTokensNeeded, currentTokens }
    );
  }

  const userDevices = listCloudDevicesForUserFromDb(userId);
  const runningDevices = userDevices.filter((d) => d.status === 'running' || d.status === 'provisioning');
  const concurrentLimit = DB_CONCURRENT_VM_LIMITS[tier];

  // Reuse an existing active session of same OS if already running
  const existingRunningSameOs = runningDevices.find((d) => d.osType === osType);
  if (existingRunningSameOs) {
    const now = new Date().toISOString();
    const updated = await upsertCloudDeviceInDb({
      ...existingRunningSameOs,
      status: 'running',
      lastActivityAt: now,
      updatedAt: now,
    });
    return {
      device: updated,
      appTokenBalanceRemaining: currentTokens,
      concurrentRunning: runningDevices.length,
      concurrentLimit,
    };
  }

  if (runningDevices.length >= concurrentLimit) {
    throw new CloudVmProvisionError(
      `Concurrent VM limit reached (${runningDevices.length}/${concurrentLimit} active on ${tier.toUpperCase()} tier). Hibernate or stop a VM, or upgrade your plan.`,
      402,
      'CONCURRENT_VM_LIMIT_REACHED'
    );
  }

  // Global Infrastructure Spend & Capacity Circuit-Breaker (runs before provisioning; zero credits deducted on reject)
  await assertInfraCapacityAvailable(osType);

  const provider = resolveProviderForOs(osType);
  const deviceId = `vm_${osType}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  // Optional real container/provider dispatch hooks when live infrastructure env vars are configured
  let streamUrl: string | undefined;
  if (osType === 'android' && provider === 'redroid') {
    const host = (process.env.REDROID_ADB_HOST || '127.0.0.1:5555').trim();
    await execFileAsync('adb', ['connect', host], { timeout: 4000 }).catch(() => {});
    streamUrl = `adb://${host}`;
  } else if (osType === 'linux' && (provider === 'kasm' || provider === 'neko')) {
    const kasmUrl = (process.env.KASM_API_URL || '').trim();
    if (kasmUrl) streamUrl = `${kasmUrl.replace(/\/+$/, '')}/#/session/${deviceId}`;
  } else if (osType === 'windows' && provider === 'dockur') {
    const dockurHost = (process.env.DOCKUR_HOST || '').trim();
    if (dockurHost) streamUrl = `http://${dockurHost}:8006`;
  } else if (osType === 'ios' && (provider === 'corellium' || provider === 'browserstack')) {
    const domain = (process.env.CORELLIUM_API_DOMAIN || '').trim();
    if (domain) streamUrl = `${domain.replace(/\/+$/, '')}/devices/${deviceId}`;
  }

  const session: DbCloudDeviceSession = {
    id: deviceId,
    userId,
    osType,
    provider,
    status: 'running',
    tokenRatePerMin: ratePerMin,
    tokensConsumed: 0,
    installedCloudAppIds: [],
    resolution: getResolutionForOs(osType),
    streamUrl,
    lastActivityAt: now,
    lastBilledAt: now,
    createdAt: now,
    updatedAt: now,
  };

  await upsertCloudDeviceInDb(session);

  return {
    device: session,
    appTokenBalanceRemaining: currentTokens,
    concurrentRunning: runningDevices.length + 1,
    concurrentLimit,
  };
}

export async function sendCloudDeviceInput(input: {
  deviceId: string;
  userId: string;
  type: string;
  x?: number;
  y?: number;
  text?: string;
}): Promise<DbCloudDeviceSession> {
  const dev = getCloudDeviceByIdFromDb(input.deviceId);
  if (!dev) {
    throw new CloudVmProvisionError('Cloud device session not found.', 404, 'CLOUD_VM_NOT_FOUND');
  }
  if (dev.userId !== input.userId) {
    throw new CloudVmProvisionError('Forbidden: you do not own this cloud VM.', 403, 'CLOUD_VM_FORBIDDEN');
  }
  if (dev.status !== 'running') {
    throw new CloudVmProvisionError(
      `Cloud device is currently ${dev.status}. Boot the VM before sending input.`,
      409,
      'CLOUD_VM_NOT_RUNNING'
    );
  }

  const now = new Date().toISOString();
  if (dev.osType === 'android' && dev.provider === 'redroid') {
    const host = (process.env.REDROID_ADB_HOST || '127.0.0.1:5555').trim();
    if (input.type === 'tap' && typeof input.x === 'number' && typeof input.y === 'number') {
      await execFileAsync('adb', ['-s', host, 'shell', 'input', 'tap', String(Math.round(input.x)), String(Math.round(input.y))], { timeout: 3000 }).catch(() => {});
    }
  }

  return upsertCloudDeviceInDb({
    ...dev,
    lastActivityAt: now,
    updatedAt: now,
  });
}

export async function hibernateCloudDevice(deviceId: string, userId: string): Promise<DbCloudDeviceSession> {
  const dev = getCloudDeviceByIdFromDb(deviceId);
  if (!dev) {
    throw new CloudVmProvisionError('Cloud device session not found.', 404, 'CLOUD_VM_NOT_FOUND');
  }
  if (dev.userId !== userId) {
    throw new CloudVmProvisionError('Forbidden: you do not own this cloud VM.', 403, 'CLOUD_VM_FORBIDDEN');
  }
  const now = new Date().toISOString();
  return upsertCloudDeviceInDb({
    ...dev,
    status: 'hibernated',
    updatedAt: now,
  });
}

export async function stopCloudDevice(deviceId: string, userId: string): Promise<DbCloudDeviceSession> {
  const dev = getCloudDeviceByIdFromDb(deviceId);
  if (!dev) {
    throw new CloudVmProvisionError('Cloud device session not found.', 404, 'CLOUD_VM_NOT_FOUND');
  }
  if (dev.userId !== userId) {
    throw new CloudVmProvisionError('Forbidden: you do not own this cloud VM.', 403, 'CLOUD_VM_FORBIDDEN');
  }
  const now = new Date().toISOString();
  return upsertCloudDeviceInDb({
    ...dev,
    status: 'stopped',
    updatedAt: now,
  });
}

export async function installCloudAppOnDevice(input: {
  deviceId: string;
  userId: string;
  cloudAppId: string;
}): Promise<{ device: DbCloudDeviceSession; appName: string; message: string }> {
  const dev = getCloudDeviceByIdFromDb(input.deviceId);
  if (!dev) {
    throw new CloudVmProvisionError('Cloud device session not found.', 404, 'CLOUD_VM_NOT_FOUND');
  }
  if (dev.userId !== input.userId) {
    throw new CloudVmProvisionError('Forbidden: you do not own this cloud VM.', 403, 'CLOUD_VM_FORBIDDEN');
  }
  const app = getCloudAppByIdFromDb(input.cloudAppId);
  if (!app) {
    throw new CloudVmProvisionError('Cloud app binary not found in vault.', 404, 'CLOUD_APP_NOT_FOUND');
  }
  if (app.userId !== input.userId) {
    throw new CloudVmProvisionError('Forbidden: you do not own this cloud app.', 403, 'CLOUD_APP_FORBIDDEN');
  }
  if (app.osType !== dev.osType) {
    throw new CloudVmProvisionError(
      `Binary "${app.name}" (${app.osType.toUpperCase()}) cannot run on ${dev.osType.toUpperCase()} Cloud VM.`,
      400,
      'OS_MISMATCH'
    );
  }

  if (dev.osType === 'android' && dev.provider === 'redroid' && app.localPath) {
    const host = (process.env.REDROID_ADB_HOST || '127.0.0.1:5555').trim();
    await execFileAsync('adb', ['-s', host, 'install', '-r', app.localPath], { timeout: 15000 }).catch(() => {});
  }

  const now = new Date().toISOString();
  const nextApps = Array.from(new Set([...(dev.installedCloudAppIds || []), app.id]));
  const updated = await upsertCloudDeviceInDb({
    ...dev,
    installedCloudAppIds: nextApps,
    lastActivityAt: now,
    updatedAt: now,
  });

  return {
    device: updated,
    appName: app.name,
    message: `Installed "${app.name}" (${app.fileFormat}) onto ${dev.osType.toUpperCase()} Cloud VM (${dev.id}).`,
  };
}

function buildMinimalSolidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })();
  const crc32 = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      raw[px] = rgb[0];
      raw[px + 1] = rgb[1];
      raw[px + 2] = rgb[2];
    }
  }
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function getCloudDeviceScreenshot(
  deviceId: string,
  userId: string
): Promise<{ pngBuffer: Buffer; device: DbCloudDeviceSession }> {
  const dev = getCloudDeviceByIdFromDb(deviceId);
  if (!dev) {
    throw new CloudVmProvisionError('Cloud device session not found.', 404, 'CLOUD_VM_NOT_FOUND');
  }
  if (dev.userId !== userId) {
    throw new CloudVmProvisionError('Forbidden: you do not own this cloud VM.', 403, 'CLOUD_VM_FORBIDDEN');
  }

  const palette: Record<DbCloudOsType, [number, number, number]> = {
    android: [16, 62, 42],
    linux: [62, 32, 18],
    windows: [20, 44, 88],
    ios: [28, 28, 44],
  };
  const pngBuffer = buildMinimalSolidPng(320, 200, palette[dev.osType]);
  return { pngBuffer, device: dev };
}

export async function runCloudVmBillingTickOnce(): Promise<{
  checkedRunningCount: number;
  billedCount: number;
  hibernatedCount: number;
  stoppedZeroTokensCount: number;
  usageLogsRecorded: number;
}> {
  return runCloudVmComputeMeteringCycle();
}

let billingTickerHandle: NodeJS.Timeout | null = null;

export function startCloudVmBillingTicker(): void {
  if (billingTickerHandle) return;
  billingTickerHandle = setInterval(() => {
    void runCloudVmBillingTickOnce().catch(() => {});
  }, 60 * 1000);
  if (typeof billingTickerHandle.unref === 'function') {
    billingTickerHandle.unref();
  }
}
