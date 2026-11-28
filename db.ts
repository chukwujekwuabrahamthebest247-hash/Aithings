/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_INITIAL_BALANCE = 0; // Zero welcome grant: new accounts start with 0 tokens
export const SERVER_TOKENS_PER_DOLLAR = 2_500_000; // $1.00 = 2,500,000 tokens
export const STANDARD_PACKAGE_DOLLARS = 15;
export const STANDARD_PACKAGE_TOKENS = 20_000_000;
export const APP_INSTALL_TOKEN_COST = 25_000;
export const PROMPT_PLANNING_TOKEN_COST = 5_000;
export const EXECUTION_STEP_TOKEN_COST = 1_500;
export const SERVER_REFERRAL_BONUS_TOKENS = 5_000_000;
export const REFERRAL_QUALIFYING_PURCHASE_USD = 15;
export const LOW_QUOTA_ALERT_THRESHOLD = 250_000;
export const MAX_FLEET_VIRTUAL_SLOTS = 250_000;
export const FREE_DAILY_WEBSITE_RUNS_LIMIT = 4;
export const FREE_WEBSITE_RUN_MAX_STEPS = 15;
export const FREE_DAILY_AD_RUNS_LIMIT = FREE_DAILY_WEBSITE_RUNS_LIMIT;
export const FREE_AD_RUN_MAX_STEPS = FREE_WEBSITE_RUN_MAX_STEPS;
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days absolute expiry
export const SESSION_IDLE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours idle timeout
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days rotating refresh token expiry
export const PENDING_2FA_TTL_MS = 5 * 60 * 1000; // 5 minutes pending 2FA challenge TTL
export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes password reset token TTL
export const IDEMPOTENCY_RECORD_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours idempotency cache TTL
export const LOGIN_LOCKOUT_MAX_ATTEMPTS = 5;
export const PROGRESSIVE_LOCKOUT_DURATIONS_MS = [
  5 * 60 * 1000, // Level 1: 5 minutes
  15 * 60 * 1000, // Level 2: 15 minutes
  60 * 60 * 1000, // Level 3: 1 hour
  24 * 60 * 60 * 1000, // Level 4+: 24 hours maximum (never permanent)
] as const;
export const LOGIN_LOCKOUT_WINDOW_MS = PROGRESSIVE_LOCKOUT_DURATIONS_MS[0];

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface DbUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  referralCode: string;
  referredBy?: string;
  emailVerified?: boolean;
  createdAt: string;
  twoFactorEnabled?: boolean;
  twoFactorSecret?: string;
  twoFactorBackupCodes?: string[];
  pendingTwoFactorSecret?: string;
  pendingTwoFactorBackupCodes?: string[];
  failedAttempts?: number;
  lockoutLevel?: number;
  lockedUntil?: string;
  lastFailedAt?: string;
}

export type PublicDbUser = Omit<
  DbUser,
  | 'passwordHash'
  | 'salt'
  | 'twoFactorSecret'
  | 'twoFactorBackupCodes'
  | 'pendingTwoFactorSecret'
  | 'pendingTwoFactorBackupCodes'
  | 'failedAttempts'
  | 'lockoutLevel'
  | 'lockedUntil'
  | 'lastFailedAt'
> & {
  twoFactorEnabled: boolean;
};

export interface DbSession {
  token: string;
  userId: string;
  email: string;
  name: string;
  verified?: boolean;
  provider?: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface DbRefreshToken {
  id: string;
  familyId: string;
  userId: string;
  tokenHash: string;
  used: boolean;
  revoked: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface DbPending2faToken {
  token: string;
  userId: string;
  email: string;
  name: string;
  provider?: string;
  oldTokenToRevoke?: string;
  createdAt: string;
  expiresAt: string;
}

export interface DbPasswordResetToken {
  tokenHash: string;
  userId: string;
  email: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export interface DbIdempotencyRecord {
  status: number;
  body: any;
  userId?: string;
  createdAt: string;
}

export interface DbPasskeyCredential {
  credentialId: string;
  userId: string;
  email: string;
  name: string;
  publicKeyBase64: string;
  deviceLabel: string;
  createdAt: string;
}

export interface DbLoginLockout {
  key: string;
  failedAttempts: number;
  lockoutLevel: number;
  firstAttemptAt: string;
  lastFailedAt: string;
  lockedUntil?: string;
}

export interface DbAccountLockout {
  failedAttempts: number;
  lockoutLevel: number;
  lockedUntil?: string;
  lastFailedAt: string;
}

export interface DbPrivateFileRecord {
  id: string;
  ownerUserId: string;
  allowedClientUserIds: string[];
  fileName: string;
  storagePath: string;
  mimeType: string;
  isPrivateLabel: boolean;
  createdAt: string;
}

export interface DbTrustedDevice {
  deviceId: string;
  userId: string;
  deviceHash: string;
  tlsCipherHint: string;
  ipPrefix: string;
  userAgentSummary: string;
  trustScore: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export class DuplicateAccountError extends Error {
  readonly code = 'DUPLICATE_ACCOUNT';
  constructor() {
    super('If an eligible account exists, further instructions have been sent.');
    this.name = 'DuplicateAccountError';
  }
}

export type DbPlanTier = 'free' | 'pro' | 'business' | 'enterprise';
export type DbCloudOsType = 'android' | 'linux' | 'windows' | 'ios';

export const DB_PLAN_TIER_RANK: Record<DbPlanTier, number> = {
  free: 0,
  pro: 1,
  business: 2,
  enterprise: 3,
};

export const DB_PLAN_TIER_SLOTS: Record<DbPlanTier, number> = {
  free: 0,
  pro: 5,
  business: 50,
  enterprise: 500,
};

export const DB_VM_TOKEN_BURN_RATES: Record<DbCloudOsType, number> = {
  android: 50_000,
  linux: 100_000,
  windows: 250_000,
  ios: 750_000,
};

export const DB_MONTHLY_TOKEN_LIMITS: Record<DbPlanTier, number> = {
  free: 0,
  pro: 20_000_000,
  business: 85_000_000,
  enterprise: 250_000_000,
};

export const DB_TOPUP_15M_DOLLARS = 12;
export const DB_TOPUP_15M_TOKENS = 15_000_000;

export const DB_MIN_CLOUD_BOOT_MINUTES = 5;

export const DB_APP_VAULT_LIMIT_BYTES: Record<DbPlanTier, number> = {
  free: 0,
  pro: 2 * 1024 * 1024 * 1024,
  business: 15 * 1024 * 1024 * 1024,
  enterprise: 50 * 1024 * 1024 * 1024,
};

export const DB_CONCURRENT_VM_LIMITS: Record<DbPlanTier, number> = {
  free: 0,
  pro: 1,
  business: 3,
  enterprise: 10,
};

export const DB_CLOUD_OS_REQUIRED_TIER: Record<DbCloudOsType, Exclude<DbPlanTier, 'free'>> = {
  android: 'pro',
  linux: 'pro',
  windows: 'business',
  ios: 'enterprise',
};

export function normalizeDbPlanTier(rawTier: any): DbPlanTier {
  const s = String(rawTier || '')
    .trim()
    .toLowerCase();
  if (s === 'enterprise' || s === 'agency') return 'enterprise';
  if (s === 'business') return 'business';
  if (s === 'pro' || s === 'standard') return 'pro';
  return 'free';
}

export function hasDbTierAccess(
  currentTier: DbPlanTier | string | undefined,
  requiredTier: Exclude<DbPlanTier, 'free'> | 'free'
): boolean {
  const normalized = normalizeDbPlanTier(currentTier);
  return DB_PLAN_TIER_RANK[normalized] >= DB_PLAN_TIER_RANK[requiredTier];
}

export function canUseCloudOsForDbTier(
  currentTier: DbPlanTier | string | undefined,
  osType: DbCloudOsType
): boolean {
  return hasDbTierAccess(currentTier, DB_CLOUD_OS_REQUIRED_TIER[osType]);
}

export function getMaxInstalledAppsForDbTier(tier: DbPlanTier | string | undefined): number {
  const normalized = normalizeDbPlanTier(tier);
  if (normalized === 'enterprise') return 9999;
  if (normalized === 'business') return 40;
  if (normalized === 'pro') return 15;
  return 3;
}

export const DB_TIER_PERMISSIONS: Record<DbPlanTier, string[]> = {
  free: ['sandbox_apps', 'ad_trial_5_daily'],
  pro: [
    'sandbox_apps',
    'real_apps',
    'fleet_5_slots',
    'cloud_android_vm',
    'cloud_linux_vm',
    'cloud_app_vault_2gb',
    'session_7d',
  ],
  business: [
    'sandbox_apps',
    'real_apps',
    'fleet_50_slots',
    'cloud_android_vm',
    'cloud_linux_vm',
    'cloud_windows_vm',
    'windows_linux_desktop',
    'cloud_app_vault_15gb',
    'setup_ai_wizard',
    'cron_24_7',
    'background_cloud_run',
    'session_30d',
  ],
  enterprise: [
    'sandbox_apps',
    'real_apps',
    'fleet_500_slots',
    'cloud_android_vm',
    'cloud_linux_vm',
    'cloud_windows_vm',
    'cloud_ios_vm',
    'windows_linux_desktop',
    'cloud_app_vault_50gb',
    'setup_ai_wizard',
    'cron_24_7',
    'background_cloud_run',
    'anti_ban_proxies',
    'export_csv_json',
    'client_sub_accounts',
    'self_healing_40_steps',
    'session_permanent',
  ],
};

export function getPermissionsForTier(tier: DbPlanTier | string | undefined): string[] {
  return [...DB_TIER_PERMISSIONS[normalizeDbPlanTier(tier)]];
}

export class FleetQuotaError extends Error {
  statusCode: number;
  code: string;
  currentTier: DbPlanTier;
  maxFleetSlots: number;

  constructor(
    message: string,
    currentTier: DbPlanTier,
    maxFleetSlots: number,
    code: string = 'FLEET_PLAN_REQUIRED'
  ) {
    super(message);
    this.name = 'FleetQuotaError';
    this.statusCode = 402;
    this.code = code;
    this.currentTier = currentTier;
    this.maxFleetSlots = maxFleetSlots;
  }
}

export class ForbiddenError extends Error {
  statusCode: number;
  constructor(message: string = 'Access denied: you do not own this resource.') {
    super(message);
    this.name = 'ForbiddenError';
    this.statusCode = 403;
  }
}

export interface DbWallet {
  userId: string;
  planTier: DbPlanTier;
  maxFleetSlots: number;
  referralCode: string;
  referredBy?: string;
  payoutDestination?: string; // Stored AES-256-GCM encrypted at rest
  hasMadeFirstQualifyingPurchase: boolean;
  referralInvitesCount: number;
  referralConversionsCount: number;
  referralTokensEarned: number;
  appTokenBalance: number;
  monthlyTokenLimit: number;
  topUpsThisMonth: number;
  topUpsMonthKey?: string;
  lifetimeTokensUsed: number;
  lifetimeTokensPurchased: number;
  polarCustomerId?: string;
  polarSubscriptionId?: string;
  subscriptionStatus?: string;
  dailyAdRunsUsed?: number;
  dailyAdRunsDate?: string;
  dailyWebsiteRunsUsed?: number;
  dailyWebsiteRunsDate?: string;
  lastTopupDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbWebsiteDailyUsageRecord {
  userId: string;
  dateKey: string;
  count: number;
  updatedAt: string;
}

export interface DbAdRunGrant {
  grantId: string;
  userId: string;
  dateKey: string;
  stepsUsed: number;
  maxSteps: number;
  createdAt: string;
  expiresAt: string;
}

export interface DbLedgerEntry {
  id: string;
  userId: string;
  timestamp: string;
  type: 'TOPUP' | 'AUTOMATION_RUN' | 'REFUND' | 'REFERRAL_BONUS';
  workflowName: string;
  tokensDelta: number;
  balanceAfter: number;
  dollarEquivalent: number;
  amountInDollars?: number;
  reference?: string;
  metadata?: {
    promptSnippet?: string;
    stepsCount?: number;
    paymentReference?: string;
    provider?: string;
    referralCode?: string;
    referredUser?: string;
    friendName?: string;
  };
}

export interface DbReferralRecord {
  referralCode: string;
  ownerUserId?: string;
  payoutDestination?: string; // Stored AES-256-GCM encrypted at rest
  invites: string[];
  conversions: Array<{ friendId: string; timestamp: string; tokensAwarded: number }>;
  totalBonusTokens: number;
}

export interface DbReviewRecord {
  id: string;
  rating: number;
  title?: string;
  reviewText: string;
  authorName?: string;
  authorEmail?: string;
  category?: string;
  submittedAt: string;
  destinationEmail?: string;
}

export interface DbWorkflowRecord {
  id: string;
  slug: string;
  title: string;
  description: string;
  prompt: string;
  targetApp: string;
  author: string;
  authorUserId?: string;
  createdAt: string;
  runCount: number;
  cloneCount: number;
  estimatedTokens: number;
  estimatedSeconds: number;
  tags: string[];
  isFeatured?: boolean;
}

export type FleetSlotStatus = 'idle' | 'running' | 'paused' | 'completed' | 'hydrating';
export type FleetSlotPlatform = 'android' | 'ios' | 'linux' | 'windows';

export interface DbFleetSlot {
  id: string;
  userId?: string;
  slotNumber: number;
  title: string;
  status: FleetSlotStatus;
  platform: FleetSlotPlatform;
  region: string;
  workerNode: string;
  streamUrl?: string;
  webrtcUrl?: string;
  currentApp: string;
  currentTaskSummary: string;
  stepProgress: { current: number; total: number };
  memoryUsageMb: number;
  createdAt: string;
  updatedAt: string;
}

export interface FleetVirtualBatch {
  id: string;
  userId?: string;
  startSlotNumber: number;
  count: number;
  platform: FleetSlotPlatform;
  region: string;
  taskSummary: string;
  status: FleetSlotStatus;
  createdAt: string;
}

export interface IosRegisteredAppRecord {
  bundleId: string;
  appName: string;
  launchUrl?: string;
  sha256?: string;
  deduplicated?: boolean;
  engineMode: 'webkit_linux' | 'xcode_simulator';
  engineLabel: string;
  installedAt: string;
}

export interface DesktopRegisteredAppRecord {
  appId: string;
  appName: string;
  desktopOs: 'windows' | 'linux';
  slotId?: string;
  installMethod?: 'catalog' | 'package_manager' | 'upload' | 'url';
  packageId?: string;
  packageType:
    | 'exe'
    | 'msi'
    | 'zip'
    | 'deb'
    | 'appimage'
    | 'tar.gz'
    | 'winget'
    | 'apt'
    | 'flatpak'
    | 'app';
  fileName?: string;
  launchUrl?: string;
  packageManagerCommand?: string;
  containerExecutionStatus?: 'executed' | 'staged_sandbox' | 'failed';
  sha256?: string;
  deduplicated?: boolean;
  sizeBytes?: number;
  engineLabel: string;
  installedAt: string;
}

export interface DbScheduledCronJob {
  id: string;
  userId: string;
  title: string;
  prompt: string;
  cronExpression: string;
  platform: FleetSlotPlatform;
  enabled: boolean;
  createdAt: string;
  nextRunAt: string;
}

export interface DbFleetProxyConfig {
  userId: string;
  enabled: boolean;
  proxyType: 'residential' | 'mobile_4g';
  fingerprintSpoofing: boolean;
  country: string;
  updatedAt: string;
}

export interface DbPendingPayment {
  reference: string;
  userId: string;
  packageId: string;
  provider: 'polar';
  priceUsd: number;
  currency: 'USD';
  amount: number;
  polarCheckoutId?: string;
  createdAt: string;
}

export interface DbCloudAppRecord {
  id: string;
  userId: string;
  name: string;
  osType: DbCloudOsType;
  fileFormat: string;
  storageBucket: string;
  storagePath: string;
  localPath?: string;
  fileSizeBytes: number;
  sha256: string;
  packageIdentifier?: string;
  createdAt: string;
}

export interface DbCloudDeviceSession {
  id: string;
  userId: string;
  osType: DbCloudOsType;
  provider: string;
  status: 'provisioning' | 'running' | 'hibernated' | 'stopped';
  tokenRatePerMin: number;
  tokensConsumed: number;
  installedCloudAppIds: string[];
  resolution: string;
  streamUrl?: string;
  lastActivityAt: string;
  lastBilledAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbCloudInfraUsageLog {
  id: string;
  sessionId: string;
  userId: string;
  osType: DbCloudOsType;
  minutesBilled: number;
  estimatedCostUsd: number;
  billingMonth: string; // YYYY-MM
  createdAt: string;
}

export interface InfraBudgetConfig {
  maxGlobalActiveVms: number;
  maxMonthlyCloudSpendUsd: number;
  estimatedCostPerMinuteUsd: Record<DbCloudOsType, number>;
}

export interface DbTaskOutputRecord {
  id: string;
  userId: string;
  goal: string;
  appName: string;
  platform: 'ios' | 'android' | 'web';
  title: string;
  value: string;
  sourceUrl?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface DbBackgroundRun {
  id: string;
  userId: string;
  slotId: string;
  goal: string;
  currentApp: string;
  platform: 'ios' | 'android' | 'web';
  status: 'running' | 'completed' | 'failed' | 'stopped';
  currentStep: number;
  maxSteps: number;
  steps: Array<{ step: number; action: string; reasoning: string; timestamp: string }>;
  capturedRecords: Array<{ title: string; value: string; sourceUrl?: string }>;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbSystemAiConfig {
  id: 'default';
  visionModel: string;
  textModel: string;
  updatedBy: string;
  updatedAt: string;
}

export const QWEN_VISION_MODEL_OPTIONS = [
  { id: 'qwen-vl-max', label: 'Qwen VL Max (Highest Vision Accuracy)' },
  { id: 'qwen-vl-plus', label: 'Qwen VL Plus (Balanced Multimodal Speed)' },
  { id: 'qwen3-vl-8b-instruct', label: 'Qwen3-VL 8B Instruct (Fast Edge Vision)' },
  { id: 'qwen3-vl-32b-instruct', label: 'Qwen3-VL 32B Instruct (High-Detail UI)' },
  { id: 'qwen2.5-vl-72b-instruct', label: 'Qwen2.5-VL 72B Instruct (Complex Screen Parsing)' },
] as const;

export const QWEN_TEXT_MODEL_OPTIONS = [
  { id: 'qwen-turbo', label: 'Qwen Turbo (Lowest Latency & Cost)' },
  { id: 'qwen-plus', label: 'Qwen Plus (Recommended Balanced Reasoning)' },
  { id: 'qwen-max', label: 'Qwen Max (Flagship Agent Reasoning)' },
  { id: 'qwen3-235b-a22b', label: 'Qwen3 235B A22B (MoE Deep Planning)' },
] as const;

export type SecurityAuditSeverity = 'info' | 'warn' | 'low' | 'medium' | 'high' | 'critical';

export const STRICT_EMAIL_REGEX = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/;

export function hasSqlInjectionTokens(raw: string): boolean {
  if (!raw) return false;
  return (
    raw.includes('\0') ||
    /['";\\]/.test(raw) ||
    /--/.test(raw) ||
    /\/\*|\*\//.test(raw) ||
    /'\s*(?:or|and)\b/i.test(raw) ||
    /\b(?:or|and|union|select|drop|insert|update|delete|exec|sleep|benchmark)\b\s*(?:=|\d|['"(])/i.test(raw)
  );
}

export function isValidStrictEmail(rawEmail: unknown): boolean {
  if (typeof rawEmail !== 'string') return false;
  if (hasSqlInjectionTokens(rawEmail)) return false;
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized || normalized.length > 254) return false;
  if (/\s/.test(normalized)) return false;
  if (normalized.includes('..')) return false;
  if (!STRICT_EMAIL_REGEX.test(normalized)) return false;
  const [, domain = ''] = normalized.split('@');
  if (
    !domain ||
    domain.startsWith('.') ||
    domain.endsWith('.') ||
    domain.startsWith('-') ||
    domain.endsWith('-')
  ) {
    return false;
  }
  return true;
}

export function assertStrictEmailFormat(rawEmail: unknown): string {
  if (!isValidStrictEmail(rawEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  return (rawEmail as string).trim().toLowerCase();
}

function getSafeUserIdByEmail(db: OmniAgentJsonDb, cleanEmail: string): string | undefined {
  if (!cleanEmail || !Object.prototype.hasOwnProperty.call(db.usersByEmail || {}, cleanEmail)) {
    return undefined;
  }
  const uid = db.usersByEmail[cleanEmail];
  return typeof uid === 'string' && Object.prototype.hasOwnProperty.call(db.users || {}, uid)
    ? uid
    : undefined;
}

export interface DbSecurityAuditEvent {
  id: string;
  timestamp: string;
  severity: SecurityAuditSeverity;
  eventType: string;
  ip: string;
  userId?: string;
  details: string;
}

interface OmniAgentJsonDb {
  users: Record<string, DbUser>;
  usersByEmail: Record<string, string>;
  sessions: Record<string, DbSession>;
  refreshTokens: Record<string, DbRefreshToken>;
  wallets: Record<string, DbWallet>;
  ledger: Record<string, DbLedgerEntry[]>;
  referrals: Record<string, DbReferralRecord>;
  processedPaymentRefs: Record<string, string>;
  pendingPayments: Record<string, DbPendingPayment>;
  taskOutputs: DbTaskOutputRecord[];
  backgroundRuns: Record<string, DbBackgroundRun>;
  reviews: DbReviewRecord[];
  workflows: DbWorkflowRecord[];
  fleetExplicitSlots: Record<string, DbFleetSlot>;
  fleetVirtualBatches: FleetVirtualBatch[];
  fleetNextSlotNumber: number;
  iosApps: Record<string, IosRegisteredAppRecord>;
  iosActiveLaunchMeta: { bundleId?: string; appName?: string; launchUrl?: string };
  desktopApps: Record<string, DesktopRegisteredAppRecord>;
  desktopActiveLaunchMeta: {
    appId?: string;
    appName?: string;
    desktopOs?: 'windows' | 'linux';
    launchUrl?: string;
  };
  scheduledCrons: DbScheduledCronJob[];
  fleetProxyConfigs: Record<string, DbFleetProxyConfig>;
  adRunGrants: Record<string, DbAdRunGrant>;
  websiteRunsDaily: Record<string, DbWebsiteDailyUsageRecord>;
  passkeys: Record<string, DbPasskeyCredential>;
  pending2faTokens: Record<string, DbPending2faToken>;
  passwordResetTokens: Record<string, DbPasswordResetToken>;
  processedIdempotencyKeys: Record<string, DbIdempotencyRecord>;
  loginLockouts: Record<string, DbLoginLockout>;
  accountLockouts: Record<string, DbAccountLockout>;
  privateFiles: Record<string, DbPrivateFileRecord>;
  trustedDevices: Record<string, DbTrustedDevice>;
  cloudApps: Record<string, DbCloudAppRecord>;
  cloudDevices: Record<string, DbCloudDeviceSession>;
  cloudInfraUsageLogs: DbCloudInfraUsageLog[];
  processedPolarEvents: Record<string, string>;
  securityAuditEvents: DbSecurityAuditEvent[];
  systemAiConfig: DbSystemAiConfig;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const JSON_DB_PATH = path.join(DATA_DIR, 'omniagent_db.json');

const DEFAULT_FEATURED_WORKFLOWS: DbWorkflowRecord[] = [
  {
    id: 'wf-lead-scraper-pro',
    slug: 'copy-my-automated-lead-scraper',
    title: 'Automated Lead Scraper',
    description:
      'Searches the web for high-growth tech startups, extracts executive founder contacts, and securely compiles them into a structured Notes lead sheet.',
    prompt:
      'Open SearchGlobe browser, search for top AI startups in San Francisco, extract founder contact details and save into a note titled "AI Startup Leads".',
    targetApp: 'browser',
    author: 'Abraham (Platform Creator)',
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    runCount: 248,
    cloneCount: 97,
    estimatedTokens: 950,
    estimatedSeconds: 6,
    tags: ['Leads', 'Scraper', 'Sales', 'Productivity'],
    isFeatured: true,
  },
  {
    id: 'wf-social-growth',
    slug: 'viral-social-media-growth-autopilot',
    title: 'Viral Social Media Auto-Poster',
    description:
      'Composes an authoritative technology market prediction, embeds high-converting hashtags, and broadcasts it automatically on the Social Network feed.',
    prompt:
      'Open Social app, create a new trending post about autonomous AI screen agents with hashtag #TechTrends2026, and publish.',
    targetApp: 'social',
    author: 'Elena Rostova',
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    runCount: 182,
    cloneCount: 64,
    estimatedTokens: 720,
    estimatedSeconds: 5,
    tags: ['Social', 'Marketing', 'Audience Growth'],
    isFeatured: true,
  },
  {
    id: 'wf-food-deal-hunter',
    slug: 'food-delivery-budget-basket-optimizer',
    title: 'Food Delivery Value Basket Hunter',
    description:
      'Navigates food marketplace, compares signature meals under $25, and prepares an optimized lunch order ready for checkout.',
    prompt:
      'Open Food Delivery app, find popular artisan dishes, add 2 items under $25 to cart and proceed to review.',
    targetApp: 'food',
    author: 'Marcus Chen',
    createdAt: new Date(Date.now() - 86400000 * 1).toISOString(),
    runCount: 135,
    cloneCount: 52,
    estimatedTokens: 680,
    estimatedSeconds: 5,
    tags: ['E-Commerce', 'Shopping', 'Lifestyle'],
    isFeatured: false,
  },
  {
    id: 'wf-support-responder',
    slug: 'inbox-zero-rapid-responder',
    title: 'Executive Inbox Rapid Responder',
    description:
      'Scans messaging channels for pending partner requests, synthesizes communication context, and drafts a professional confirmation reply.',
    prompt:
      'Open Messages app, read unread conversation from Sarah Chen, and draft a response confirming project roadmap.',
    targetApp: 'messages',
    author: 'DevOps Lead',
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    runCount: 312,
    cloneCount: 118,
    estimatedTokens: 820,
    estimatedSeconds: 4,
    tags: ['Messaging', 'Executive', 'Communication'],
    isFeatured: true,
  },
  {
    id: 'wf-darkmode-optimizer',
    slug: 'device-power-dark-mode-optimizer',
    title: 'System Dark Mode & Battery Optimizer',
    description:
      'Fine-tunes Android/iOS device power settings, activates system-wide dark palette, and maximizes operating responsiveness.',
    prompt: 'Open Settings app, toggle Dark Mode on, and verify settings updated.',
    targetApp: 'settings',
    author: 'System Admin',
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    runCount: 420,
    cloneCount: 204,
    estimatedTokens: 450,
    estimatedSeconds: 3,
    tags: ['System', 'OS Settings', 'Speed'],
    isFeatured: false,
  },
];

function createDefaultSlot1(): DbFleetSlot {
  const now = new Date().toISOString();
  return {
    id: 'slot-1',
    slotNumber: 1,
    title: 'Prompt Slot #1: Autonomous Mobile Operator',
    status: 'idle',
    platform: 'android',
    region: 'us-east-1',
    workerNode: 'worker-edge-01',
    currentApp: 'home',
    currentTaskSummary: 'Ready for instructions',
    stepProgress: { current: 1, total: 1 },
    memoryUsageMb: 42.4,
    createdAt: now,
    updatedAt: now,
  };
}

function createEmptyDb(): OmniAgentJsonDb {
  return {
    users: {},
    usersByEmail: {},
    sessions: {},
    refreshTokens: {},
    wallets: {},
    ledger: {},
    referrals: {},
    processedPaymentRefs: {},
    pendingPayments: {},
    taskOutputs: [],
    backgroundRuns: {},
    reviews: [],
    workflows: [...DEFAULT_FEATURED_WORKFLOWS],
    fleetExplicitSlots: {
      'slot-1': createDefaultSlot1(),
    },
    fleetVirtualBatches: [],
    fleetNextSlotNumber: 2,
    iosApps: {},
    iosActiveLaunchMeta: {},
    desktopApps: {},
    desktopActiveLaunchMeta: { desktopOs: 'windows' },
    scheduledCrons: [],
    fleetProxyConfigs: {},
    adRunGrants: {},
    websiteRunsDaily: {},
    passkeys: {},
    pending2faTokens: {},
    passwordResetTokens: {},
    processedIdempotencyKeys: {},
    loginLockouts: {},
    accountLockouts: {},
    privateFiles: {},
    trustedDevices: {},
    cloudApps: {},
    cloudDevices: {},
    cloudInfraUsageLogs: [],
    processedPolarEvents: {},
    securityAuditEvents: [],
    systemAiConfig: {
      id: 'default',
      visionModel: 'qwen-vl-max',
      textModel: 'qwen-plus',
      updatedBy: 'system',
      updatedAt: new Date().toISOString(),
    },
  };
}

let supabaseClient: SupabaseClient | null = null;
let supabaseInitAttempted = false;
let supabaseAuthVerifierClient: SupabaseClient | null = null;
let supabaseAuthInitAttempted = false;
let supabaseWarned = false;

export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseInitAttempted) return supabaseClient;
  supabaseInitAttempted = true;
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (url && key) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    console.log('[DB] Supabase PostgreSQL client initialized for stateless horizontal scaling.');
  } else {
    console.log(
      `[DB] SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY not configured. Using atomic JSON persistence at ${JSON_DB_PATH}`
    );
  }
  return supabaseClient;
}

export function getSupabaseAuthVerifierClient(): SupabaseClient | null {
  if (supabaseClient) return supabaseClient;
  if (supabaseAuthInitAttempted) return supabaseAuthVerifierClient;
  supabaseAuthInitAttempted = true;
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (url && key) {
    supabaseAuthVerifierClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    console.log('[AUTH] Supabase Auth JWT verifier initialized.');
  }
  return supabaseAuthVerifierClient;
}

export function getStorageMode(): 'supabase' | 'json_file' {
  return getSupabaseClient() ? 'supabase' : 'json_file';
}

// Per-replica serialized file lock (only used for local JSON dev fallback; Supabase handles row atomicity natively)
let dbLockChain: Promise<unknown> = Promise.resolve();

export function withDbLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = dbLockChain.then(fn, fn);
  dbLockChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

// Per-user async concurrency mutex so concurrent step deductions, slot spawns, and payment credits execute sequentially
const userLockChains = new Map<string, Promise<unknown>>();

export function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const key = (userId || 'usr_default').trim() || 'usr_default';
  const prev = userLockChains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.then(
    () => undefined,
    () => undefined
  );
  userLockChains.set(key, tail);
  void tail.finally(() => {
    if (userLockChains.get(key) === tail) {
      userLockChains.delete(key);
    }
  });
  return next;
}

function readJsonDb(): OmniAgentJsonDb {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(JSON_DB_PATH)) {
    const initial = createEmptyDb();
    writeJsonDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(JSON_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const explicitSlots = parsed.fleetExplicitSlots || { 'slot-1': createDefaultSlot1() };
    return {
      users: parsed.users || {},
      usersByEmail: parsed.usersByEmail || {},
      sessions: parsed.sessions || {},
      refreshTokens: parsed.refreshTokens || {},
      wallets: parsed.wallets || {},
      ledger: parsed.ledger || {},
      referrals: parsed.referrals || {},
      processedPaymentRefs: parsed.processedPaymentRefs || {},
      pendingPayments: parsed.pendingPayments || {},
      taskOutputs: Array.isArray(parsed.taskOutputs) ? parsed.taskOutputs : [],
      backgroundRuns: parsed.backgroundRuns || {},
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      workflows:
        Array.isArray(parsed.workflows) && parsed.workflows.length > 0
          ? parsed.workflows
          : [...DEFAULT_FEATURED_WORKFLOWS],
      fleetExplicitSlots: explicitSlots,
      fleetVirtualBatches: Array.isArray(parsed.fleetVirtualBatches) ? parsed.fleetVirtualBatches : [],
      fleetNextSlotNumber:
        typeof parsed.fleetNextSlotNumber === 'number' && parsed.fleetNextSlotNumber >= 2
          ? parsed.fleetNextSlotNumber
          : Math.max(2, Object.keys(explicitSlots).length + 1),
      iosApps: parsed.iosApps || {},
      iosActiveLaunchMeta: parsed.iosActiveLaunchMeta || {},
      desktopApps: parsed.desktopApps || {},
      desktopActiveLaunchMeta: parsed.desktopActiveLaunchMeta || { desktopOs: 'windows' },
      scheduledCrons: Array.isArray(parsed.scheduledCrons) ? parsed.scheduledCrons : [],
      fleetProxyConfigs: parsed.fleetProxyConfigs || {},
      adRunGrants: parsed.adRunGrants || {},
      websiteRunsDaily: parsed.websiteRunsDaily || {},
      passkeys: parsed.passkeys || {},
      pending2faTokens: parsed.pending2faTokens || {},
      passwordResetTokens: parsed.passwordResetTokens || {},
      processedIdempotencyKeys: parsed.processedIdempotencyKeys || {},
      loginLockouts: parsed.loginLockouts || {},
      accountLockouts: parsed.accountLockouts || {},
      privateFiles: parsed.privateFiles || {},
      trustedDevices: parsed.trustedDevices || {},
      cloudApps: parsed.cloudApps || {},
      cloudDevices: parsed.cloudDevices || {},
      cloudInfraUsageLogs: Array.isArray(parsed.cloudInfraUsageLogs) ? parsed.cloudInfraUsageLogs : [],
      processedPolarEvents: parsed.processedPolarEvents || {},
      securityAuditEvents: Array.isArray(parsed.securityAuditEvents) ? parsed.securityAuditEvents : [],
      systemAiConfig:
        parsed.systemAiConfig &&
        typeof parsed.systemAiConfig.visionModel === 'string' &&
        typeof parsed.systemAiConfig.textModel === 'string'
          ? {
              id: 'default',
              visionModel: parsed.systemAiConfig.visionModel || 'qwen-vl-max',
              textModel: parsed.systemAiConfig.textModel || 'qwen-plus',
              updatedBy: String(parsed.systemAiConfig.updatedBy || 'system'),
              updatedAt: String(parsed.systemAiConfig.updatedAt || new Date().toISOString()),
            }
          : {
              id: 'default',
              visionModel: 'qwen-vl-max',
              textModel: 'qwen-plus',
              updatedBy: 'system',
              updatedAt: new Date().toISOString(),
            },
    };
  } catch (err) {
    console.warn('[DB] Failed reading JSON DB, reinitializing safely:', err);
    const fresh = createEmptyDb();
    writeJsonDb(fresh);
    return fresh;
  }
}

function writeJsonDb(db: OmniAgentJsonDb): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${JSON_DB_PATH}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, JSON_DB_PATH);
}

try {
  getSupabaseClient();
  readJsonDb();
} catch (err) {
  console.warn('[DB] Startup init notice:', err);
}

function logSupabaseNotice(context: string, error: any): void {
  if (!supabaseWarned) {
    supabaseWarned = true;
    console.warn(
      `[DB] Supabase ${context} notice (falling back gracefully to local JSON store if tables are unprovisioned):`,
      error?.message || error
    );
  }
}

async function syncUserToSupabase(user: DbUser): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { error } = await sb.from('omni_users').upsert({
      id: user.id,
      email: user.email,
      name: user.name,
      password_hash: user.passwordHash,
      salt: user.salt,
      referral_code: user.referralCode,
      referred_by: user.referredBy || null,
      created_at: user.createdAt,
    });
    if (error) logSupabaseNotice('omni_users', error);
  } catch (err) {
    logSupabaseNotice('omni_users', err);
  }
}

async function syncWalletToSupabase(wallet: DbWallet): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { error } = await sb.from('omni_wallets').upsert({
      user_id: wallet.userId,
      plan_tier: normalizeDbPlanTier(wallet.planTier),
      max_fleet_slots: wallet.maxFleetSlots,
      referral_code: wallet.referralCode,
      referred_by: wallet.referredBy || null,
      has_made_first_qualifying_purchase: wallet.hasMadeFirstQualifyingPurchase,
      referral_invites_count: wallet.referralInvitesCount,
      referral_conversions_count: wallet.referralConversionsCount,
      referral_tokens_earned: wallet.referralTokensEarned,
      app_token_balance: wallet.appTokenBalance,
      monthly_token_limit: wallet.monthlyTokenLimit ?? DB_MONTHLY_TOKEN_LIMITS[normalizeDbPlanTier(wallet.planTier)],
      top_ups_this_month: wallet.topUpsThisMonth ?? 0,
      top_ups_month_key: wallet.topUpsMonthKey || getCurrentBillingMonth(),
      lifetime_tokens_used: wallet.lifetimeTokensUsed,
      lifetime_tokens_purchased: wallet.lifetimeTokensPurchased,
      polar_customer_id: wallet.polarCustomerId || null,
      polar_subscription_id: wallet.polarSubscriptionId || null,
      subscription_status: wallet.subscriptionStatus || 'inactive',
      last_topup_date: wallet.lastTopupDate || null,
      created_at: wallet.createdAt,
      updated_at: wallet.updatedAt,
    });
    if (error) logSupabaseNotice('omni_wallets', error);
  } catch (err) {
    logSupabaseNotice('omni_wallets', err);
  }
}

async function syncLedgerEntryToSupabase(entry: DbLedgerEntry): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { error } = await sb.from('omni_quota_ledger').upsert({
      id: entry.id,
      user_id: entry.userId,
      timestamp: entry.timestamp,
      type: entry.type,
      workflow_name: entry.workflowName,
      tokens_delta: entry.tokensDelta,
      balance_after: entry.balanceAfter,
      dollar_equivalent: entry.dollarEquivalent,
      reference: entry.reference || null,
      metadata: entry.metadata || {},
    });
    if (error) logSupabaseNotice('omni_quota_ledger', error);
  } catch (err) {
    logSupabaseNotice('omni_quota_ledger', err);
  }
}

async function syncSessionToSupabase(session: DbSession): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { error } = await sb.from('omni_sessions').upsert({
      token: session.token,
      user_id: session.userId,
      email: session.email,
      name: session.name,
      created_at: session.createdAt,
      expires_at: session.expiresAt,
    });
    if (error) logSupabaseNotice('omni_sessions', error);
  } catch {}
}

async function syncReviewToSupabase(review: DbReviewRecord): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { error } = await sb.from('omni_reviews').upsert({
      id: review.id,
      rating: review.rating,
      title: review.title || null,
      review_text: review.reviewText,
      author_name: review.authorName || null,
      author_email: review.authorEmail || null,
      category: review.category || null,
      submitted_at: review.submittedAt,
      destination_email: review.destinationEmail || null,
    });
    if (error) logSupabaseNotice('omni_reviews', error);
  } catch {}
}

async function syncWorkflowToSupabase(wf: DbWorkflowRecord): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { error } = await sb.from('omni_workflows').upsert({
      id: wf.id,
      slug: wf.slug,
      title: wf.title,
      description: wf.description,
      prompt: wf.prompt,
      target_app: wf.targetApp,
      author: wf.author,
      created_at: wf.createdAt,
      run_count: wf.runCount,
      clone_count: wf.cloneCount,
      estimated_tokens: wf.estimatedTokens,
      estimated_seconds: wf.estimatedSeconds,
      tags: wf.tags,
      is_featured: Boolean(wf.isFeatured),
    });
    if (error) logSupabaseNotice('omni_workflows', error);
  } catch {}
}

function generateReferralCode(db: OmniAgentJsonDb): string {
  for (let i = 0; i < 10; i++) {
    const code = 'OMNI-' + crypto.randomBytes(2).toString('hex').toUpperCase();
    if (!db.referrals[code]) return code;
  }
  return 'OMNI-' + Date.now().toString(36).slice(-4).toUpperCase();
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

function verifyPasswordHash(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

// ===============================================================================================
// AT-REST AES-256-GCM ENCRYPTION & SECURITY REDACTION / AUDIT MONITORING
// ===============================================================================================
const ENCRYPTION_PREFIX = 'enc:v1:';
let cachedAesKey: { source: string; key: Buffer } | null = null;
let ephemeralDevMasterKeyHex: string | null = null;
let ephemeralDevSigningSecretHex: string | null = null;

function getEphemeralDevKeyHex(): string {
  if (!ephemeralDevMasterKeyHex) {
    ephemeralDevMasterKeyHex = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevMasterKeyHex;
}

export function validateStrongRuntimeSecrets(): void {
  const isProd = process.env.NODE_ENV === 'production';
  const encKey = (process.env.ENCRYPTION_MASTER_KEY || '').trim();
  const signKey = (process.env.SESSION_SIGNING_SECRET || '').trim();
  const jwtKey = (process.env.JWT_SIGNING_SECRET || '').trim();

  if (encKey && Buffer.byteLength(encKey, 'utf8') < 32) {
    const msg = '[SECURITY] ENCRYPTION_MASTER_KEY must be at least 32 bytes.';
    if (isProd) throw new Error(msg);
    console.warn(msg);
  }
  if (signKey && Buffer.byteLength(signKey, 'utf8') < 32) {
    const msg = '[SECURITY] SESSION_SIGNING_SECRET must be at least 32 bytes.';
    if (isProd) throw new Error(msg);
    console.warn(msg);
  }
  if (jwtKey && Buffer.byteLength(jwtKey, 'utf8') < 32) {
    const msg = '[SECURITY] JWT_SIGNING_SECRET must be at least 32 bytes.';
    if (isProd) throw new Error(msg);
    console.warn(msg);
  }
}

export function getSessionSigningSecret(): string {
  const configured =
    (process.env.SESSION_SIGNING_SECRET || '').trim() ||
    (process.env.ENCRYPTION_MASTER_KEY || '').trim();
  if (configured && Buffer.byteLength(configured, 'utf8') >= 32) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production' && configured && Buffer.byteLength(configured, 'utf8') < 32) {
    throw new Error('SESSION_SIGNING_SECRET must be at least 32 bytes in production.');
  }
  if (!ephemeralDevSigningSecretHex) {
    ephemeralDevSigningSecretHex = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevSigningSecretHex;
}

export function getJwtSigningSecret(): string {
  const configuredJwt = (process.env.JWT_SIGNING_SECRET || '').trim();
  if (configuredJwt && Buffer.byteLength(configuredJwt, 'utf8') >= 32) {
    return configuredJwt;
  }
  if (process.env.NODE_ENV === 'production' && configuredJwt && Buffer.byteLength(configuredJwt, 'utf8') < 32) {
    throw new Error('JWT_SIGNING_SECRET must be at least 32 bytes in production.');
  }
  return getSessionSigningSecret();
}

function getAtRestEncryptionKey(): Buffer {
  const configuredEnc = (process.env.ENCRYPTION_MASTER_KEY || '').trim();
  const configuredVault = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
  const configuredSupa = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  let masterSecret = '';
  if (configuredEnc && Buffer.byteLength(configuredEnc, 'utf8') >= 32) {
    masterSecret = configuredEnc;
  } else if (configuredVault && Buffer.byteLength(configuredVault, 'utf8') >= 32) {
    masterSecret = configuredVault;
  } else if (configuredSupa && Buffer.byteLength(configuredSupa, 'utf8') >= 32) {
    masterSecret = configuredSupa;
  } else {
    masterSecret = getEphemeralDevKeyHex();
  }

  if (cachedAesKey && cachedAesKey.source === masterSecret) {
    return cachedAesKey.key;
  }
  const derived = crypto.scryptSync(masterSecret, 'omniagent-aes256-gcm-v1-salt', 32);
  cachedAesKey = { source: masterSecret, key: derived };
  return derived;
}

export function encryptSensitiveField(plain: string): string {
  const text = typeof plain === 'string' ? plain : '';
  if (!text) return '';
  if (text.startsWith(ENCRYPTION_PREFIX)) return text;
  const key = getAtRestEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENCRYPTION_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveField(cipherText: string): string {
  const raw = typeof cipherText === 'string' ? cipherText.trim() : '';
  if (!raw) return '';
  if (!raw.startsWith(ENCRYPTION_PREFIX)) {
    return raw; // Legacy unencrypted fallback during transparent upgrade
  }
  const body = raw.slice(ENCRYPTION_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload format.');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getAtRestEncryptionKey();
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const encrypted = Buffer.from(dataHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function redactSensitiveText(input: unknown): string {
  const str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  return str
    .replace(/(bearer\s+)[a-zA-Z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/\b(omni_sess_(?:pk_)?)[a-f0-9]+\b/gi, '$1[REDACTED]')
    .replace(/\b(2fa_pend_)[a-f0-9]+\b/gi, '$1[REDACTED]')
    .replace(/\b(AIza[0-9A-Za-z_-]{16,})\b/g, 'AIza[REDACTED]')
    .replace(/\b(sk-[0-9A-Za-z_-]{12,})\b/g, 'sk-[REDACTED]')
    .replace(/("(?:password|passwordHash|secret|token|apiKey|adminPassword|superAdminPassword|dashscopeApiKey|twoFactorSecret|payoutDestination)"\s*:\s*")[^"]*"/gi, '$1[REDACTED]"')
    .slice(0, 600);
}

export async function recordSecurityAuditEvent(input: {
  severity: SecurityAuditSeverity;
  eventType: string;
  ip?: string;
  userId?: string;
  details: unknown;
}): Promise<DbSecurityAuditEvent> {
  const event: DbSecurityAuditEvent = {
    id: `sec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    severity: input.severity,
    eventType: String(input.eventType || 'SECURITY_EVENT').slice(0, 80),
    ip: String(input.ip || 'unknown').slice(0, 64),
    userId: input.userId ? String(input.userId).slice(0, 64) : undefined,
    details: redactSensitiveText(input.details),
  };

  console.log(
    `[SECURITY AUDIT] [${event.severity.toUpperCase()}] ${event.eventType} ip=${event.ip} user=${event.userId || 'anon'} :: ${event.details}`
  );

  await withDbLock(async () => {
    const db = readJsonDb();
    db.securityAuditEvents = Array.isArray(db.securityAuditEvents) ? db.securityAuditEvents : [];
    db.securityAuditEvents.push(event);
    if (db.securityAuditEvents.length > 1000) {
      db.securityAuditEvents = db.securityAuditEvents.slice(-1000);
    }
    writeJsonDb(db);
  }).catch(() => {});

  return event;
}

export function getSecurityAuditEventsFromDb(limit: number = 200): DbSecurityAuditEvent[] {
  const db = readJsonDb();
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 200)));
  return (db.securityAuditEvents || []).slice(-safeLimit).reverse();
}

export function listPublicUsersFromDb(): Array<{
  user: PublicDbUser;
  wallet: Pick<
    DbWallet,
    'planTier' | 'maxFleetSlots' | 'appTokenBalance' | 'lifetimeTokensUsed' | 'lifetimeTokensPurchased' | 'referralCode'
  > | null;
}> {
  const db = readJsonDb();
  return Object.values(db.users || {}).map((u) => {
    const w = db.wallets?.[u.id];
    return {
      user: sanitizePublicUser(u),
      wallet: w
        ? {
            planTier: w.planTier,
            maxFleetSlots: w.maxFleetSlots,
            appTokenBalance: w.appTokenBalance,
            lifetimeTokensUsed: w.lifetimeTokensUsed,
            lifetimeTokensPurchased: w.lifetimeTokensPurchased,
            referralCode: w.referralCode,
          }
        : null,
    };
  });
}

export async function saveEncryptedPayoutDestinationInDb(
  userId: string,
  payoutDestination: string
): Promise<{ saved: boolean; maskedDestination: string }> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const wallet = ensureWalletInDb(db, userId);
    const cleanDest = payoutDestination.trim().slice(0, 240);
    wallet.payoutDestination = encryptSensitiveField(cleanDest);
    wallet.updatedAt = new Date().toISOString();
    db.wallets[userId] = wallet;
    if (wallet.referralCode && db.referrals[wallet.referralCode]) {
      db.referrals[wallet.referralCode].payoutDestination = wallet.payoutDestination;
    }
    writeJsonDb(db);
    await syncWalletToSupabase(wallet);
    const masked =
      cleanDest.length <= 4
        ? '****'
        : `${cleanDest.slice(0, 2)}${'*'.repeat(Math.min(10, cleanDest.length - 4))}${cleanDest.slice(-2)}`;
    return { saved: true, maskedDestination: masked };
  });
}

export function getDecryptedPayoutDestinationFromDb(userId: string): string | null {
  const db = readJsonDb();
  const enc = db.wallets?.[userId]?.payoutDestination;
  if (!enc) return null;
  return decryptSensitiveField(enc);
}

export async function exportEncryptedBackupFromDb(): Promise<{
  version: string;
  createdAt: string;
  checksumSha256: string;
  encryptedPayload: string;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const createdAt = new Date().toISOString();
    const snapshotEnvelope = JSON.stringify({
      version: 'omni-backup-v1',
      createdAt,
      snapshot: db,
    });
    const checksumSha256 = crypto.createHash('sha256').update(snapshotEnvelope, 'utf8').digest('hex');
    const encryptedPayload = encryptSensitiveField(snapshotEnvelope);
    return {
      version: 'omni-backup-v1',
      createdAt,
      checksumSha256,
      encryptedPayload,
    };
  });
}

export async function restoreEncryptedBackupInDb(input: {
  encryptedPayload: string;
  checksumSha256: string;
}): Promise<{
  restored: boolean;
  usersCount: number;
  walletsCount: number;
  slotsCount: number;
}> {
  if (!input.encryptedPayload || !input.checksumSha256) {
    throw new Error('Both encryptedPayload and checksumSha256 are required.');
  }
  const plaintext = decryptSensitiveField(input.encryptedPayload);
  const actualHash = crypto.createHash('sha256').update(plaintext, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(input.checksumSha256.trim().toLowerCase(), 'utf8');
  const actualBuf = Buffer.from(actualHash, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new Error('Backup checksum verification failed (SHA-256 mismatch).');
  }

  const parsed = JSON.parse(plaintext);
  const hasDangerous = (obj: unknown, depth = 0): boolean => {
    if (depth > 10 || !obj || typeof obj !== 'object') return false;
    if (Array.isArray(obj)) return obj.some((x) => hasDangerous(x, depth + 1));
    for (const k of Object.getOwnPropertyNames(obj)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
      if (hasDangerous((obj as Record<string, unknown>)[k], depth + 1)) return true;
    }
    return false;
  };
  if (hasDangerous(parsed)) {
    throw new Error('Backup snapshot rejected: disallowed prototype keys detected.');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== 'omni-backup-v1' ||
    !parsed.snapshot ||
    typeof parsed.snapshot !== 'object'
  ) {
    throw new Error('Invalid backup envelope schema.');
  }

  const s = parsed.snapshot as Partial<OmniAgentJsonDb>;
  if (
    !s.users ||
    typeof s.users !== 'object' ||
    !s.wallets ||
    typeof s.wallets !== 'object' ||
    !s.fleetExplicitSlots ||
    typeof s.fleetExplicitSlots !== 'object'
  ) {
    throw new Error('Backup snapshot is missing required core collections.');
  }

  return withDbLock(async () => {
    const restoredDb: OmniAgentJsonDb = {
      users: s.users || {},
      usersByEmail: s.usersByEmail || {},
      sessions: s.sessions || {},
      refreshTokens: s.refreshTokens || {},
      wallets: s.wallets || {},
      ledger: s.ledger || {},
      referrals: s.referrals || {},
      processedPaymentRefs: s.processedPaymentRefs || {},
      pendingPayments: s.pendingPayments || {},
      taskOutputs: Array.isArray(s.taskOutputs) ? s.taskOutputs : [],
      backgroundRuns: s.backgroundRuns || {},
      reviews: Array.isArray(s.reviews) ? s.reviews : [],
      workflows:
        Array.isArray(s.workflows) && s.workflows.length > 0
          ? s.workflows
          : [...DEFAULT_FEATURED_WORKFLOWS],
      fleetExplicitSlots: s.fleetExplicitSlots || { 'slot-1': createDefaultSlot1() },
      fleetVirtualBatches: Array.isArray(s.fleetVirtualBatches) ? s.fleetVirtualBatches : [],
      fleetNextSlotNumber: typeof s.fleetNextSlotNumber === 'number' ? s.fleetNextSlotNumber : 2,
      iosApps: s.iosApps || {},
      iosActiveLaunchMeta: s.iosActiveLaunchMeta || {},
      desktopApps: s.desktopApps || {},
      desktopActiveLaunchMeta: s.desktopActiveLaunchMeta || {},
      scheduledCrons: Array.isArray(s.scheduledCrons) ? s.scheduledCrons : [],
      fleetProxyConfigs: s.fleetProxyConfigs || {},
      adRunGrants: s.adRunGrants || {},
      websiteRunsDaily: s.websiteRunsDaily || {},
      passkeys: s.passkeys || {},
      pending2faTokens: s.pending2faTokens || {},
      passwordResetTokens: s.passwordResetTokens || {},
      loginLockouts: s.loginLockouts || {},
      accountLockouts: s.accountLockouts || {},
      privateFiles: s.privateFiles || {},
      trustedDevices: s.trustedDevices || {},
      cloudApps: s.cloudApps || {},
      cloudDevices: s.cloudDevices || {},
      cloudInfraUsageLogs: Array.isArray(s.cloudInfraUsageLogs) ? s.cloudInfraUsageLogs : [],
      processedPolarEvents: s.processedPolarEvents || {},
      processedIdempotencyKeys: s.processedIdempotencyKeys || {},
      securityAuditEvents: Array.isArray(s.securityAuditEvents) ? s.securityAuditEvents : [],
      systemAiConfig:
        s.systemAiConfig &&
        typeof s.systemAiConfig === 'object' &&
        typeof s.systemAiConfig.visionModel === 'string' &&
        typeof s.systemAiConfig.textModel === 'string'
          ? {
              id: 'default',
              visionModel: s.systemAiConfig.visionModel,
              textModel: s.systemAiConfig.textModel,
              updatedBy: s.systemAiConfig.updatedBy || 'system-backup',
              updatedAt: s.systemAiConfig.updatedAt || new Date().toISOString(),
            }
          : {
              id: 'default',
              visionModel: 'qwen-vl-max',
              textModel: 'qwen-plus',
              updatedBy: 'system-default',
              updatedAt: new Date().toISOString(),
            },
    };
    writeJsonDb(restoredDb);
    return {
      restored: true,
      usersCount: Object.keys(restoredDb.users).length,
      walletsCount: Object.keys(restoredDb.wallets).length,
      slotsCount: Object.keys(restoredDb.fleetExplicitSlots).length,
    };
  });
}

export function sanitizePublicUser(user: DbUser): PublicDbUser {
  const {
    passwordHash: _ph,
    salt: _s,
    twoFactorSecret: _tfs,
    twoFactorBackupCodes: _tfb,
    pendingTwoFactorSecret: _ptfs,
    pendingTwoFactorBackupCodes: _ptfb,
    failedAttempts: _fa,
    lockoutLevel: _ll,
    lockedUntil: _lu,
    lastFailedAt: _lfa,
    ...rest
  } = user;
  return {
    ...rest,
    twoFactorEnabled: Boolean(user.twoFactorEnabled && user.twoFactorSecret),
  };
}

// ===============================================================================================
// RFC 6238 TOTP (6-Digit, 30s Window, HMAC-SHA1) & ONE-TIME RECOVERY CODES
// ===============================================================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = (input || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(
  secretBase32: string,
  stepOffset: number = 0,
  timestampMs: number = Date.now()
): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / 30) + stepOffset;
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binaryCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binaryCode % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, rawCode: string): boolean {
  const normalized = (rawCode || '').replace(/\s|-/g, '').trim();
  if (!/^\d{6}$/.test(normalized) || !secretBase32) return false;
  const candidateBuf = Buffer.from(normalized, 'utf8');
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secretBase32, offset);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}

function generateBackupCodes(count: number = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

function ensureWalletInDb(db: OmniAgentJsonDb, userId: string, referredByCode?: string): DbWallet {
  const today = getTodayDateKey();
  const existing = db.wallets[userId];
  if (existing) {
    existing.planTier = normalizeDbPlanTier((existing as any).planTier);
    existing.maxFleetSlots =
      typeof existing.maxFleetSlots === 'number' && Number.isFinite(existing.maxFleetSlots)
        ? Math.max(0, Math.floor(existing.maxFleetSlots))
        : DB_PLAN_TIER_SLOTS[existing.planTier];
    existing.monthlyTokenLimit =
      typeof existing.monthlyTokenLimit === 'number' && Number.isFinite(existing.monthlyTokenLimit) && existing.monthlyTokenLimit > 0
        ? Math.floor(existing.monthlyTokenLimit)
        : DB_MONTHLY_TOKEN_LIMITS[existing.planTier];
    const currentMonth = getCurrentBillingMonth();
    if (existing.topUpsMonthKey !== currentMonth) {
      existing.topUpsThisMonth = 0;
      existing.topUpsMonthKey = currentMonth;
    } else {
      existing.topUpsThisMonth =
        typeof existing.topUpsThisMonth === 'number' && Number.isFinite(existing.topUpsThisMonth)
          ? Math.max(0, Math.floor(existing.topUpsThisMonth))
          : 0;
    }
    if (existing.dailyAdRunsDate !== today) {
      existing.dailyAdRunsUsed = 0;
      existing.dailyAdRunsDate = today;
    } else {
      existing.dailyAdRunsUsed = Math.max(
        0,
        Math.min(FREE_DAILY_WEBSITE_RUNS_LIMIT, Math.floor(Number(existing.dailyAdRunsUsed) || 0))
      );
    }
    const ledgerCount = db.websiteRunsDaily?.[`${userId}::${today}`]?.count || 0;
    const syncedToday = Math.max(
      existing.dailyAdRunsUsed || 0,
      existing.dailyWebsiteRunsDate === today ? Math.floor(Number(existing.dailyWebsiteRunsUsed) || 0) : 0,
      ledgerCount
    );
    existing.dailyAdRunsUsed = Math.min(FREE_DAILY_WEBSITE_RUNS_LIMIT, syncedToday);
    existing.dailyWebsiteRunsUsed = existing.dailyAdRunsUsed;
    existing.dailyAdRunsDate = today;
    existing.dailyWebsiteRunsDate = today;
    if (!db.referrals[existing.referralCode]) {
      db.referrals[existing.referralCode] = {
        referralCode: existing.referralCode,
        ownerUserId: userId,
        invites: [],
        conversions: [],
        totalBonusTokens: existing.referralTokensEarned || 0,
      };
    }
    return existing;
  }

  const now = new Date().toISOString();
  const userRecord = db.users[userId];
  const referralCode = userRecord?.referralCode || generateReferralCode(db);
  const cleanReferredBy = referredByCode ? referredByCode.trim().toUpperCase() : userRecord?.referredBy;
  const ledgerTodayCount = Math.min(
    FREE_DAILY_WEBSITE_RUNS_LIMIT,
    Math.max(0, Math.floor(Number(db.websiteRunsDaily?.[`${userId}::${today}`]?.count || 0)))
  );

  const newWallet: DbWallet = {
    userId,
    planTier: 'free',
    maxFleetSlots: 0,
    referralCode,
    referredBy: cleanReferredBy && cleanReferredBy !== referralCode ? cleanReferredBy : undefined,
    hasMadeFirstQualifyingPurchase: false,
    referralInvitesCount: 0,
    referralConversionsCount: 0,
    referralTokensEarned: 0,
    appTokenBalance: DEFAULT_INITIAL_BALANCE,
    monthlyTokenLimit: 0,
    topUpsThisMonth: 0,
    topUpsMonthKey: getCurrentBillingMonth(),
    lifetimeTokensUsed: 0,
    lifetimeTokensPurchased: 0,
    subscriptionStatus: 'inactive',
    dailyAdRunsUsed: ledgerTodayCount,
    dailyAdRunsDate: today,
    dailyWebsiteRunsUsed: ledgerTodayCount,
    dailyWebsiteRunsDate: today,
    createdAt: now,
    updatedAt: now,
  };

  db.wallets[userId] = newWallet;
  db.referrals[referralCode] = db.referrals[referralCode] || {
    referralCode,
    ownerUserId: userId,
    invites: [],
    conversions: [],
    totalBonusTokens: 0,
  };

  db.ledger[userId] = [];

  if (newWallet.referredBy) {
    const refRecord = db.referrals[newWallet.referredBy] || {
      referralCode: newWallet.referredBy,
      invites: [],
      conversions: [],
      totalBonusTokens: 0,
    };
    if (!refRecord.invites.includes(userId)) {
      refRecord.invites.push(userId);
      if (refRecord.ownerUserId && db.wallets[refRecord.ownerUserId]) {
        db.wallets[refRecord.ownerUserId].referralInvitesCount += 1;
        db.wallets[refRecord.ownerUserId].updatedAt = now;
      }
    }
    db.referrals[newWallet.referredBy] = refRecord;
  }

  return newWallet;
}

function getEffectiveDailyWebsiteRunsUsed(
  db: OmniAgentJsonDb,
  userId: string,
  wallet: DbWallet,
  today: string,
  fingerprintKey?: string
): number {
  const walletAd = wallet.dailyAdRunsDate === today ? Math.floor(Number(wallet.dailyAdRunsUsed) || 0) : 0;
  const walletWeb = wallet.dailyWebsiteRunsDate === today ? Math.floor(Number(wallet.dailyWebsiteRunsUsed) || 0) : 0;
  const userLedger = Math.floor(Number(db.websiteRunsDaily?.[`${userId}::${today}`]?.count || 0));
  const fpLedger = fingerprintKey
    ? Math.floor(Number(db.websiteRunsDaily?.[`${fingerprintKey}::${today}`]?.count || 0))
    : 0;
  return Math.max(0, walletAd, walletWeb, userLedger, fpLedger);
}

export async function getDailyWebsiteRunStatusInDb(
  userId: string,
  fingerprintKey?: string
): Promise<{
  usedToday: number;
  remainingToday: number;
  limit: number;
  maxSteps: number;
  date: string;
  wallet: DbWallet;
}> {
  const db = readJsonDb();
  const today = getTodayDateKey();
  const wallet = ensureWalletInDb(db, userId);
  const usedToday = Math.min(
    FREE_DAILY_WEBSITE_RUNS_LIMIT,
    getEffectiveDailyWebsiteRunsUsed(db, userId, wallet, today, fingerprintKey)
  );
  wallet.dailyWebsiteRunsUsed = usedToday;
  wallet.dailyWebsiteRunsDate = today;
  wallet.dailyAdRunsUsed = usedToday;
  wallet.dailyAdRunsDate = today;
  return {
    usedToday,
    remainingToday: Math.max(0, FREE_DAILY_WEBSITE_RUNS_LIMIT - usedToday),
    limit: FREE_DAILY_WEBSITE_RUNS_LIMIT,
    maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
    date: today,
    wallet,
  };
}

export async function startDailyWebsiteRunInDb(
  userId: string,
  options?: { fingerprintKey?: string; grantPrefix?: string }
): Promise<{
  success: boolean;
  limitReached?: boolean;
  websiteRunGrantId?: string;
  adRunGrantId?: string;
  usedToday: number;
  remainingToday: number;
  limit: number;
  maxSteps: number;
  date: string;
  wallet: DbWallet;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const today = getTodayDateKey();
    const wallet = ensureWalletInDb(db, userId);
    const fingerprintKey = options?.fingerprintKey;

    const usedToday = getEffectiveDailyWebsiteRunsUsed(db, userId, wallet, today, fingerprintKey);
    if (usedToday >= FREE_DAILY_WEBSITE_RUNS_LIMIT) {
      return {
        success: false,
        limitReached: true,
        usedToday: Math.min(FREE_DAILY_WEBSITE_RUNS_LIMIT, usedToday),
        remainingToday: 0,
        limit: FREE_DAILY_WEBSITE_RUNS_LIMIT,
        maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
        date: today,
        wallet,
      };
    }

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const prefix = options?.grantPrefix || 'webrun';
    const websiteRunGrantId = `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
    const nextUsed = usedToday + 1;

    wallet.dailyAdRunsUsed = nextUsed;
    wallet.dailyAdRunsDate = today;
    wallet.dailyWebsiteRunsUsed = nextUsed;
    wallet.dailyWebsiteRunsDate = today;
    wallet.updatedAt = now;
    db.wallets[userId] = wallet;

    db.websiteRunsDaily = db.websiteRunsDaily || {};
    for (const [k, rec] of Object.entries(db.websiteRunsDaily)) {
      if (rec?.dateKey !== today) {
        delete db.websiteRunsDaily[k];
      }
    }
    db.websiteRunsDaily[`${userId}::${today}`] = {
      userId,
      dateKey: today,
      count: nextUsed,
      updatedAt: now,
    };
    if (fingerprintKey) {
      db.websiteRunsDaily[`${fingerprintKey}::${today}`] = {
        userId: fingerprintKey,
        dateKey: today,
        count: nextUsed,
        updatedAt: now,
      };
    }

    const nextGrants: Record<string, DbAdRunGrant> = {};
    for (const [k, g] of Object.entries(db.adRunGrants || {})) {
      if (g.dateKey === today && new Date(g.expiresAt).getTime() >= nowMs) {
        nextGrants[k] = g;
      }
    }
    nextGrants[websiteRunGrantId] = {
      grantId: websiteRunGrantId,
      userId,
      dateKey: today,
      stepsUsed: 0,
      maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
      createdAt: now,
      expiresAt: new Date(nowMs + 30 * 60 * 1000).toISOString(),
    };
    db.adRunGrants = nextGrants;

    writeJsonDb(db);
    await syncWalletToSupabase(wallet);

    return {
      success: true,
      websiteRunGrantId,
      adRunGrantId: websiteRunGrantId,
      usedToday: nextUsed,
      remainingToday: Math.max(0, FREE_DAILY_WEBSITE_RUNS_LIMIT - nextUsed),
      limit: FREE_DAILY_WEBSITE_RUNS_LIMIT,
      maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
      date: today,
      wallet,
    };
  });
}

export async function claimDailyAdRunInDb(userId: string): Promise<{
  success: boolean;
  limitReached?: boolean;
  adRunGrantId?: string;
  usedToday: number;
  remainingToday: number;
  limit: number;
  maxSteps: number;
  wallet: DbWallet;
}> {
  const started = await startDailyWebsiteRunInDb(userId, { grantPrefix: 'adrun' });
  return {
    success: started.success,
    limitReached: started.limitReached,
    adRunGrantId: started.websiteRunGrantId,
    usedToday: started.usedToday,
    remainingToday: started.remainingToday,
    limit: started.limit,
    maxSteps: started.maxSteps,
    wallet: started.wallet,
  };
}

export async function verifyAndConsumeAdRunGrantInDb(input: {
  userId: string;
  grantId?: string | null;
  consumeStep?: boolean;
}): Promise<{
  valid: boolean;
  stepsUsed: number;
  maxSteps: number;
  remainingSteps: number;
  stepsExhausted?: boolean;
  reason?: string;
}> {
  const cleanId = (input.grantId || '').trim();
  if (!cleanId) {
    return {
      valid: false,
      stepsUsed: 0,
      maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
      remainingSteps: 0,
      reason: 'Missing free website run grant ID.',
    };
  }

  return withDbLock(async () => {
    const db = readJsonDb();
    const today = getTodayDateKey();
    const grant = db.adRunGrants?.[cleanId];
    if (!grant) {
      return {
        valid: false,
        stepsUsed: 0,
        maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
        remainingSteps: 0,
        reason: 'Free website run grant not found or expired.',
      };
    }
    if (grant.userId !== input.userId) {
      return {
        valid: false,
        stepsUsed: 0,
        maxSteps: grant.maxSteps || FREE_WEBSITE_RUN_MAX_STEPS,
        remainingSteps: 0,
        reason: 'Website run grant does not belong to this user.',
      };
    }
    if (grant.dateKey !== today || new Date(grant.expiresAt).getTime() < Date.now()) {
      return {
        valid: false,
        stepsUsed: grant.stepsUsed,
        maxSteps: grant.maxSteps || FREE_WEBSITE_RUN_MAX_STEPS,
        remainingSteps: 0,
        reason: 'Website run grant has expired.',
      };
    }

    const maxSteps = grant.maxSteps || FREE_WEBSITE_RUN_MAX_STEPS;
    if (grant.stepsUsed >= maxSteps) {
      return {
        valid: false,
        stepsUsed: grant.stepsUsed,
        maxSteps,
        remainingSteps: 0,
        stepsExhausted: true,
        reason: `This free website automation task has reached its ${maxSteps}-step cap.`,
      };
    }

    if (input.consumeStep) {
      grant.stepsUsed += 1;
      db.adRunGrants[cleanId] = grant;
      writeJsonDb(db);
    }

    return {
      valid: true,
      stepsUsed: grant.stepsUsed,
      maxSteps,
      remainingSteps: Math.max(0, maxSteps - grant.stepsUsed),
    };
  });
}

export const verifyAndConsumeWebsiteRunGrantInDb = verifyAndConsumeAdRunGrantInDb;

function createSessionRecordInDb(
  db: OmniAgentJsonDb,
  user: { id: string; email: string; name: string },
  options?: {
    verified?: boolean;
    provider?: string;
    oldTokensToRevoke?: Array<string | null | undefined>;
    tokenPrefix?: string;
  }
): DbSession {
  if (Array.isArray(options?.oldTokensToRevoke)) {
    for (const oldTok of options.oldTokensToRevoke) {
      if (oldTok && db.sessions[oldTok]) {
        delete db.sessions[oldTok];
      }
    }
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + SESSION_ABSOLUTE_TTL_MS).toISOString();
  const prefix = options?.tokenPrefix || 'omni_sess_';
  const token = `${prefix}${crypto.randomBytes(24).toString('hex')}`;

  const session: DbSession = {
    token,
    userId: user.id,
    email: user.email,
    name: user.name,
    verified: options?.verified ?? true,
    provider: options?.provider || 'email',
    createdAt: nowIso,
    lastActiveAt: nowIso,
    expiresAt,
  };
  db.sessions[token] = session;
  return session;
}

export async function createSessionInDb(
  userId: string,
  options?: {
    email?: string;
    name?: string;
    verified?: boolean;
    provider?: string;
    oldTokensToRevoke?: Array<string | null | undefined>;
    tokenPrefix?: string;
  }
): Promise<DbSession> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const user = db.users[userId];
    const session = createSessionRecordInDb(
      db,
      {
        id: userId,
        email: options?.email || user?.email || `${userId}@omniagent.local`,
        name: options?.name || user?.name || 'Verified Operator',
      },
      options
    );
    writeJsonDb(db);
    if (Array.isArray(options?.oldTokensToRevoke)) {
      const sb = getSupabaseClient();
      if (sb) {
        for (const oldTok of options.oldTokensToRevoke) {
          if (oldTok) {
            try {
              await sb.from('omni_sessions').delete().eq('token', oldTok);
            } catch {}
          }
        }
      }
    }
    await syncSessionToSupabase(session);
    return session;
  });
}

export async function registerUserAccount(input: {
  email: string;
  password: string;
  name?: string;
  referralCode?: string;
  oldTokensToRevoke?: Array<string | null | undefined>;
}): Promise<{
  user: PublicDbUser;
  token: string;
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const email = assertStrictEmailFormat(input.email);
    if (!input.password || input.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    if (getSafeUserIdByEmail(db, email)) {
      throw new DuplicateAccountError();
    }

    const now = new Date().toISOString();
    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const referralCode = generateReferralCode(db);
    const { hash, salt } = hashPassword(input.password);
    const cleanReferredBy = input.referralCode?.trim().toUpperCase();

    const user: DbUser = {
      id: userId,
      email,
      name: (input.name || email.split('@')[0] || 'Agent Operator').trim(),
      passwordHash: hash,
      salt,
      referralCode,
      referredBy: cleanReferredBy && cleanReferredBy !== referralCode ? cleanReferredBy : undefined,
      emailVerified: true,
      createdAt: now,
      twoFactorEnabled: false,
    };

    db.users[userId] = user;
    db.usersByEmail[email] = userId;

    const wallet = ensureWalletInDb(db, userId, user.referredBy);
    const session = createSessionRecordInDb(db, user, {
      verified: true,
      provider: 'email',
      oldTokensToRevoke: input.oldTokensToRevoke,
    });

    writeJsonDb(db);
    await Promise.all([
      syncUserToSupabase(user),
      syncWalletToSupabase(wallet),
      syncSessionToSupabase(session),
      db.ledger[userId]?.[0] ? syncLedgerEntryToSupabase(db.ledger[userId][0]) : Promise.resolve(),
    ]);

    return {
      user: sanitizePublicUser(user),
      token: session.token,
      wallet,
      ledger: db.ledger[userId] || [],
    };
  });
}

export async function authenticateUserAccount(input: {
  email: string;
  password: string;
  oldTokensToRevoke?: Array<string | null | undefined>;
}): Promise<{
  requires2fa?: boolean;
  pending2faToken?: string;
  user: PublicDbUser;
  token?: string;
  wallet?: DbWallet;
  ledger?: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    if (!isValidStrictEmail(input.email)) {
      throw new Error('Please enter a valid email address.');
    }
    const email = input.email.trim().toLowerCase();
    const userId = getSafeUserIdByEmail(db, email);
    const user = userId ? db.users[userId] : undefined;

    if (!user || !verifyPasswordHash(input.password || '', user.salt, user.passwordHash)) {
      throw new Error('Invalid email or password.');
    }

    // Revoke any previous session tokens immediately to eliminate session fixation
    if (Array.isArray(input.oldTokensToRevoke)) {
      for (const oldTok of input.oldTokensToRevoke) {
        if (oldTok && db.sessions[oldTok]) {
          delete db.sessions[oldTok];
        }
      }
    }

    const wallet = ensureWalletInDb(db, user.id);

    if (user.twoFactorEnabled && user.twoFactorSecret) {
      const nowMs = Date.now();
      const pendingToken = `2fa_pend_${crypto.randomBytes(24).toString('hex')}`;
      db.pending2faTokens = db.pending2faTokens || {};
      // Prune expired pending 2FA tokens
      for (const [k, p] of Object.entries(db.pending2faTokens)) {
        if (new Date(p.expiresAt).getTime() < nowMs) {
          delete db.pending2faTokens[k];
        }
      }
      db.pending2faTokens[pendingToken] = {
        token: pendingToken,
        userId: user.id,
        email: user.email,
        name: user.name,
        provider: 'email',
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + PENDING_2FA_TTL_MS).toISOString(),
      };
      writeJsonDb(db);
      return {
        requires2fa: true,
        pending2faToken: pendingToken,
        user: sanitizePublicUser(user),
      };
    }

    // Auto-reset progressive account lockout upon verified password match
    if (db.accountLockouts?.[email]) {
      delete db.accountLockouts[email];
    }
    user.failedAttempts = 0;
    user.lockoutLevel = 0;
    delete user.lockedUntil;
    delete user.lastFailedAt;

    const session = createSessionRecordInDb(db, user, {
      verified: true,
      provider: 'email',
    });

    writeJsonDb(db);
    await Promise.all([syncWalletToSupabase(wallet), syncSessionToSupabase(session)]);

    return {
      requires2fa: false,
      user: sanitizePublicUser(user),
      token: session.token,
      wallet,
      ledger: db.ledger[user.id] || [],
    };
  });
}

export function getProgressiveLockoutDurationMs(lockoutLevel: number): number {
  if (lockoutLevel <= 1) return PROGRESSIVE_LOCKOUT_DURATIONS_MS[0]; // 5 minutes
  if (lockoutLevel === 2) return PROGRESSIVE_LOCKOUT_DURATIONS_MS[1]; // 15 minutes
  if (lockoutLevel === 3) return PROGRESSIVE_LOCKOUT_DURATIONS_MS[2]; // 1 hour
  return PROGRESSIVE_LOCKOUT_DURATIONS_MS[3]; // 24 hours maximum (never permanent)
}

function makeLoginLockoutKey(ip: string | undefined, email: string): string {
  const cleanIp = String(ip || 'unknown').trim().slice(0, 64) || 'unknown';
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  return `${cleanIp}::${cleanEmail}`;
}

export async function isAccountCurrentlyLockedInDb(
  email: string,
  nowMsOverride?: number
): Promise<{
  locked: boolean;
  retryAfterSec?: number;
  lockoutLevel: number;
  failedAttempts: number;
  lockedUntil?: string;
}> {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  if (!cleanEmail) {
    return { locked: false, lockoutLevel: 0, failedAttempts: 0 };
  }
  return withDbLock(async () => {
    const db = readJsonDb();
    const rec = db.accountLockouts?.[cleanEmail];
    const userId = db.usersByEmail?.[cleanEmail];
    const user = userId ? db.users?.[userId] : undefined;

    const lockoutLevel = Number(rec?.lockoutLevel ?? user?.lockoutLevel ?? 0);
    const failedAttempts = Number(rec?.failedAttempts ?? user?.failedAttempts ?? 0);
    const lockedUntil = rec?.lockedUntil || user?.lockedUntil;
    const nowMs = nowMsOverride ?? Date.now();

    if (lockedUntil) {
      const untilMs = new Date(lockedUntil).getTime();
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        return {
          locked: true,
          retryAfterSec: Math.ceil((untilMs - nowMs) / 1000),
          lockoutLevel: Math.max(1, lockoutLevel),
          failedAttempts,
          lockedUntil,
        };
      }
    }

    return { locked: false, lockoutLevel, failedAttempts };
  });
}

export async function recordAccountLoginFailureInDb(
  email: string,
  nowMsOverride?: number
): Promise<{
  locked: boolean;
  failedAttempts: number;
  lockoutLevel: number;
  lockedUntil?: string;
  lockDurationMs?: number;
}> {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  if (!cleanEmail) {
    return { locked: false, failedAttempts: 0, lockoutLevel: 0 };
  }
  return withDbLock(async () => {
    const db = readJsonDb();
    db.accountLockouts = db.accountLockouts || {};
    const nowMs = nowMsOverride ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const existing = db.accountLockouts[cleanEmail];
    const userId = db.usersByEmail?.[cleanEmail];
    const user = userId ? db.users?.[userId] : undefined;

    const prevAttempts = Number(existing?.failedAttempts ?? user?.failedAttempts ?? 0);
    const prevLevel = Number(existing?.lockoutLevel ?? user?.lockoutLevel ?? 0);
    const prevLockedUntil = existing?.lockedUntil || user?.lockedUntil;

    if (prevLockedUntil) {
      const untilMs = new Date(prevLockedUntil).getTime();
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        return {
          locked: true,
          failedAttempts: prevAttempts,
          lockoutLevel: Math.max(1, prevLevel),
          lockedUntil: prevLockedUntil,
          lockDurationMs: untilMs - nowMs,
        };
      }
    }

    const failedAttempts = prevAttempts + 1;
    let lockoutLevel = prevLevel;
    let lockedUntil: string | undefined;
    let lockDurationMs: number | undefined;

    if (prevLevel >= 1) {
      // Subsequent failure after an earlier temporary lock expired -> escalate level (max level 4 = 24h)
      lockoutLevel = Math.min(4, prevLevel + 1);
      lockDurationMs = getProgressiveLockoutDurationMs(lockoutLevel);
      lockedUntil = new Date(nowMs + lockDurationMs).toISOString();
    } else if (failedAttempts >= LOGIN_LOCKOUT_MAX_ATTEMPTS) {
      // 5 consecutive wrong password attempts -> Level 1 (5-minute temporary lock)
      lockoutLevel = 1;
      lockDurationMs = getProgressiveLockoutDurationMs(1);
      lockedUntil = new Date(nowMs + lockDurationMs).toISOString();
    }

    db.accountLockouts[cleanEmail] = {
      failedAttempts,
      lockoutLevel,
      lockedUntil,
      lastFailedAt: nowIso,
    };

    if (user) {
      user.failedAttempts = failedAttempts;
      user.lockoutLevel = lockoutLevel;
      user.lockedUntil = lockedUntil;
      user.lastFailedAt = nowIso;
      db.users[user.id] = user;
    }

    writeJsonDb(db);
    return {
      locked: Boolean(lockedUntil),
      failedAttempts,
      lockoutLevel,
      lockedUntil,
      lockDurationMs,
    };
  });
}

export async function resetAccountLockoutInDb(email: string): Promise<void> {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  if (!cleanEmail) return;
  await withDbLock(async () => {
    const db = readJsonDb();
    let changed = false;
    if (db.accountLockouts?.[cleanEmail]) {
      delete db.accountLockouts[cleanEmail];
      changed = true;
    }
    const userId = db.usersByEmail?.[cleanEmail];
    const user = userId ? db.users?.[userId] : undefined;
    if (user && (user.failedAttempts || user.lockoutLevel || user.lockedUntil || user.lastFailedAt)) {
      user.failedAttempts = 0;
      user.lockoutLevel = 0;
      delete user.lockedUntil;
      delete user.lastFailedAt;
      db.users[user.id] = user;
      changed = true;
    }
    if (changed) {
      writeJsonDb(db);
    }
  });
}

export async function checkLoginLockoutInDb(
  ip: string | undefined,
  email: string,
  nowMsOverride?: number
): Promise<{ locked: boolean; retryAfterSec?: number; lockoutLevel?: number }> {
  const key = makeLoginLockoutKey(ip, email);
  return withDbLock(async () => {
    const db = readJsonDb();
    const rec = db.loginLockouts?.[key];
    if (!rec) return { locked: false, lockoutLevel: 0 };
    const nowMs = nowMsOverride ?? Date.now();
    if (rec.lockedUntil) {
      const untilMs = new Date(rec.lockedUntil).getTime();
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        return {
          locked: true,
          retryAfterSec: Math.ceil((untilMs - nowMs) / 1000),
          lockoutLevel: rec.lockoutLevel || 1,
        };
      }
    }
    return { locked: false, lockoutLevel: rec.lockoutLevel || 0 };
  });
}

export async function recordLoginFailureInDb(
  ip: string | undefined,
  email: string,
  nowMsOverride?: number
): Promise<{ locked: boolean; failedAttempts: number; lockoutLevel: number; lockDurationMs?: number }> {
  const key = makeLoginLockoutKey(ip, email);
  return withDbLock(async () => {
    const db = readJsonDb();
    db.loginLockouts = db.loginLockouts || {};
    const nowMs = nowMsOverride ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    for (const [k, item] of Object.entries(db.loginLockouts)) {
      const lastRef = item.lockedUntil
        ? new Date(item.lockedUntil).getTime()
        : new Date(item.lastFailedAt || item.firstAttemptAt).getTime();
      // Only prune very stale inactive entries (> 48 hours idle)
      if (!Number.isFinite(lastRef) || nowMs - lastRef > 48 * 60 * 60 * 1000) {
        delete db.loginLockouts[k];
      }
    }

    const existing = db.loginLockouts[key];
    const prevLevel = Number(existing?.lockoutLevel ?? 0);
    const prevAttempts = Number(existing?.failedAttempts ?? 0);

    if (existing?.lockedUntil) {
      const untilMs = new Date(existing.lockedUntil).getTime();
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        return {
          locked: true,
          failedAttempts: prevAttempts,
          lockoutLevel: Math.max(1, prevLevel),
          lockDurationMs: untilMs - nowMs,
        };
      }
    }

    const failedAttempts = prevAttempts + 1;
    let lockoutLevel = prevLevel;
    let lockedUntil: string | undefined;
    let lockDurationMs: number | undefined;

    if (prevLevel >= 1) {
      lockoutLevel = Math.min(4, prevLevel + 1);
      lockDurationMs = getProgressiveLockoutDurationMs(lockoutLevel);
      lockedUntil = new Date(nowMs + lockDurationMs).toISOString();
    } else if (failedAttempts >= LOGIN_LOCKOUT_MAX_ATTEMPTS) {
      lockoutLevel = 1;
      lockDurationMs = getProgressiveLockoutDurationMs(1);
      lockedUntil = new Date(nowMs + lockDurationMs).toISOString();
    }

    db.loginLockouts[key] = {
      key,
      failedAttempts,
      lockoutLevel,
      firstAttemptAt: existing?.firstAttemptAt || nowIso,
      lastFailedAt: nowIso,
      lockedUntil,
    };
    writeJsonDb(db);
    return {
      locked: Boolean(lockedUntil),
      failedAttempts,
      lockoutLevel,
      lockDurationMs,
    };
  });
}

export async function clearLoginFailuresInDb(ip: string | undefined, email: string): Promise<void> {
  const key = makeLoginLockoutKey(ip, email);
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  await withDbLock(async () => {
    const db = readJsonDb();
    let changed = false;
    if (db.loginLockouts?.[key]) {
      delete db.loginLockouts[key];
      changed = true;
    }
    if (cleanEmail && db.accountLockouts?.[cleanEmail]) {
      delete db.accountLockouts[cleanEmail];
      changed = true;
    }
    if (cleanEmail) {
      const userId = db.usersByEmail?.[cleanEmail];
      const user = userId ? db.users?.[userId] : undefined;
      if (user && (user.failedAttempts || user.lockoutLevel || user.lockedUntil || user.lastFailedAt)) {
        user.failedAttempts = 0;
        user.lockoutLevel = 0;
        delete user.lockedUntil;
        delete user.lastFailedAt;
        db.users[user.id] = user;
        changed = true;
      }
    }
    if (changed) {
      writeJsonDb(db);
    }
  });
}

export async function getIdempotencyRecordInDb(
  scopedKey: string
): Promise<DbIdempotencyRecord | null> {
  if (!scopedKey) return null;
  return withDbLock(async () => {
    const db = readJsonDb();
    const record = db.processedIdempotencyKeys?.[scopedKey];
    if (!record) return null;
    const ageMs = Date.now() - new Date(record.createdAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs > IDEMPOTENCY_RECORD_TTL_MS) {
      delete db.processedIdempotencyKeys[scopedKey];
      writeJsonDb(db);
      return null;
    }
    return record;
  });
}

export async function saveIdempotencyRecordInDb(
  scopedKey: string,
  status: number,
  body: any,
  userId?: string
): Promise<void> {
  if (!scopedKey) return;
  await withDbLock(async () => {
    const db = readJsonDb();
    db.processedIdempotencyKeys = db.processedIdempotencyKeys || {};
    const nowMs = Date.now();
    for (const [k, rec] of Object.entries(db.processedIdempotencyKeys)) {
      if (nowMs - new Date(rec.createdAt).getTime() > IDEMPOTENCY_RECORD_TTL_MS) {
        delete db.processedIdempotencyKeys[k];
      }
    }
    const keys = Object.keys(db.processedIdempotencyKeys);
    if (keys.length >= 500) {
      keys
        .sort(
          (a, b) =>
            new Date(db.processedIdempotencyKeys[a].createdAt).getTime() -
            new Date(db.processedIdempotencyKeys[b].createdAt).getTime()
        )
        .slice(0, keys.length - 450)
        .forEach((k) => delete db.processedIdempotencyKeys[k]);
    }
    db.processedIdempotencyKeys[scopedKey] = {
      status,
      body,
      userId,
      createdAt: new Date(nowMs).toISOString(),
    };
    writeJsonDb(db);
  });
}

export async function createPasswordResetTokenInDb(email: string): Promise<{
  found: boolean;
  rawToken?: string;
  userId?: string;
  email?: string;
  expiresAt?: string;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.passwordResetTokens = db.passwordResetTokens || {};
    const nowMs = Date.now();

    // Prune expired or consumed reset tokens
    for (const [k, rec] of Object.entries(db.passwordResetTokens)) {
      if (rec.used || new Date(rec.expiresAt).getTime() <= nowMs) {
        delete db.passwordResetTokens[k];
      }
    }

    if (!isValidStrictEmail(email)) {
      return { found: false };
    }
    const cleanEmail = email.trim().toLowerCase();
    const userId = getSafeUserIdByEmail(db, cleanEmail);
    const user = userId ? db.users[userId] : undefined;
    if (!user) {
      writeJsonDb(db);
      return { found: false };
    }

    // Invalidate any prior unused reset tokens for this user
    for (const [k, rec] of Object.entries(db.passwordResetTokens)) {
      if (rec.userId === user.id) {
        delete db.passwordResetTokens[k];
      }
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(nowMs + PASSWORD_RESET_TTL_MS).toISOString();

    db.passwordResetTokens[tokenHash] = {
      tokenHash,
      userId: user.id,
      email: user.email,
      expiresAt,
      used: false,
      createdAt: new Date(nowMs).toISOString(),
    };
    writeJsonDb(db);

    return {
      found: true,
      rawToken,
      userId: user.id,
      email: user.email,
      expiresAt,
    };
  });
}

export async function resetPasswordWithTokenInDb(input: {
  token: string;
  newPassword: string;
}): Promise<{
  user: PublicDbUser;
  token: string;
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  const cleanToken = (input.token || '').trim();
  const cleanPassword = input.newPassword || '';
  if (!cleanToken) {
    throw new Error('Password reset token is required.');
  }
  if (cleanPassword.length < 6 || cleanPassword.length > 128) {
    throw new Error('New password must be between 6 and 128 characters.');
  }

  let updatedUserForSupabase: DbUser | null = null;
  let newSessionForSupabase: DbSession | null = null;
  let walletForSupabase: DbWallet | null = null;

  const result = await withDbLock(async () => {
    const db = readJsonDb();
    db.passwordResetTokens = db.passwordResetTokens || {};
    const tokenHash = crypto.createHash('sha256').update(cleanToken).digest('hex');
    const record = db.passwordResetTokens[tokenHash];

    if (!record || record.used || new Date(record.expiresAt).getTime() <= Date.now()) {
      throw new Error('Invalid or expired password reset link. Please request a new reset link.');
    }

    const user = db.users[record.userId];
    if (!user) {
      record.used = true;
      writeJsonDb(db);
      throw new Error('Account associated with this reset link no longer exists.');
    }

    // Hash new password with fresh 16-byte random salt and 64-byte scrypt key
    const { hash, salt } = hashPassword(cleanPassword);
    user.passwordHash = hash;
    user.salt = salt;
    db.users[user.id] = user;

    // Mark reset token single-use consumed
    record.used = true;
    db.passwordResetTokens[tokenHash] = record;

    // Revoke ALL existing sessions, refresh families, & pending 2FA challenges for this user
    for (const [sessTok, sess] of Object.entries(db.sessions || {})) {
      if (sess.userId === user.id) {
        delete db.sessions[sessTok];
      }
    }
    for (const [rtHash, rtRec] of Object.entries(db.refreshTokens || {})) {
      if (rtRec.userId === user.id) {
        rtRec.revoked = true;
        db.refreshTokens[rtHash] = rtRec;
      }
    }
    for (const [pendTok, pend] of Object.entries(db.pending2faTokens || {})) {
      if (pend.userId === user.id) {
        delete db.pending2faTokens[pendTok];
      }
    }

    const wallet = ensureWalletInDb(db, user.id, user.referredBy);
    const session = createSessionRecordInDb(db, user, {
      verified: true,
      provider: 'email',
    });

    writeJsonDb(db);
    updatedUserForSupabase = user;
    newSessionForSupabase = session;
    walletForSupabase = wallet;

    return {
      user: sanitizePublicUser(user),
      token: session.token,
      wallet,
      ledger: (db.ledger[user.id] || []).slice(-150),
    };
  });

  // Sync updated credentials & revoke old sessions in Supabase outside JSON file lock
  const sb = getSupabaseClient();
  if (sb && updatedUserForSupabase && newSessionForSupabase && walletForSupabase) {
    try {
      await sb.from('omni_sessions').delete().eq('user_id', (updatedUserForSupabase as DbUser).id);
    } catch {}
    await Promise.all([
      syncUserToSupabase(updatedUserForSupabase),
      syncWalletToSupabase(walletForSupabase),
      syncSessionToSupabase(newSessionForSupabase),
    ]);
    try {
      await sb.auth.admin.updateUserById((updatedUserForSupabase as DbUser).id, {
        password: cleanPassword,
      });
    } catch {}
  }

  return result;
}

export async function generateTwoFactorSetupInDb(
  userId: string,
  fallbackInfo?: { email?: string; name?: string }
): Promise<{
  secret: string;
  otpauthUrl: string;
  backupCodes: string[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    let user = db.users[userId];
    if (!user) {
      const referralCode = db.wallets[userId]?.referralCode || generateReferralCode(db);
      const email = (fallbackInfo?.email || `${userId}@omniagent.local`).trim().toLowerCase();
      user = {
        id: userId,
        email,
        name: fallbackInfo?.name || 'Verified Operator',
        passwordHash: '',
        salt: '',
        referralCode,
        createdAt: new Date().toISOString(),
        twoFactorEnabled: false,
      };
      db.users[userId] = user;
      if (email) db.usersByEmail[email] = userId;
    }

    const secret = base32Encode(crypto.randomBytes(20));
    const backupCodes = generateBackupCodes(8);
    user.pendingTwoFactorSecret = encryptSensitiveField(secret);
    user.pendingTwoFactorBackupCodes = backupCodes;
    db.users[userId] = user;
    writeJsonDb(db);

    const accountLabel = encodeURIComponent(user.email || user.id);
    const otpauthUrl = `otpauth://totp/OmniAgent:${accountLabel}?secret=${secret}&issuer=OmniAgent`;

    return {
      secret,
      otpauthUrl,
      backupCodes,
    };
  });
}

export async function enableTwoFactorInDb(input: {
  userId: string;
  code: string;
  oldTokensToRevoke?: Array<string | null | undefined>;
}): Promise<{
  enabled: boolean;
  backupCodes: string[];
  token: string;
  user: PublicDbUser & { isVerified: boolean };
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const user = db.users[input.userId];
    const storedPendingSecret = user?.pendingTwoFactorSecret || user?.twoFactorSecret;
    if (!user || !storedPendingSecret) {
      throw new Error('No 2FA setup in progress. Click "Enable 2FA" to generate a setup secret first.');
    }
    const plainSecret = decryptSensitiveField(storedPendingSecret);

    if (!verifyTotpCode(plainSecret, input.code)) {
      throw new Error('Invalid 6-digit authenticator code. Check your device clock and try again.');
    }

    const backupCodes =
      user.pendingTwoFactorBackupCodes && user.pendingTwoFactorBackupCodes.length > 0
        ? user.pendingTwoFactorBackupCodes
        : generateBackupCodes(8);

    user.twoFactorEnabled = true;
    user.twoFactorSecret = encryptSensitiveField(plainSecret);
    user.twoFactorBackupCodes = backupCodes;
    delete user.pendingTwoFactorSecret;
    delete user.pendingTwoFactorBackupCodes;
    db.users[user.id] = user;

    // Revoke all existing sessions & refresh families for this user when 2FA is enabled
    for (const [sessTok, sess] of Object.entries(db.sessions || {})) {
      if (sess.userId === user.id) {
        delete db.sessions[sessTok];
      }
    }
    for (const [rtHash, rtRec] of Object.entries(db.refreshTokens || {})) {
      if (rtRec.userId === user.id) {
        rtRec.revoked = true;
        db.refreshTokens[rtHash] = rtRec;
      }
    }

    const wallet = ensureWalletInDb(db, user.id, user.referredBy);
    const session = createSessionRecordInDb(db, user, {
      verified: true,
      provider: 'email',
      oldTokensToRevoke: input.oldTokensToRevoke,
    });
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.from('omni_sessions').delete().eq('user_id', user.id);
      } catch {}
    }
    await syncSessionToSupabase(session);

    return {
      enabled: true,
      backupCodes,
      token: session.token,
      user: {
        ...sanitizePublicUser(user),
        isVerified: true,
      },
      wallet,
      ledger: (db.ledger[user.id] || []).slice(-150),
    };
  });
}

export async function createPending2faChallengeForUserInDb(input: {
  userId: string;
  provider?: string;
  oldTokensToRevoke?: Array<string | null | undefined>;
}): Promise<{
  requires2fa: boolean;
  pending2faToken?: string;
  user?: PublicDbUser;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const user = db.users[input.userId];
    if (!user || !user.twoFactorEnabled || !user.twoFactorSecret) {
      return { requires2fa: false };
    }

    if (Array.isArray(input.oldTokensToRevoke)) {
      for (const oldTok of input.oldTokensToRevoke) {
        if (oldTok && db.sessions[oldTok]) {
          delete db.sessions[oldTok];
        }
      }
    }

    const nowMs = Date.now();
    const pendingToken = `2fa_pend_${crypto.randomBytes(24).toString('hex')}`;
    db.pending2faTokens = db.pending2faTokens || {};
    for (const [k, p] of Object.entries(db.pending2faTokens)) {
      if (new Date(p.expiresAt).getTime() < nowMs) {
        delete db.pending2faTokens[k];
      }
    }
    db.pending2faTokens[pendingToken] = {
      token: pendingToken,
      userId: user.id,
      email: user.email,
      name: user.name,
      provider: input.provider || 'email',
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + PENDING_2FA_TTL_MS).toISOString(),
    };
    writeJsonDb(db);

    return {
      requires2fa: true,
      pending2faToken: pendingToken,
      user: sanitizePublicUser(user),
    };
  });
}

export async function verifyTwoFactorChallengeInDb(input: {
  pending2faToken: string;
  code: string;
  oldTokensToRevoke?: Array<string | null | undefined>;
}): Promise<{
  token: string;
  user: PublicDbUser & { isVerified: boolean; provider: string; emailConfirmedAt: string };
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
  usedBackupCode: boolean;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const cleanToken = (input.pending2faToken || '').trim();
    const challenge = db.pending2faTokens?.[cleanToken];
    if (!challenge || new Date(challenge.expiresAt).getTime() < Date.now()) {
      if (challenge) {
        delete db.pending2faTokens[cleanToken];
        writeJsonDb(db);
      }
      throw new Error('2FA verification challenge expired or invalid. Please sign in again.');
    }

    const user = db.users[challenge.userId];
    if (!user || !user.twoFactorEnabled || !user.twoFactorSecret) {
      throw new Error('Two-factor authentication is not enabled for this account.');
    }

    const rawCode = (input.code || '').trim();
    const decryptedSecret = decryptSensitiveField(user.twoFactorSecret);
    const totpValid = verifyTotpCode(decryptedSecret, rawCode);
    let usedBackupCode = false;

    if (!totpValid) {
      const normalizedBackup = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const backupList = Array.isArray(user.twoFactorBackupCodes) ? user.twoFactorBackupCodes : [];
      const matchedIdx = backupList.findIndex(
        (b) => b.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedBackup && normalizedBackup.length >= 6
      );
      if (matchedIdx === -1) {
        throw new Error('Invalid 2FA verification code or recovery code.');
      }
      usedBackupCode = true;
      backupList.splice(matchedIdx, 1);
      user.twoFactorBackupCodes = backupList;
      db.users[user.id] = user;
    }

    delete db.pending2faTokens[cleanToken];
    const wallet = ensureWalletInDb(db, user.id, user.referredBy);
    const provider = challenge.provider || 'email';
    const session = createSessionRecordInDb(db, user, {
      verified: true,
      provider,
      tokenPrefix: provider === 'passkey' ? 'omni_sess_pk_' : 'omni_sess_',
      oldTokensToRevoke: input.oldTokensToRevoke,
    });
    writeJsonDb(db);

    await Promise.all([syncWalletToSupabase(wallet), syncSessionToSupabase(session)]);

    return {
      token: session.token,
      user: {
        ...sanitizePublicUser(user),
        isVerified: true,
        provider,
        emailConfirmedAt: user.createdAt || new Date().toISOString(),
      },
      wallet,
      ledger: (db.ledger[user.id] || []).slice(-150),
      usedBackupCode,
    };
  });
}

export async function getSessionContext(token?: string | null): Promise<{
  authenticated: boolean;
  verified?: boolean;
  user?: PublicDbUser & {
    isVerified?: boolean;
    provider?: string;
  };
}> {
  if (!token) return { authenticated: false };
  const nowMs = Date.now();
  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { data: sbSession } = await sb
        .from('omni_sessions')
        .select('*')
        .eq('token', token)
        .maybeSingle();
      if (sbSession && new Date(sbSession.expires_at).getTime() >= nowMs) {
        const lastActiveMs = new Date(sbSession.last_active_at || sbSession.created_at).getTime();
        if (Number.isFinite(lastActiveMs) && nowMs - lastActiveMs > SESSION_IDLE_TTL_MS) {
          await sb.from('omni_sessions').delete().eq('token', token);
        } else {
          const { data: sbUser } = await sb
            .from('omni_users')
            .select('id,email,name,referral_code,referred_by,created_at')
            .eq('id', sbSession.user_id)
            .maybeSingle();
          if (sbUser) {
            const dbLocal = readJsonDb();
            const localUser = dbLocal.users[sbUser.id];
            const isVerifiedSess = token.startsWith('omni_sess_pk_') || Boolean(sbSession.verified);
            return {
              authenticated: true,
              verified: isVerifiedSess,
              user: {
                id: sbUser.id,
                email: sbUser.email,
                name: sbUser.name,
                referralCode: sbUser.referral_code,
                referredBy: sbUser.referred_by || undefined,
                createdAt: sbUser.created_at,
                twoFactorEnabled: Boolean(localUser?.twoFactorEnabled && localUser?.twoFactorSecret),
                isVerified: isVerifiedSess,
                provider: sbSession.provider || (token.startsWith('omni_sess_pk_') ? 'passkey' : 'email'),
              },
            };
          }
        }
      }
    } catch {}
  }

  const db = readJsonDb();
  const sess = db.sessions[token];
  if (!sess) return { authenticated: false };

  const expiresMs = new Date(sess.expiresAt).getTime();
  const lastActiveMs = new Date(sess.lastActiveAt || sess.createdAt).getTime();
  const isAbsExpired = !Number.isFinite(expiresMs) || expiresMs < nowMs;
  const isIdleExpired = !Number.isFinite(lastActiveMs) || nowMs - lastActiveMs > SESSION_IDLE_TTL_MS;

  if (isAbsExpired || isIdleExpired) {
    await withDbLock(async () => {
      const latest = readJsonDb();
      delete latest.sessions[token];
      writeJsonDb(latest);
    });
    return { authenticated: false };
  }

  // Slide idle activity timestamp (updates at most once per 60s to minimize disk writes)
  if (nowMs - lastActiveMs >= 60_000) {
    await withDbLock(async () => {
      const latest = readJsonDb();
      if (latest.sessions[token]) {
        latest.sessions[token].lastActiveAt = new Date(nowMs).toISOString();
        writeJsonDb(latest);
      }
    });
  }

  const user = db.users[sess.userId];
  const isVerifiedSess = Boolean(sess.verified) || token.startsWith('omni_sess_pk_');
  if (!user) {
    return {
      authenticated: true,
      verified: isVerifiedSess,
      user: {
        id: sess.userId,
        email: sess.email,
        name: sess.name,
        referralCode: db.wallets[sess.userId]?.referralCode || 'OMNI-USER',
        createdAt: sess.createdAt,
        twoFactorEnabled: false,
        isVerified: isVerifiedSess,
        provider: sess.provider || (token.startsWith('omni_sess_pk_') ? 'passkey' : 'email'),
      },
    };
  }
  return {
    authenticated: true,
    verified: isVerifiedSess,
    user: {
      ...sanitizePublicUser(user),
      isVerified: isVerifiedSess,
      provider: sess.provider || (token.startsWith('omni_sess_pk_') ? 'passkey' : 'email'),
    },
  };
}

export interface VerifiedSupabaseUserInfo {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  provider?: string;
  emailConfirmedAt?: string | null;
  referredBy?: string;
  createdAt: string;
}

export function assertStrongJwtStructure(token: string): { ok: true } | { ok: false; algNone?: boolean; reason: string } {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'Malformed JWT token structure.' };
  }
  try {
    const headerJson = Buffer.from(parts[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const header = JSON.parse(headerJson);
    const alg = typeof header?.alg === 'string' ? header.alg.trim().toLowerCase() : '';
    if (!alg || alg === 'none') {
      return {
        ok: false,
        algNone: true,
        reason: 'Unsigned JWT tokens (alg="none") are strictly prohibited.',
      };
    }
    if (!parts[2] || parts[2].trim().length === 0) {
      return {
        ok: false,
        algNone: true,
        reason: 'JWT signature segment cannot be empty.',
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Malformed JWT header.' };
  }
}

export async function verifySupabaseAccessToken(token?: string | null): Promise<{
  configured: boolean;
  valid: boolean;
  verified: boolean;
  algNoneRejected?: boolean;
  user?: VerifiedSupabaseUserInfo;
  error?: string;
}> {
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    return {
      configured: Boolean(getSupabaseAuthVerifierClient()),
      valid: false,
      verified: false,
      error: 'Missing Bearer access token.',
    };
  }

  const jwtCheck = assertStrongJwtStructure(cleanToken);
  if (!jwtCheck.ok) {
    return {
      configured: Boolean(getSupabaseAuthVerifierClient()),
      valid: false,
      verified: false,
      algNoneRejected: Boolean(jwtCheck.algNone),
      error: jwtCheck.reason,
    };
  }

  const sb = getSupabaseAuthVerifierClient();
  if (!sb) {
    return {
      configured: false,
      valid: false,
      verified: false,
      error: 'Supabase authentication is not configured on the server (set SUPABASE_URL & VITE_SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY).',
    };
  }

  try {
    const { data, error } = await sb.auth.getUser(cleanToken);
    if (error || !data?.user) {
      return {
        configured: true,
        valid: false,
        verified: false,
        error: error?.message || 'Invalid or expired Supabase access token.',
      };
    }

    const u = data.user;
    const emailConfirmedAt = u.email_confirmed_at || u.confirmed_at || null;
    const isVerified = Boolean(u.email_confirmed_at);
    const meta = u.user_metadata || {};
    const appMeta = u.app_metadata || {};
    const email = u.email || '';

    return {
      configured: true,
      valid: true,
      verified: isVerified,
      user: {
        id: u.id,
        email,
        name: String(
          meta.full_name ||
            meta.name ||
            meta.user_name ||
            meta.preferred_username ||
            (email ? email.split('@')[0] : 'Verified Operator')
        ),
        avatarUrl:
          typeof meta.avatar_url === 'string' && meta.avatar_url
            ? meta.avatar_url
            : typeof meta.picture === 'string' && meta.picture
            ? meta.picture
            : undefined,
        provider:
          typeof appMeta.provider === 'string' && appMeta.provider
            ? appMeta.provider
            : Array.isArray(appMeta.providers) && appMeta.providers[0]
            ? String(appMeta.providers[0])
            : 'email',
        emailConfirmedAt,
        referredBy: typeof meta.referral_code === 'string' ? meta.referral_code : undefined,
        createdAt: u.created_at || new Date().toISOString(),
      },
      error: isVerified ? undefined : 'Email address has not been verified yet.',
    };
  } catch (err: any) {
    return {
      configured: true,
      valid: false,
      verified: false,
      error: err?.message || 'Failed verifying Supabase session token.',
    };
  }
}

export async function ensureSupabaseUserWallet(supaUser: VerifiedSupabaseUserInfo): Promise<{
  user: PublicDbUser & {
    emailConfirmedAt?: string | null;
    isVerified: boolean;
    avatarUrl?: string;
    provider?: string;
  };
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  if (!supaUser.emailConfirmedAt) {
    throw new Error('Verified email confirmation is required before linking an OAuth account.');
  }

  return withDbLock(async () => {
    const db = readJsonDb();
    let userRecord = db.users[supaUser.id];
    const cleanEmail = (supaUser.email || '').trim().toLowerCase();
    let userChanged = false;

    // Account Pre-Hijacking Defense:
    // Never silently merge/overwrite a verified account or allow an unverified pre-created stub to capture an OAuth login
    if (cleanEmail && db.usersByEmail[cleanEmail] && db.usersByEmail[cleanEmail] !== supaUser.id) {
      const existingOwnerId = db.usersByEmail[cleanEmail];
      const existingOwner = db.users[existingOwnerId];
      if (existingOwner && existingOwner.emailVerified === false) {
        delete db.users[existingOwnerId];
        delete db.usersByEmail[cleanEmail];
      } else if (existingOwner && existingOwner.passwordHash) {
        throw new Error(
          'An existing verified email/password account already uses this email. Sign in with that account first.'
        );
      }
    }

    if (!userRecord) {
      const referralCode = generateReferralCode(db);
      const cleanRefBy = supaUser.referredBy?.trim().toUpperCase();
      userRecord = {
        id: supaUser.id,
        email: cleanEmail || `${supaUser.id}@oauth.local`,
        name: supaUser.name || 'Verified Operator',
        passwordHash: '',
        salt: '',
        referralCode,
        referredBy: cleanRefBy && cleanRefBy !== referralCode ? cleanRefBy : undefined,
        emailVerified: true,
        createdAt: supaUser.createdAt || new Date().toISOString(),
        twoFactorEnabled: false,
      };
      db.users[supaUser.id] = userRecord;
      if (cleanEmail) {
        db.usersByEmail[cleanEmail] = supaUser.id;
      }
      userChanged = true;
    } else if (
      (supaUser.name && userRecord.name !== supaUser.name) ||
      (cleanEmail && userRecord.email !== cleanEmail) ||
      userRecord.emailVerified !== true
    ) {
      userRecord.name = supaUser.name || userRecord.name;
      if (cleanEmail) userRecord.email = cleanEmail;
      userRecord.emailVerified = true;
      db.users[supaUser.id] = userRecord;
      userChanged = true;
    }

    const walletExisted = Boolean(db.wallets[supaUser.id]);
    const wallet = ensureWalletInDb(db, supaUser.id, userRecord.referredBy);

    if (userChanged || !walletExisted) {
      writeJsonDb(db);
      const syncTasks: Promise<unknown>[] = [syncWalletToSupabase(wallet)];
      if (userChanged) syncTasks.push(syncUserToSupabase(userRecord));
      if (!walletExisted && db.ledger[supaUser.id]?.[0]) {
        syncTasks.push(syncLedgerEntryToSupabase(db.ledger[supaUser.id][0]));
      }
      await Promise.all(syncTasks);
    }

    return {
      user: {
        ...sanitizePublicUser(userRecord),
        emailConfirmedAt: supaUser.emailConfirmedAt,
        isVerified: Boolean(supaUser.emailConfirmedAt),
        avatarUrl: supaUser.avatarUrl,
        provider: supaUser.provider,
      },
      wallet,
      ledger: (db.ledger[supaUser.id] || []).slice(-150),
    };
  });
}

export async function revokeSessionInDb(token?: string | null): Promise<void> {
  if (!token) return;
  const sb = getSupabaseClient();
  if (sb) {
    try {
      await sb.from('omni_sessions').delete().eq('token', token);
    } catch {}
  }
  await withDbLock(async () => {
    const db = readJsonDb();
    if (db.sessions[token]) {
      delete db.sessions[token];
      writeJsonDb(db);
    }
  });
}

export const revokeSession = revokeSessionInDb;

export async function revokeAllUserSessionsInDb(
  userId: string,
  exceptToken?: string | null
): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    try {
      if (exceptToken) {
        await sb.from('omni_sessions').delete().eq('user_id', userId).neq('token', exceptToken);
      } else {
        await sb.from('omni_sessions').delete().eq('user_id', userId);
      }
    } catch {}
  }
  await withDbLock(async () => {
    const db = readJsonDb();
    let changed = false;
    for (const [tok, sess] of Object.entries(db.sessions || {})) {
      if (sess.userId === userId && (!exceptToken || tok !== exceptToken)) {
        delete db.sessions[tok];
        changed = true;
      }
    }
    if (changed) writeJsonDb(db);
  });
}

export async function getWalletAndLedger(userId: string): Promise<{
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existed = Boolean(db.wallets[userId]);
    const wallet = ensureWalletInDb(db, userId);
    if (!existed) {
      writeJsonDb(db);
      await syncWalletToSupabase(wallet);
      if (db.ledger[userId]?.[0]) {
        await syncLedgerEntryToSupabase(db.ledger[userId][0]);
      }
    }
    return {
      wallet,
      ledger: (db.ledger[userId] || []).slice(-150),
    };
  });
}

export async function preflightQuotaCheck(
  userId: string,
  _prompt: string,
  estimatedBuffer: number = PROMPT_PLANNING_TOKEN_COST,
  exactRequiredTokens?: number
): Promise<{
  allowed: boolean;
  estimatedTokens: number;
  currentBalance: number;
  shortageTokens: number;
  shortageUsd: number;
  wallet: DbWallet;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existed = Boolean(db.wallets[userId]);
    const wallet = ensureWalletInDb(db, userId);
    if (!existed) {
      writeJsonDb(db);
    }

    const requiredTokens =
      typeof exactRequiredTokens === 'number' && exactRequiredTokens > 0
        ? Math.round(exactRequiredTokens)
        : Math.max(1, Math.round(estimatedBuffer || PROMPT_PLANNING_TOKEN_COST));
    const allowed = wallet.appTokenBalance >= requiredTokens && wallet.appTokenBalance > 0;
    const shortageTokens = allowed ? 0 : Math.max(0, requiredTokens - wallet.appTokenBalance);

    return {
      allowed,
      estimatedTokens: requiredTokens,
      currentBalance: wallet.appTokenBalance,
      shortageTokens,
      shortageUsd: Number((shortageTokens / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
      wallet,
    };
  });
}

export async function deductQuotaFromDb(input: {
  userId: string;
  workflowName?: string;
  tokenCount: number;
  promptSnippet?: string;
  stepsCount?: number;
  requireFullAmount?: boolean;
}): Promise<{
  success: boolean;
  allowed: boolean;
  tokensDeducted: number;
  remainingBalance: number;
  dollarDeducted: number;
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const wallet = ensureWalletInDb(db, input.userId);
    const requestedTokens = Math.max(1, Math.round(Number(input.tokenCount) || EXECUTION_STEP_TOKEN_COST));

    if (
      wallet.appTokenBalance <= 0 ||
      (input.requireFullAmount && wallet.appTokenBalance < requestedTokens)
    ) {
      return {
        success: false,
        allowed: false,
        tokensDeducted: 0,
        remainingBalance: wallet.appTokenBalance,
        dollarDeducted: 0,
        wallet,
        ledger: (db.ledger[input.userId] || []).slice(-150),
      };
    }

    const actualDeducted = Math.min(wallet.appTokenBalance, requestedTokens);
    const now = new Date().toISOString();
    wallet.appTokenBalance = Math.max(0, wallet.appTokenBalance - actualDeducted);
    wallet.lifetimeTokensUsed += actualDeducted;
    wallet.updatedAt = now;
    db.wallets[input.userId] = wallet;

    const dollarEquivalent = Number((actualDeducted / SERVER_TOKENS_PER_DOLLAR).toFixed(4));
    const entry: DbLedgerEntry = {
      id: `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userId: input.userId,
      timestamp: now,
      type: 'AUTOMATION_RUN',
      workflowName: input.workflowName || 'Phone Automation Task',
      tokensDelta: -actualDeducted,
      balanceAfter: wallet.appTokenBalance,
      dollarEquivalent,
      reference: `steps:${input.stepsCount || 1}`,
      metadata: {
        promptSnippet: input.promptSnippet ? input.promptSnippet.slice(0, 70) : undefined,
        stepsCount: input.stepsCount,
        provider: 'OmniAgent Server Quota Ledger',
      },
    };

    const existingLedger = db.ledger[input.userId] || [];
    db.ledger[input.userId] = [...existingLedger, entry].slice(-150);

    writeJsonDb(db);
    await Promise.all([syncWalletToSupabase(wallet), syncLedgerEntryToSupabase(entry)]);

    return {
      success: true,
      allowed: true,
      tokensDeducted: actualDeducted,
      remainingBalance: wallet.appTokenBalance,
      dollarDeducted: dollarEquivalent,
      wallet,
      ledger: db.ledger[input.userId],
    };
  });
}

function findReferrerWalletId(db: OmniAgentJsonDb, referrerCode: string): string | null {
  const normalized = referrerCode.trim().toUpperCase();
  const refRecord = db.referrals[normalized];
  if (refRecord?.ownerUserId && db.wallets[refRecord.ownerUserId]) {
    return refRecord.ownerUserId;
  }
  for (const w of Object.values(db.wallets)) {
    if (w.referralCode.toUpperCase() === normalized) {
      return w.userId;
    }
  }
  return null;
}

export async function creditQuotaInDb(input: {
  userId: string;
  amountInDollars: number;
  paymentReference?: string;
  packageName?: string;
  provider?: string;
}): Promise<{
  success: boolean;
  deduplicated?: boolean;
  tokensAdded: number;
  newBalance: number;
  newDollarValue: number;
  referralBonusTriggered: boolean;
  wallet: DbWallet;
  ledger: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const maybeEmail = input.userId.trim().toLowerCase();
    const safeMappedId =
      isValidStrictEmail(maybeEmail) ? getSafeUserIdByEmail(db, maybeEmail) : undefined;
    const resolvedUserId = safeMappedId || input.userId;

    const wallet = ensureWalletInDb(db, resolvedUserId);

    if (input.paymentReference && db.processedPaymentRefs[input.paymentReference]) {
      return {
        success: true,
        deduplicated: true,
        tokensAdded: 0,
        newBalance: wallet.appTokenBalance,
        newDollarValue: Number((wallet.appTokenBalance / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
        referralBonusTriggered: false,
        wallet,
        ledger: (db.ledger[resolvedUserId] || []).slice(-150),
      };
    }

    const dollars = Number(input.amountInDollars);
    const pkgClean = (input.packageName || '').trim().toLowerCase();
    const isRolloverTopup =
      pkgClean === 'pack_topup_15m' ||
      pkgClean.includes('rollover') ||
      pkgClean.includes('15m rollover') ||
      (dollars >= 11.5 && dollars <= 12.5 && !pkgClean.includes('pro') && !pkgClean.includes('business') && !pkgClean.includes('enterprise'));

    const now = new Date().toISOString();
    const currentMonth = getCurrentBillingMonth();
    let tokensToAdd = Math.round(dollars * SERVER_TOKENS_PER_DOLLAR);

    if (isRolloverTopup) {
      // One-time $12 -> +15,000,000 Rollover Tokens (unlimited repeats, never overwrites planTier/monthlyTokenLimit)
      tokensToAdd = DB_TOPUP_15M_TOKENS;
      wallet.appTokenBalance += tokensToAdd;
      wallet.lifetimeTokensPurchased += tokensToAdd;
      if (wallet.topUpsMonthKey !== currentMonth) {
        wallet.topUpsMonthKey = currentMonth;
        wallet.topUpsThisMonth = 0;
      }
      wallet.topUpsThisMonth = (wallet.topUpsThisMonth || 0) + 1;
      wallet.lastTopupDate = now;
      wallet.updatedAt = now;
    } else {
      let resolvedTier: DbPlanTier = 'free';
      let resolvedSlots = 0;
      let resolvedMonthlyLimit = wallet.monthlyTokenLimit || 0;

      if (
        pkgClean === 'pack_enterprise' ||
        pkgClean.includes('enterprise') ||
        pkgClean === 'pack_agency' ||
        pkgClean.includes('agency') ||
        dollars >= 150
      ) {
        resolvedTier = 'enterprise';
        resolvedSlots = 500;
        tokensToAdd = DB_MONTHLY_TOKEN_LIMITS.enterprise;
        resolvedMonthlyLimit = DB_MONTHLY_TOKEN_LIMITS.enterprise;
      } else if (
        pkgClean === 'pack_business' ||
        pkgClean.includes('business') ||
        dollars >= 55
      ) {
        resolvedTier = 'business';
        resolvedSlots = 50;
        tokensToAdd = DB_MONTHLY_TOKEN_LIMITS.business;
        resolvedMonthlyLimit = DB_MONTHLY_TOKEN_LIMITS.business;
      } else if (
        pkgClean === 'pack_pro' ||
        pkgClean === 'pack_standard' ||
        pkgClean.includes('pro') ||
        pkgClean.includes('standard') ||
        dollars >= 15
      ) {
        resolvedTier = 'pro';
        resolvedSlots = 5;
        tokensToAdd = DB_MONTHLY_TOKEN_LIMITS.pro;
        resolvedMonthlyLimit = DB_MONTHLY_TOKEN_LIMITS.pro;
      }

      wallet.appTokenBalance += tokensToAdd;
      wallet.lifetimeTokensPurchased += tokensToAdd;
      wallet.subscriptionStatus = resolvedTier !== 'free' ? 'active' : wallet.subscriptionStatus;
      wallet.lastTopupDate = now;
      wallet.updatedAt = now;

      if (DB_PLAN_TIER_RANK[resolvedTier] >= DB_PLAN_TIER_RANK[wallet.planTier]) {
        wallet.planTier = resolvedTier;
        wallet.monthlyTokenLimit = Math.max(wallet.monthlyTokenLimit || 0, resolvedMonthlyLimit);
      }
      wallet.maxFleetSlots = Math.max(wallet.maxFleetSlots || 0, resolvedSlots);
    }

    let referralBonusTriggered = false;
    if (!wallet.hasMadeFirstQualifyingPurchase && dollars >= REFERRAL_QUALIFYING_PURCHASE_USD) {
      wallet.hasMadeFirstQualifyingPurchase = true;
      referralBonusTriggered = true;

      if (wallet.referredBy) {
        const refCode = wallet.referredBy.toUpperCase();
        const refRecord = db.referrals[refCode] || {
          referralCode: refCode,
          invites: [resolvedUserId],
          conversions: [],
          totalBonusTokens: 0,
        };

        const alreadyConverted = refRecord.conversions.some((c) => c.friendId === resolvedUserId);
        if (!alreadyConverted) {
          refRecord.conversions.push({
            friendId: resolvedUserId,
            timestamp: now,
            tokensAwarded: SERVER_REFERRAL_BONUS_TOKENS,
          });
          refRecord.totalBonusTokens += SERVER_REFERRAL_BONUS_TOKENS;
          db.referrals[refCode] = refRecord;

          const ownerId = findReferrerWalletId(db, refCode);
          if (ownerId && ownerId !== resolvedUserId) {
            const ownerWallet = ensureWalletInDb(db, ownerId);
            ownerWallet.appTokenBalance += SERVER_REFERRAL_BONUS_TOKENS;
            ownerWallet.referralConversionsCount += 1;
            ownerWallet.referralTokensEarned += SERVER_REFERRAL_BONUS_TOKENS;
            ownerWallet.updatedAt = now;
            db.wallets[ownerId] = ownerWallet;

            const bonusEntry: DbLedgerEntry = {
              id: `ref-bonus-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
              userId: ownerId,
              timestamp: now,
              type: 'REFERRAL_BONUS',
              workflowName: `5M Token Referral Reward (Friend Bought $${dollars.toFixed(0)} Pack)`,
              tokensDelta: SERVER_REFERRAL_BONUS_TOKENS,
              balanceAfter: ownerWallet.appTokenBalance,
              dollarEquivalent: Number((SERVER_REFERRAL_BONUS_TOKENS / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
              metadata: {
                provider: 'OmniAgent Referral Program',
                referredUser: resolvedUserId,
                referralCode: refCode,
              },
            };
            db.ledger[ownerId] = [...(db.ledger[ownerId] || []), bonusEntry].slice(-150);
            await syncWalletToSupabase(ownerWallet);
            await syncLedgerEntryToSupabase(bonusEntry);
          }
        }
      }
    }

    db.wallets[resolvedUserId] = wallet;
    if (input.paymentReference) {
      db.processedPaymentRefs[input.paymentReference] = now;
    }

    const entry: DbLedgerEntry = {
      id: `topup-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userId: resolvedUserId,
      timestamp: now,
      type: 'TOPUP',
      workflowName: input.packageName || `Top-up ($${dollars.toFixed(2)})`,
      tokensDelta: tokensToAdd,
      balanceAfter: wallet.appTokenBalance,
      dollarEquivalent: dollars,
      amountInDollars: dollars,
      reference: input.paymentReference,
      metadata: {
        paymentReference: input.paymentReference,
        provider: input.provider || 'Secure Token Checkout',
        referralCode: wallet.referredBy,
      },
    };
    db.ledger[resolvedUserId] = [...(db.ledger[resolvedUserId] || []), entry].slice(-150);

    writeJsonDb(db);
    await Promise.all([syncWalletToSupabase(wallet), syncLedgerEntryToSupabase(entry)]);

    return {
      success: true,
      tokensAdded: tokensToAdd,
      newBalance: wallet.appTokenBalance,
      newDollarValue: Number((wallet.appTokenBalance / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
      referralBonusTriggered,
      wallet,
      ledger: db.ledger[resolvedUserId],
    };
  });
}

export async function recordReferralVisitInDb(
  referralCode: string,
  friendUserId: string
): Promise<{ success: boolean; referralCode: string; totalInvites: number }> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const code = referralCode.trim().toUpperCase();
    const existing: DbReferralRecord = db.referrals[code] || {
      referralCode: code,
      invites: [],
      conversions: [],
      totalBonusTokens: 0,
    };

    if (!existing.invites.includes(friendUserId)) {
      existing.invites.push(friendUserId);
      const ownerId = findReferrerWalletId(db, code);
      if (ownerId && db.wallets[ownerId]) {
        db.wallets[ownerId].referralInvitesCount += 1;
        db.wallets[ownerId].updatedAt = new Date().toISOString();
      }
    }
    db.referrals[code] = existing;

    if (
      db.wallets[friendUserId] &&
      !db.wallets[friendUserId].referredBy &&
      db.wallets[friendUserId].referralCode !== code
    ) {
      db.wallets[friendUserId].referredBy = code;
      db.wallets[friendUserId].updatedAt = new Date().toISOString();
    }

    writeJsonDb(db);
    return {
      success: true,
      referralCode: code,
      totalInvites: existing.invites.length,
    };
  });
}

export async function rewardReferralInDb(input: {
  referrerCode?: string;
  targetUserId?: string;
  friendUserId: string;
  qualifyingAmountUsd?: number;
}): Promise<{
  success: boolean;
  referralCode: string;
  bonusAwarded: number;
  totalBonusEarned: number;
  conversionsCount: number;
  wallet?: DbWallet;
  ledger?: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const walletByUser = input.targetUserId ? ensureWalletInDb(db, input.targetUserId) : undefined;
    const code = (input.referrerCode || walletByUser?.referralCode || 'OMNI-DIRECT')
      .trim()
      .toUpperCase();
    const friend = input.friendUserId || 'Anonymous Friend';
    const existing: DbReferralRecord = db.referrals[code] || {
      referralCode: code,
      ownerUserId: walletByUser?.userId,
      invites: [friend],
      conversions: [],
      totalBonusTokens: 0,
    };

    const alreadyConverted = existing.conversions.some((c) => c.friendId === friend);
    let updatedOwnerWallet: DbWallet | undefined = walletByUser;
    let updatedLedger: DbLedgerEntry[] | undefined;

    if (!alreadyConverted) {
      const now = new Date().toISOString();
      existing.conversions.push({
        friendId: friend,
        timestamp: now,
        tokensAwarded: SERVER_REFERRAL_BONUS_TOKENS,
      });
      existing.totalBonusTokens += SERVER_REFERRAL_BONUS_TOKENS;
      db.referrals[code] = existing;

      const ownerId = findReferrerWalletId(db, code) || input.targetUserId;
      if (ownerId) {
        const ownerWallet = ensureWalletInDb(db, ownerId);
        ownerWallet.appTokenBalance += SERVER_REFERRAL_BONUS_TOKENS;
        ownerWallet.referralConversionsCount += 1;
        ownerWallet.referralTokensEarned += SERVER_REFERRAL_BONUS_TOKENS;
        ownerWallet.updatedAt = now;
        db.wallets[ownerId] = ownerWallet;
        updatedOwnerWallet = ownerWallet;

        const entry: DbLedgerEntry = {
          id: `ref-bonus-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          userId: ownerId,
          timestamp: now,
          type: 'REFERRAL_BONUS',
          workflowName: `5M Token Referral Reward (Friend: ${friend})`,
          tokensDelta: SERVER_REFERRAL_BONUS_TOKENS,
          balanceAfter: ownerWallet.appTokenBalance,
          dollarEquivalent: Number((SERVER_REFERRAL_BONUS_TOKENS / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
          reference: `friend:${friend},qualifyingUsd:${input.qualifyingAmountUsd || 15}`,
          metadata: {
            provider: 'OmniAgent Referral Program',
            referredUser: friend,
            referralCode: code,
          },
        };
        db.ledger[ownerId] = [...(db.ledger[ownerId] || []), entry].slice(-150);
        updatedLedger = db.ledger[ownerId];
        await syncWalletToSupabase(ownerWallet);
        await syncLedgerEntryToSupabase(entry);
      }
      writeJsonDb(db);
    }

    return {
      success: true,
      referralCode: code,
      bonusAwarded: SERVER_REFERRAL_BONUS_TOKENS,
      totalBonusEarned: existing.totalBonusTokens,
      conversionsCount: existing.conversions.length,
      wallet: updatedOwnerWallet,
      ledger: updatedLedger,
    };
  });
}

export function getReferralStatsFromDb(code: string): DbReferralRecord {
  const db = readJsonDb();
  const upper = code.trim().toUpperCase();
  return (
    db.referrals[upper] || {
      referralCode: upper,
      invites: [],
      conversions: [],
      totalBonusTokens: 0,
    }
  );
}

export async function addReviewToDb(review: DbReviewRecord): Promise<DbReviewRecord> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.reviews.push(review);
    writeJsonDb(db);
    await syncReviewToSupabase(review);
    return review;
  });
}

export function getReviewsFromDb(): DbReviewRecord[] {
  const db = readJsonDb();
  return db.reviews;
}

export function toPublicWorkflowRecord(wf: DbWorkflowRecord): Omit<DbWorkflowRecord, 'authorUserId'> {
  const { authorUserId: _omitted, ...publicFields } = wf;
  return publicFields;
}

export function getWorkflowsFromDb(): DbWorkflowRecord[] {
  const db = readJsonDb();
  if (!Array.isArray(db.workflows) || db.workflows.length <= 1) {
    const existingIds = new Set((db.workflows || []).map((w) => w.id));
    const merged = [...(db.workflows || [])];
    for (const def of DEFAULT_FEATURED_WORKFLOWS) {
      if (!existingIds.has(def.id)) merged.push(def);
    }
    return merged;
  }
  return db.workflows;
}

export function getWorkflowByIdOrSlugFromDb(idOrSlug: string): DbWorkflowRecord | null {
  const needle = String(idOrSlug || '').trim().toLowerCase();
  if (!needle) return null;
  return (
    getWorkflowsFromDb().find(
      (w) => w.slug.toLowerCase() === needle || w.id.toLowerCase() === needle
    ) || null
  );
}

export async function upsertWorkflowInDb(wf: DbWorkflowRecord): Promise<DbWorkflowRecord> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existingIds = new Set((db.workflows || []).map((w) => w.id));
    for (const def of DEFAULT_FEATURED_WORKFLOWS) {
      if (!existingIds.has(def.id)) db.workflows.push(def);
    }
    const idx = db.workflows.findIndex((w) => w.id === wf.id);
    if (idx >= 0) {
      db.workflows[idx] = { ...db.workflows[idx], ...wf };
    } else {
      db.workflows.unshift(wf);
    }
    writeJsonDb(db);
    await syncWorkflowToSupabase(wf);
    return wf;
  });
}

export async function incrementWorkflowMetricInDb(
  idOrSlug: string,
  metric: 'runCount' | 'cloneCount'
): Promise<DbWorkflowRecord | null> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existingIds = new Set((db.workflows || []).map((w) => w.id));
    for (const def of DEFAULT_FEATURED_WORKFLOWS) {
      if (!existingIds.has(def.id)) db.workflows.push({ ...def });
    }
    const needle = String(idOrSlug || '').trim().toLowerCase();
    const idx = db.workflows.findIndex(
      (w) => w.id.toLowerCase() === needle || w.slug.toLowerCase() === needle
    );
    if (idx < 0) return null;
    db.workflows[idx] = {
      ...db.workflows[idx],
      [metric]: Math.max(0, Number(db.workflows[idx][metric]) || 0) + 1,
    };
    writeJsonDb(db);
    await syncWorkflowToSupabase(db.workflows[idx]);
    return db.workflows[idx];
  });
}

export async function deleteWorkflowFromDb(
  idOrSlug: string,
  callerUserId: string
): Promise<{ ok: true } | { ok: false; status: 403 | 404; error: string }> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const needle = String(idOrSlug || '').trim().toLowerCase();
    const idx = (db.workflows || []).findIndex(
      (w) => w.id.toLowerCase() === needle || w.slug.toLowerCase() === needle
    );
    if (idx < 0) {
      return { ok: false, status: 404, error: 'Workflow template not found.' };
    }
    const existing = db.workflows[idx];
    if (!existing.authorUserId || existing.authorUserId !== callerUserId) {
      return { ok: false, status: 403, error: 'Forbidden: you do not own this workflow template.' };
    }
    db.workflows.splice(idx, 1);
    writeJsonDb(db);
    const sb = getSupabaseClient();
    if (sb) {
      await sb.from('omni_workflows').delete().eq('id', existing.id).then(() => {}, () => {});
    }
    return { ok: true };
  });
}

// ===============================================================================================
// STATELESS CLOUD FLEET PERSISTENCE (Supports 100,000+ Concurrent Cloud Slots with Pagination)
// ===============================================================================================
function resolveWorkerNodeForSlot(slotNumber: number): string {
  const shard = ((slotNumber - 1) % 32) + 1;
  return `worker-edge-${String(shard).padStart(2, '0')}`;
}

function resolveStreamUrlForSlot(slotId: string, platform: FleetSlotPlatform): string | undefined {
  const wsBase = (process.env.STREAM_WS_BASE_URL || '').trim().replace(/\/+$/, '');
  if (wsBase) {
    return `${wsBase}/stream/${encodeURIComponent(slotId)}?platform=${platform}`;
  }
  const webrtcBase = (process.env.WEBRTC_SIGNALING_URL || '').trim().replace(/\/+$/, '');
  if (webrtcBase) {
    return `${webrtcBase}/whep/${encodeURIComponent(slotId)}`;
  }
  return undefined;
}

function materializeVirtualBatchSlot(batch: FleetVirtualBatch, offset: number): DbFleetSlot {
  const slotNumber = batch.startSlotNumber + offset;
  const id = `slot-fleet-${slotNumber}`;
  const streamUrl = resolveStreamUrlForSlot(id, batch.platform);
  return {
    id,
    slotNumber,
    title: `Cloud Agent #${slotNumber.toLocaleString()}`,
    status: batch.status,
    platform: batch.platform,
    region: batch.region,
    workerNode: resolveWorkerNodeForSlot(slotNumber),
    streamUrl,
    currentApp: batch.platform === 'ios' ? 'chrome' : 'home',
    currentTaskSummary: batch.taskSummary || 'Standby for prompt dispatch',
    stepProgress: { current: batch.status === 'running' ? 2 : 1, total: 5 },
    memoryUsageMb: Number((38 + (slotNumber % 14) * 0.7).toFixed(1)),
    createdAt: batch.createdAt,
    updatedAt: batch.createdAt,
  };
}

export interface FleetStatusPageResult {
  slots: DbFleetSlot[];
  totalCount: number;
  runningCount: number;
  idleCount: number;
  hydratingCount: number;
  totalMemoryMb: number;
  page: number;
  limit: number;
  totalPages: number;
  storageMode: 'supabase' | 'json_file';
}

export function getFleetSummaryFromDb(userId?: string): {
  totalCount: number;
  runningCount: number;
  hydratingCount: number;
  totalMemoryMb: number;
} {
  const db = readJsonDb();
  const explicitList = Object.values(db.fleetExplicitSlots).filter(
    (s) => !userId || !s.userId || s.userId === userId
  );
  const explicitIds = new Set(explicitList.map((s) => s.id));

  let totalCount = explicitList.length;
  let runningCount = explicitList.filter((s) => s.status === 'running').length;
  let hydratingCount = explicitList.filter((s) => s.status === 'hydrating').length;
  let totalMemoryMb = explicitList.reduce((sum, s) => sum + (s.memoryUsageMb || 42), 0);

  for (const batch of db.fleetVirtualBatches) {
    if (userId && batch.userId && batch.userId !== userId) continue;
    let overriddenInBatch = 0;
    for (const s of explicitList) {
      if (
        s.slotNumber >= batch.startSlotNumber &&
        s.slotNumber < batch.startSlotNumber + batch.count &&
        explicitIds.has(s.id)
      ) {
        overriddenInBatch += 1;
      }
    }
    const effectiveBatchCount = Math.max(0, batch.count - overriddenInBatch);
    totalCount += effectiveBatchCount;
    if (batch.status === 'running') runningCount += effectiveBatchCount;
    if (batch.status === 'hydrating') hydratingCount += effectiveBatchCount;
    totalMemoryMb += effectiveBatchCount * 42.4;
  }

  return {
    totalCount,
    runningCount,
    hydratingCount,
    totalMemoryMb: Number(totalMemoryMb.toFixed(1)),
  };
}

export async function getFleetStatusPaginated(params: {
  userId?: string;
  page?: number;
  limit?: number;
  search?: string;
  statusFilter?: string;
}): Promise<FleetStatusPageResult> {
  const page = Math.max(1, Math.round(Number(params.page) || 1));
  const limit = Math.min(100, Math.max(1, Math.round(Number(params.limit) || 50)));
  const search = (params.search || '').trim().toLowerCase();
  const statusFilter = (params.statusFilter || 'all').trim().toLowerCase();
  const ownerFilterId = params.userId;

  const db = readJsonDb();
  const visibleExplicit = Object.values(db.fleetExplicitSlots).filter(
    (s) => !ownerFilterId || !s.userId || s.userId === ownerFilterId
  );
  const visibleBatches = db.fleetVirtualBatches.filter(
    (b) => !ownerFilterId || !b.userId || b.userId === ownerFilterId
  );

  const explicitByNum = new Map<number, DbFleetSlot>();
  for (const s of visibleExplicit) {
    explicitByNum.set(s.slotNumber, s);
  }

  const explicitSorted = [...visibleExplicit].sort((a, b) => a.slotNumber - b.slotNumber);
  const hasFilter = Boolean(search) || (statusFilter !== '' && statusFilter !== 'all');
  const startIdx = (page - 1) * limit;

  if (!hasFilter) {
    const summary = getFleetSummaryFromDb(ownerFilterId);
    const standaloneExplicit = explicitSorted.filter(
      (s) =>
        !visibleBatches.some(
          (b) => s.slotNumber >= b.startSlotNumber && s.slotNumber < b.startSlotNumber + b.count
        )
    );

    const results: DbFleetSlot[] = [];
    let cursor = startIdx;

    if (cursor < standaloneExplicit.length) {
      const take = Math.min(limit, standaloneExplicit.length - cursor);
      results.push(...standaloneExplicit.slice(cursor, cursor + take));
      cursor = 0;
    } else {
      cursor -= standaloneExplicit.length;
    }

    for (const batch of visibleBatches) {
      if (results.length >= limit) break;
      if (cursor >= batch.count) {
        cursor -= batch.count;
        continue;
      }
      const remainingNeeded = limit - results.length;
      const take = Math.min(remainingNeeded, batch.count - cursor);
      for (let i = 0; i < take; i++) {
        const slotNum = batch.startSlotNumber + cursor + i;
        const override = explicitByNum.get(slotNum);
        const slot = override || {
          ...materializeVirtualBatchSlot(batch, cursor + i),
          userId: batch.userId,
        };
        results.push(slot);
      }
      cursor = 0;
    }

    return {
      slots: results,
      totalCount: summary.totalCount,
      runningCount: summary.runningCount,
      idleCount: Math.max(0, summary.totalCount - summary.runningCount - summary.hydratingCount),
      hydratingCount: summary.hydratingCount,
      totalMemoryMb: summary.totalMemoryMb,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(summary.totalCount / limit)),
      storageMode: getStorageMode(),
    };
  }

  const matches: DbFleetSlot[] = [];
  let runningCount = 0;
  let hydratingCount = 0;
  let totalMatches = 0;

  const matchesFilter = (slot: DbFleetSlot) => {
    if (statusFilter !== 'all' && slot.status !== statusFilter) return false;
    if (!search) return true;
    return (
      slot.id.toLowerCase().includes(search) ||
      slot.title.toLowerCase().includes(search) ||
      slot.currentTaskSummary.toLowerCase().includes(search) ||
      slot.region.toLowerCase().includes(search) ||
      slot.platform.toLowerCase().includes(search) ||
      `#${slot.slotNumber}`.includes(search)
    );
  };

  for (const s of explicitSorted) {
    if (
      !visibleBatches.some(
        (b) => s.slotNumber >= b.startSlotNumber && s.slotNumber < b.startSlotNumber + b.count
      )
    ) {
      if (matchesFilter(s)) {
        if (s.status === 'running') runningCount += 1;
        if (s.status === 'hydrating') hydratingCount += 1;
        if (totalMatches >= startIdx && matches.length < limit) {
          matches.push(s);
        }
        totalMatches += 1;
      }
    }
  }

  for (const batch of visibleBatches) {
    if (!search) {
      const effectiveStatusMatch = statusFilter === 'all' || batch.status === statusFilter;
      if (!effectiveStatusMatch) continue;
      if (totalMatches >= startIdx && matches.length < limit) {
        const take = Math.min(limit - matches.length, batch.count);
        for (let i = 0; i < take; i++) {
          const slotNum = batch.startSlotNumber + i;
          matches.push(
            explicitByNum.get(slotNum) || {
              ...materializeVirtualBatchSlot(batch, i),
              userId: batch.userId,
            }
          );
        }
      } else if (totalMatches + batch.count > startIdx && matches.length < limit) {
        const startInBatch = Math.max(0, startIdx - totalMatches);
        const take = Math.min(limit - matches.length, batch.count - startInBatch);
        for (let i = 0; i < take; i++) {
          const slotNum = batch.startSlotNumber + startInBatch + i;
          matches.push(
            explicitByNum.get(slotNum) || {
              ...materializeVirtualBatchSlot(batch, startInBatch + i),
              userId: batch.userId,
            }
          );
        }
      }
      totalMatches += batch.count;
      if (batch.status === 'running') runningCount += batch.count;
      if (batch.status === 'hydrating') hydratingCount += batch.count;
    } else {
      const numericSearch = parseInt(search.replace(/[^0-9]/g, ''), 10);
      if (!Number.isNaN(numericSearch) && search.replace(/[^0-9]/g, '') === String(numericSearch)) {
        if (
          numericSearch >= batch.startSlotNumber &&
          numericSearch < batch.startSlotNumber + batch.count
        ) {
          const slot = explicitByNum.get(numericSearch) || {
            ...materializeVirtualBatchSlot(batch, numericSearch - batch.startSlotNumber),
            userId: batch.userId,
          };
          if (matchesFilter(slot)) {
            if (totalMatches >= startIdx && matches.length < limit) matches.push(slot);
            totalMatches += 1;
          }
        }
      } else {
        const sampleSlot = materializeVirtualBatchSlot(batch, 0);
        const batchLevelMatch =
          batch.region.toLowerCase().includes(search) ||
          batch.platform.toLowerCase().includes(search) ||
          batch.taskSummary.toLowerCase().includes(search) ||
          (sampleSlot.title.toLowerCase().includes('cloud agent') && 'cloud agent'.includes(search));

        if (batchLevelMatch && (statusFilter === 'all' || batch.status === statusFilter)) {
          if (totalMatches + batch.count > startIdx && matches.length < limit) {
            const startInBatch = Math.max(0, startIdx - totalMatches);
            const take = Math.min(limit - matches.length, batch.count - startInBatch);
            for (let i = 0; i < take; i++) {
              const slotNum = batch.startSlotNumber + startInBatch + i;
              matches.push(
                explicitByNum.get(slotNum) || {
                  ...materializeVirtualBatchSlot(batch, startInBatch + i),
                  userId: batch.userId,
                }
              );
            }
          }
          totalMatches += batch.count;
          if (batch.status === 'running') runningCount += batch.count;
          if (batch.status === 'hydrating') hydratingCount += batch.count;
        }
      }
    }
  }

  return {
    slots: matches,
    totalCount: totalMatches,
    runningCount,
    idleCount: Math.max(0, totalMatches - runningCount - hydratingCount),
    hydratingCount,
    totalMemoryMb: Number((totalMatches * 42.4).toFixed(1)),
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(totalMatches / limit)),
    storageMode: getStorageMode(),
  };
}

export async function createSingleFleetSlotInDb(input: {
  userId?: string;
  id?: string;
  title?: string;
  platform?: FleetSlotPlatform;
  region?: string;
  currentTaskSummary?: string;
}): Promise<DbFleetSlot> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const wallet = input.userId ? ensureWalletInDb(db, input.userId) : undefined;
    const maxSlots = wallet ? wallet.maxFleetSlots : 0;
    const currentTier: DbPlanTier = wallet ? normalizeDbPlanTier(wallet.planTier) : 'free';
    const currentTotal = getFleetSummaryFromDb(input.userId).totalCount;

    if (maxSlots <= 0) {
      throw new FleetQuotaError(
        'Cloud Fleet slots require a paid plan. Select $15 Pro (5 slots), $55 Business (50 slots), or $150 Enterprise (500 slots).',
        currentTier,
        maxSlots,
        'FLEET_PLAN_REQUIRED'
      );
    }
    if (currentTotal + 1 > maxSlots) {
      throw new FleetQuotaError(
        `Cloud Fleet limit reached (${currentTotal}/${maxSlots} slots on ${currentTier.toUpperCase()} tier). Upgrade to $55 Business (50 slots) or $150 Enterprise (500 slots) to spawn more slots.`,
        currentTier,
        maxSlots,
        'FLEET_SLOTS_EXCEEDED'
      );
    }

    const platform = input.platform || 'android';
    if (platform === 'windows' && !hasDbTierAccess(currentTier, 'business')) {
      throw new FleetQuotaError(
        'WINDOWS cloud VMs require the $55 Business or $150 Enterprise plan.',
        currentTier,
        maxSlots,
        'FLEET_PLATFORM_LOCKED'
      );
    }
    if (platform === 'ios' && !hasDbTierAccess(currentTier, 'enterprise')) {
      throw new FleetQuotaError(
        'Real iOS cloud VMs require the $150 Enterprise plan.',
        currentTier,
        maxSlots,
        'FLEET_PLATFORM_LOCKED'
      );
    }
    if (platform === 'linux' && !hasDbTierAccess(currentTier, 'pro')) {
      throw new FleetQuotaError(
        'LINUX cloud VMs require the $15 Pro tier or higher.',
        currentTier,
        maxSlots,
        'FLEET_PLATFORM_LOCKED'
      );
    }

    const slotNumber = db.fleetNextSlotNumber++;
    const id = input.id || `slot-${Date.now()}-${slotNumber}`;
    const now = new Date().toISOString();
    const slot: DbFleetSlot = {
      id,
      userId: input.userId,
      slotNumber,
      title: input.title || `Prompt Slot #${slotNumber}: Autonomous Agent`,
      status: 'idle',
      platform,
      region: input.region || 'us-east-1',
      workerNode: resolveWorkerNodeForSlot(slotNumber),
      streamUrl: resolveStreamUrlForSlot(id, platform),
      currentApp: 'home',
      currentTaskSummary: input.currentTaskSummary || 'Ready for instructions',
      stepProgress: { current: 1, total: 1 },
      memoryUsageMb: Number((38 + Math.random() * 10).toFixed(1)),
      createdAt: now,
      updatedAt: now,
    };
    db.fleetExplicitSlots[id] = slot;
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.from('omni_fleet_slots').upsert({
          id: slot.id,
          slot_number: slot.slotNumber,
          title: slot.title,
          status: slot.status,
          platform: slot.platform,
          region: slot.region,
          worker_node: slot.workerNode,
          stream_url: slot.streamUrl || null,
          current_app: slot.currentApp,
          current_task_summary: slot.currentTaskSummary,
          step_progress: slot.stepProgress,
          memory_usage_mb: slot.memoryUsageMb,
          created_at: slot.createdAt,
          updated_at: slot.updatedAt,
        });
      } catch {}
    }

    return slot;
  });
}

export async function bulkSpawnFleetSlotsInDb(input: {
  userId?: string;
  count: number;
  platform?: FleetSlotPlatform;
  region?: string;
  taskSummary?: string;
  initialStatus?: FleetSlotStatus;
}): Promise<{
  batchId: string;
  startSlotNumber: number;
  spawnedCount: number;
  totalCount: number;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const wallet = input.userId ? ensureWalletInDb(db, input.userId) : undefined;
    const maxSlots = wallet ? wallet.maxFleetSlots : 0;
    const currentTier: DbPlanTier = wallet ? normalizeDbPlanTier(wallet.planTier) : 'free';
    const currentTotal = getFleetSummaryFromDb(input.userId).totalCount;
    const requested = Math.max(1, Math.min(500, Math.round(input.count || 1)));
    const platform = input.platform || 'android';

    if (maxSlots <= 0) {
      throw new FleetQuotaError(
        'Cloud Fleet spawning requires a paid plan. Select $15 Pro (5 slots), $55 Business (50 slots), or $150 Enterprise (500 slots).',
        currentTier,
        maxSlots,
        'FLEET_PLAN_REQUIRED'
      );
    }

    if (platform === 'windows' && !hasDbTierAccess(currentTier, 'business')) {
      throw new FleetQuotaError(
        'WINDOWS cloud VMs require the $55 Business or $150 Enterprise plan.',
        currentTier,
        maxSlots,
        'FLEET_PLATFORM_LOCKED'
      );
    }
    if (platform === 'ios' && !hasDbTierAccess(currentTier, 'enterprise')) {
      throw new FleetQuotaError(
        'Real iOS cloud VMs require the $150 Enterprise plan.',
        currentTier,
        maxSlots,
        'FLEET_PLATFORM_LOCKED'
      );
    }
    if (platform === 'linux' && !hasDbTierAccess(currentTier, 'pro')) {
      throw new FleetQuotaError(
        'LINUX cloud VMs require the $15 Pro tier or higher.',
        currentTier,
        maxSlots,
        'FLEET_PLATFORM_LOCKED'
      );
    }

    if (currentTotal + requested > maxSlots) {
      const remaining = Math.max(0, maxSlots - currentTotal);
      throw new FleetQuotaError(
        remaining > 0
          ? `Cannot spawn ${requested} slots: ${remaining} of ${maxSlots} slots remaining on your ${currentTier.toUpperCase()} plan. Select $55 Business (50 slots) or $150 Enterprise (500 slots).`
          : `All ${maxSlots} Cloud Fleet slots on your ${currentTier.toUpperCase()} plan are used. Select $55 Business (50 slots) or $150 Enterprise (500 slots) to scale.`,
        currentTier,
        maxSlots,
        'FLEET_SLOTS_EXCEEDED'
      );
    }

    const batchId = `batch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const startSlotNumber = db.fleetNextSlotNumber;
    const now = new Date().toISOString();
    const batch: FleetVirtualBatch = {
      id: batchId,
      userId: input.userId,
      startSlotNumber,
      count: requested,
      platform,
      region: input.region || 'us-east-1',
      taskSummary: input.taskSummary || 'Standby cloud container ready for dispatch',
      status: input.initialStatus || 'hydrating',
      createdAt: now,
    };

    db.fleetVirtualBatches.push(batch);
    db.fleetNextSlotNumber += requested;
    writeJsonDb(db);

    const summary = getFleetSummaryFromDb(input.userId);
    return {
      batchId,
      startSlotNumber,
      spawnedCount: requested,
      totalCount: summary.totalCount,
    };
  });
}

export async function completeFleetBatchHydrationInDb(
  batchId: string,
  nextStatus: FleetSlotStatus = 'idle'
): Promise<boolean> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const batch = db.fleetVirtualBatches.find((b) => b.id === batchId);
    if (!batch) return false;
    batch.status = nextStatus;
    writeJsonDb(db);
    return true;
  });
}

export async function updateFleetSlotInDb(
  slotId: string,
  patch: Partial<DbFleetSlot>,
  verifiedUserId?: string
): Promise<DbFleetSlot | null> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const now = new Date().toISOString();
    let existing = db.fleetExplicitSlots[slotId];

    if (!existing && slotId.startsWith('slot-fleet-')) {
      const slotNum = parseInt(slotId.replace('slot-fleet-', ''), 10);
      const batch = db.fleetVirtualBatches.find(
        (b) => slotNum >= b.startSlotNumber && slotNum < b.startSlotNumber + b.count
      );
      if (batch) {
        existing = {
          ...materializeVirtualBatchSlot(batch, slotNum - batch.startSlotNumber),
          userId: batch.userId,
        };
      }
    }

    if (!existing) return null;
    if (verifiedUserId && existing.userId && existing.userId !== verifiedUserId) {
      throw new ForbiddenError('Access denied: you do not own this fleet slot.');
    }

    const updated: DbFleetSlot = {
      ...existing,
      ...patch,
      id: existing.id,
      userId: existing.userId || verifiedUserId,
      slotNumber: existing.slotNumber,
      updatedAt: now,
    };
    db.fleetExplicitSlots[slotId] = updated;
    writeJsonDb(db);
    return updated;
  });
}

export async function deleteFleetSlotInDb(
  slotId: string,
  verifiedUserId?: string
): Promise<boolean> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existing = db.fleetExplicitSlots[slotId];
    if (existing) {
      if (verifiedUserId && existing.userId && existing.userId !== verifiedUserId) {
        throw new ForbiddenError('Access denied: you do not own this fleet slot.');
      }
      delete db.fleetExplicitSlots[slotId];
      writeJsonDb(db);
      return true;
    }
    return false;
  });
}

// ===============================================================================================
// STATELESS iOS REGISTRY STORE (Migrated out of server.ts in-memory Map)
// ===============================================================================================
export async function upsertIosAppInDb(entry: IosRegisteredAppRecord): Promise<IosRegisteredAppRecord> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.iosApps[entry.bundleId] = entry;
    writeJsonDb(db);
    return entry;
  });
}

export function getIosAppFromDb(bundleId: string): IosRegisteredAppRecord | undefined {
  const db = readJsonDb();
  return db.iosApps[bundleId];
}

export function getIosAppCountFromDb(): number {
  const db = readJsonDb();
  return Object.keys(db.iosApps).length;
}

export function getIosActiveMetaFromDb(): { bundleId?: string; appName?: string; launchUrl?: string } {
  const db = readJsonDb();
  return db.iosActiveLaunchMeta || {};
}

export async function setIosActiveMetaInDb(meta: {
  bundleId?: string;
  appName?: string;
  launchUrl?: string;
}): Promise<void> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.iosActiveLaunchMeta = meta;
    writeJsonDb(db);
  });
}

// ===============================================================================================
// WINDOWS & LINUX DESKTOP REGISTRY STORE ($29+ PRO TIER)
// ===============================================================================================
export async function upsertDesktopAppInDb(
  entry: DesktopRegisteredAppRecord
): Promise<DesktopRegisteredAppRecord> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.desktopApps[entry.appId] = entry;
    writeJsonDb(db);
    return entry;
  });
}

export function getDesktopAppFromDb(appId: string): DesktopRegisteredAppRecord | undefined {
  const db = readJsonDb();
  return db.desktopApps[appId];
}

export function getDesktopAppsCountFromDb(): number {
  const db = readJsonDb();
  return Object.keys(db.desktopApps).length;
}

export function getDesktopActiveMetaFromDb(): {
  appId?: string;
  appName?: string;
  desktopOs?: 'windows' | 'linux';
  launchUrl?: string;
} {
  const db = readJsonDb();
  return db.desktopActiveLaunchMeta || { desktopOs: 'windows' };
}

export async function setDesktopActiveMetaInDb(meta: {
  appId?: string;
  appName?: string;
  desktopOs?: 'windows' | 'linux';
  launchUrl?: string;
}): Promise<void> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.desktopActiveLaunchMeta = meta;
    writeJsonDb(db);
  });
}

// ===============================================================================================
// ALIBABA CLOUD MODEL STUDIO (QWEN) & SUPER-ADMIN AI CONFIGURATION
// ===============================================================================================
const DEFAULT_SYSTEM_AI_CONFIG: DbSystemAiConfig = {
  id: 'default',
  visionModel: 'qwen-vl-max',
  textModel: 'qwen-plus',
  updatedBy: 'system',
  updatedAt: new Date().toISOString(),
};

export function getSuperAdminEmail(): string {
  return (process.env.SUPER_ADMIN_EMAIL || 'chukwujekwuabrahamthebest247@gmail.com')
    .trim()
    .toLowerCase();
}

export function getDashscopeConfigFromEnv(): {
  apiKey: string;
  baseUrl: string;
  configured: boolean;
} {
  const apiKey = (process.env.DASHSCOPE_API_KEY || '').trim();
  const baseUrl = (
    process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'
  ).trim();
  return {
    apiKey,
    baseUrl,
    configured: apiKey.length > 0,
  };
}

export function isValidQwenModelId(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 120) return false;
  if (trimmed.includes('://') || trimmed.includes('..')) return false;
  return /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(trimmed);
}

export function getCachedSystemAiConfigFromDb(): DbSystemAiConfig {
  const db = readJsonDb();
  return db.systemAiConfig || { ...DEFAULT_SYSTEM_AI_CONFIG };
}

export async function getSystemAiConfigFromDb(): Promise<DbSystemAiConfig> {
  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('system_ai_config')
        .select('id, vision_model, text_model, updated_by, updated_at')
        .eq('id', 'default')
        .maybeSingle();

      if (!error && data) {
        const synced: DbSystemAiConfig = {
          id: 'default',
          visionModel: String(data.vision_model || 'qwen-vl-max'),
          textModel: String(data.text_model || 'qwen-plus'),
          updatedBy: String(data.updated_by || 'system'),
          updatedAt: String(data.updated_at || new Date().toISOString()),
        };
        await withDbLock(async () => {
          const db = readJsonDb();
          db.systemAiConfig = synced;
          writeJsonDb(db);
        });
        return synced;
      }
    } catch {}
  }

  return getCachedSystemAiConfigFromDb();
}

export async function updateSystemAiConfigInDb(input: {
  visionModel?: string;
  textModel?: string;
  updatedBy: string;
}): Promise<DbSystemAiConfig> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const current = db.systemAiConfig || { ...DEFAULT_SYSTEM_AI_CONFIG };

    const nextVision =
      input.visionModel !== undefined ? String(input.visionModel).trim() : current.visionModel;
    const nextText =
      input.textModel !== undefined ? String(input.textModel).trim() : current.textModel;

    if (!isValidQwenModelId(nextVision)) {
      throw new Error('Invalid visionModel identifier.');
    }
    if (!isValidQwenModelId(nextText)) {
      throw new Error('Invalid textModel identifier.');
    }

    const updated: DbSystemAiConfig = {
      id: 'default',
      visionModel: nextVision,
      textModel: nextText,
      updatedBy: String(input.updatedBy || 'super-admin').trim().slice(0, 160),
      updatedAt: new Date().toISOString(),
    };

    db.systemAiConfig = updated;
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { error } = await sb.from('system_ai_config').upsert({
          id: 'default',
          vision_model: updated.visionModel,
          text_model: updated.textModel,
          updated_by: updated.updatedBy,
          updated_at: updated.updatedAt,
        });
        if (error) logSupabaseNotice('system_ai_config', error);
      } catch (err) {
        logSupabaseNotice('system_ai_config', err);
      }
    }

    return updated;
  });
}

export function getLedgerCountFromDb(): number {
  const db = readJsonDb();
  return Object.values(db.ledger).reduce((sum, list) => sum + list.length, 0);
}

// ===============================================================================================
// PRO 24/7 CRON SCHEDULER, AGENCY ANTI-BAN PROXY CONFIG & AGENCY CSV/JSON OUTPUT EXPORT
// ===============================================================================================
export function getScheduledCronsForUser(userId: string): DbScheduledCronJob[] {
  const db = readJsonDb();
  return (db.scheduledCrons || []).filter((c) => c.userId === userId);
}

export async function createScheduledCronInDb(input: {
  userId: string;
  title: string;
  prompt: string;
  cronExpression?: string;
  platform?: FleetSlotPlatform;
}): Promise<DbScheduledCronJob> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const now = new Date();
    const job: DbScheduledCronJob = {
      id: `cron_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      userId: input.userId,
      title: (input.title || '24/7 Scheduled Automation').trim(),
      prompt: input.prompt.trim(),
      cronExpression: (input.cronExpression || '0 */6 * * *').trim(),
      platform: input.platform || 'android',
      enabled: true,
      createdAt: now.toISOString(),
      nextRunAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    };
    db.scheduledCrons = [job, ...(db.scheduledCrons || [])].slice(0, 200);
    writeJsonDb(db);
    return job;
  });
}

export function getFleetProxyConfigFromDb(userId: string): DbFleetProxyConfig {
  const db = readJsonDb();
  const existing = db.fleetProxyConfigs?.[userId];
  if (existing) return existing;
  return {
    userId,
    enabled: false,
    proxyType: 'residential',
    fingerprintSpoofing: true,
    country: 'US',
    updatedAt: new Date().toISOString(),
  };
}

export async function saveFleetProxyConfigInDb(
  userId: string,
  patch: Partial<Omit<DbFleetProxyConfig, 'userId'>>
): Promise<DbFleetProxyConfig> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const current = db.fleetProxyConfigs?.[userId] || {
      userId,
      enabled: false,
      proxyType: 'residential' as const,
      fingerprintSpoofing: true,
      country: 'US',
      updatedAt: new Date().toISOString(),
    };
    const next: DbFleetProxyConfig = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };
    db.fleetProxyConfigs = { ...(db.fleetProxyConfigs || {}), [userId]: next };
    writeJsonDb(db);
    return next;
  });
}

export async function recordPendingPaymentInDb(payment: DbPendingPayment): Promise<void> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.pendingPayments = {
      ...(db.pendingPayments || {}),
      [payment.reference]: payment,
    };
    writeJsonDb(db);
  });
}

export function getPendingPaymentFromDb(reference: string): DbPendingPayment | undefined {
  const db = readJsonDb();
  return db.pendingPayments?.[reference];
}

export async function saveTaskOutputsInDb(input: {
  userId: string;
  goal: string;
  appName: string;
  platform: 'ios' | 'android' | 'web';
  records: Array<{ title?: string; value: string; sourceUrl?: string; metadata?: Record<string, unknown> }>;
}): Promise<DbTaskOutputRecord[]> {
  if (!Array.isArray(input.records) || input.records.length === 0) return [];
  return withDbLock(async () => {
    const db = readJsonDb();
    const now = new Date().toISOString();
    const saved: DbTaskOutputRecord[] = input.records
      .filter((r) => typeof r?.value === 'string' && r.value.trim().length > 0)
      .slice(0, 25)
      .map((r, idx) => ({
        id: `out_${Date.now()}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
        userId: input.userId,
        goal: input.goal.slice(0, 400),
        appName: input.appName || 'External App',
        platform: input.platform,
        title: (r.title || 'Captured Record').slice(0, 140),
        value: r.value.slice(0, 1500),
        sourceUrl: r.sourceUrl,
        metadata: r.metadata,
        createdAt: now,
      }));

    if (saved.length === 0) return [];
    db.taskOutputs = [...saved, ...(db.taskOutputs || [])].slice(0, 2000);
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { error } = await sb.from('omni_task_outputs').upsert(
          saved.map((item) => ({
            id: item.id,
            user_id: item.userId,
            goal: item.goal,
            app_name: item.appName,
            platform: item.platform,
            title: item.title,
            value: item.value,
            source_url: item.sourceUrl || null,
            metadata: item.metadata || {},
            created_at: item.createdAt,
          }))
        );
        if (error) logSupabaseNotice('omni_task_outputs', error);
      } catch {}
    }

    return saved;
  });
}

export function getTaskOutputsFromDb(userId: string): DbTaskOutputRecord[] {
  const db = readJsonDb();
  return (db.taskOutputs || []).filter((o) => o.userId === userId);
}

export function getUserExportRowsFromDb(userId: string): Array<{
  id: string;
  timestamp: string;
  category: string;
  workflowName: string;
  promptSnippet: string;
  tokensDelta: number;
  balanceAfter: number;
  usdEquivalent: number;
}> {
  const db = readJsonDb();
  const currentBal = db.wallets?.[userId]?.appTokenBalance || 0;
  const outputRows = (db.taskOutputs || [])
    .filter((o) => o.userId === userId)
    .map((o) => ({
      id: o.id,
      timestamp: o.createdAt,
      category: 'TASK_OUTPUT',
      workflowName: `${o.appName}: ${o.title}`,
      promptSnippet: `${o.value}${o.sourceUrl ? ` (${o.sourceUrl})` : ''}`,
      tokensDelta: 0,
      balanceAfter: currentBal,
      usdEquivalent: 0,
    }));
  const ledgerRows = (db.ledger?.[userId] || []).map((entry) => ({
    id: entry.id,
    timestamp: entry.timestamp,
    category: entry.type,
    workflowName: entry.workflowName,
    promptSnippet: entry.metadata?.promptSnippet || '',
    tokensDelta: entry.tokensDelta,
    balanceAfter: entry.balanceAfter,
    usdEquivalent: entry.dollarEquivalent,
  }));
  const cronRows = (db.scheduledCrons || [])
    .filter((c) => c.userId === userId)
    .map((c) => ({
      id: c.id,
      timestamp: c.createdAt,
      category: 'CRON_SCHEDULE',
      workflowName: `${c.title} (${c.cronExpression})`,
      promptSnippet: c.prompt,
      tokensDelta: 0,
      balanceAfter: currentBal,
      usdEquivalent: 0,
    }));
  return [...outputRows, ...ledgerRows, ...cronRows];
}

// ===============================================================================================
// 24/7 SERVER-SIDE BACKGROUND EXECUTION RUN TRACKING
// ===============================================================================================
export async function upsertBackgroundRunInDb(run: DbBackgroundRun): Promise<DbBackgroundRun> {
  if (!run.id || run.id === '__proto__' || run.id === 'constructor' || run.id === 'prototype') {
    throw new Error('Invalid background run identifier.');
  }
  return withDbLock(async () => {
    const db = readJsonDb();
    const currentMap = db.backgroundRuns || {};
    const keys = Object.keys(currentMap);
    if (keys.length >= 400 && !Object.prototype.hasOwnProperty.call(currentMap, run.id)) {
      const sortedOldest = keys
        .map((k) => currentMap[k])
        .sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
      for (const old of sortedOldest.slice(0, keys.length - 350)) {
        delete currentMap[old.id];
      }
    }

    const updated: DbBackgroundRun = {
      ...run,
      updatedAt: run.updatedAt || new Date().toISOString(),
    };
    currentMap[updated.id] = updated;
    db.backgroundRuns = currentMap;
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { error } = await sb.from('omni_background_runs').upsert({
          id: updated.id,
          user_id: updated.userId,
          slot_id: updated.slotId,
          goal: updated.goal,
          current_app: updated.currentApp,
          platform: updated.platform,
          status: updated.status,
          current_step: updated.currentStep,
          max_steps: updated.maxSteps,
          steps: updated.steps,
          captured_records: updated.capturedRecords,
          error: updated.error || null,
          created_at: updated.createdAt,
          updated_at: updated.updatedAt,
        });
        if (error) logSupabaseNotice('omni_background_runs', error);
      } catch {}
    }

    return updated;
  });
}

export function getBackgroundRunFromDb(id: string): DbBackgroundRun | undefined {
  if (!id || id === '__proto__' || id === 'constructor' || id === 'prototype') {
    return undefined;
  }
  const db = readJsonDb();
  const map = db.backgroundRuns || {};
  return Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined;
}

export function getUserBackgroundRunsFromDb(userId: string): DbBackgroundRun[] {
  const db = readJsonDb();
  return Object.values(db.backgroundRuns || {})
    .filter((r) => r.userId === userId)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 50);
}

// ===============================================================================================
// WEBAUTHN PASSKEY CREDENTIALS & PERMANENT ACCOUNT DELETION
// ===============================================================================================
export async function savePasskeyInDb(
  cred: DbPasskeyCredential
): Promise<DbPasskeyCredential> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const userRecord = db.users[cred.userId];
    if (userRecord && userRecord.emailVerified === false) {
      throw new Error('Verified email confirmation is required before linking a Passkey credential.');
    }
    const record: DbPasskeyCredential = {
      ...cred,
      createdAt: cred.createdAt || new Date().toISOString(),
    };
    db.passkeys = {
      ...(db.passkeys || {}),
      [record.credentialId]: record,
    };
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { error } = await sb.from('omni_passkeys').upsert({
          credential_id: record.credentialId,
          user_id: record.userId,
          email: record.email,
          name: record.name,
          public_key_base64: record.publicKeyBase64,
          device_label: record.deviceLabel,
          created_at: record.createdAt,
        });
        if (error) logSupabaseNotice('omni_passkeys', error);
      } catch {}
    }

    return record;
  });
}

export async function getPasskeyFromDb(
  credentialId: string
): Promise<DbPasskeyCredential | undefined> {
  const cleanId = (credentialId || '').trim();
  if (!cleanId) return undefined;

  const db = readJsonDb();
  const localMatch = db.passkeys?.[cleanId];
  if (localMatch) return localMatch;

  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { data } = await sb
        .from('omni_passkeys')
        .select('*')
        .eq('credential_id', cleanId)
        .maybeSingle();
      if (data) {
        return {
          credentialId: data.credential_id,
          userId: data.user_id,
          email: data.email || '',
          name: data.name || 'Verified Operator',
          publicKeyBase64: data.public_key_base64 || '',
          deviceLabel: data.device_label || 'Passkey Device',
          createdAt: data.created_at || new Date().toISOString(),
        };
      }
    } catch {}
  }

  return undefined;
}

export async function createVerifiedPasskeySessionInDb(
  cred: DbPasskeyCredential,
  oldTokensToRevoke?: Array<string | null | undefined>
): Promise<{
  requires2fa?: boolean;
  pending2faToken?: string;
  token?: string;
  user: PublicDbUser & {
    isVerified: boolean;
    provider: string;
    emailConfirmedAt: string;
  };
  wallet?: DbWallet;
  ledger?: DbLedgerEntry[];
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const now = new Date().toISOString();
    const cleanEmail = (cred.email || '').trim().toLowerCase();

    if (Array.isArray(oldTokensToRevoke)) {
      for (const oldTok of oldTokensToRevoke) {
        if (oldTok && db.sessions[oldTok]) {
          delete db.sessions[oldTok];
        }
      }
    }

    let userRecord = db.users[cred.userId];
    if (!userRecord) {
      const referralCode = generateReferralCode(db);
      userRecord = {
        id: cred.userId,
        email: cleanEmail || `${cred.userId}@passkey.local`,
        name: cred.name || 'Passkey Operator',
        passwordHash: '',
        salt: '',
        referralCode,
        createdAt: now,
        twoFactorEnabled: false,
      };
      db.users[cred.userId] = userRecord;
      if (cleanEmail) {
        db.usersByEmail[cleanEmail] = cred.userId;
      }
    }

    if (userRecord.twoFactorEnabled && userRecord.twoFactorSecret) {
      const nowMs = Date.now();
      const pendingToken = `2fa_pend_${crypto.randomBytes(24).toString('hex')}`;
      db.pending2faTokens = db.pending2faTokens || {};
      for (const [k, p] of Object.entries(db.pending2faTokens)) {
        if (new Date(p.expiresAt).getTime() < nowMs) {
          delete db.pending2faTokens[k];
        }
      }
      db.pending2faTokens[pendingToken] = {
        token: pendingToken,
        userId: userRecord.id,
        email: userRecord.email,
        name: userRecord.name,
        provider: 'passkey',
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + PENDING_2FA_TTL_MS).toISOString(),
      };
      writeJsonDb(db);
      return {
        requires2fa: true,
        pending2faToken: pendingToken,
        user: {
          ...sanitizePublicUser(userRecord),
          isVerified: true,
          provider: 'passkey',
          emailConfirmedAt: userRecord.createdAt || now,
        },
      };
    }

    const wallet = ensureWalletInDb(db, cred.userId, userRecord.referredBy);
    const session = createSessionRecordInDb(db, userRecord, {
      verified: true,
      provider: 'passkey',
      tokenPrefix: 'omni_sess_pk_',
    });

    writeJsonDb(db);
    await Promise.all([
      syncUserToSupabase(userRecord),
      syncWalletToSupabase(wallet),
      syncSessionToSupabase(session),
    ]);

    return {
      requires2fa: false,
      token: session.token,
      user: {
        ...sanitizePublicUser(userRecord),
        isVerified: true,
        provider: 'passkey',
        emailConfirmedAt: userRecord.createdAt || now,
      },
      wallet,
      ledger: (db.ledger[cred.userId] || []).slice(-150),
    };
  });
}

export async function deleteUserAccountPermanentlyInDb(userId: string): Promise<{
  deleted: boolean;
  supabaseUserDeleted: boolean;
}> {
  await withDbLock(async () => {
    const db = readJsonDb();
    const existingUser = db.users[userId];
    const existingWallet = db.wallets[userId];
    const userEmailLower = existingUser?.email?.trim().toLowerCase();

    if (existingUser) {
      delete db.users[userId];
    }
    if (userEmailLower && db.usersByEmail[userEmailLower] === userId) {
      delete db.usersByEmail[userEmailLower];
    }
    for (const [emailKey, mappedUid] of Object.entries(db.usersByEmail || {})) {
      if (mappedUid === userId) {
        delete db.usersByEmail[emailKey];
      }
    }

    delete db.wallets[userId];
    delete db.ledger[userId];

    for (const [slotId, slot] of Object.entries(db.fleetExplicitSlots || {})) {
      if (slot.userId === userId) {
        delete db.fleetExplicitSlots[slotId];
      }
    }

    for (const [runId, run] of Object.entries(db.backgroundRuns || {})) {
      if (run.userId === userId) {
        delete db.backgroundRuns[runId];
      }
    }

    db.taskOutputs = (db.taskOutputs || []).filter((o) => o.userId !== userId);

    for (const [credId, cred] of Object.entries(db.passkeys || {})) {
      if (cred.userId === userId) {
        delete db.passkeys[credId];
      }
    }

    for (const [sessToken, sess] of Object.entries(db.sessions || {})) {
      if (sess.userId === userId) {
        delete db.sessions[sessToken];
      }
    }

    for (const [rtHash, rtRec] of Object.entries(db.refreshTokens || {})) {
      if (rtRec.userId === userId) {
        delete db.refreshTokens[rtHash];
      }
    }

    for (const [tdKey, tdRec] of Object.entries(db.trustedDevices || {})) {
      if (tdRec.userId === userId) {
        delete db.trustedDevices[tdKey];
      }
    }

    for (const [pendTok, pend] of Object.entries(db.pending2faTokens || {})) {
      if (pend.userId === userId) {
        delete db.pending2faTokens[pendTok];
      }
    }

    db.scheduledCrons = (db.scheduledCrons || []).filter((c) => c.userId !== userId);
    if (db.fleetProxyConfigs?.[userId]) {
      delete db.fleetProxyConfigs[userId];
    }
    for (const [grantId, grant] of Object.entries(db.adRunGrants || {})) {
      if (grant.userId === userId) {
        delete db.adRunGrants[grantId];
      }
    }
    for (const [ref, payment] of Object.entries(db.pendingPayments || {})) {
      if (payment.userId === userId) {
        delete db.pendingPayments[ref];
      }
    }
    for (const [tokHash, resetRec] of Object.entries(db.passwordResetTokens || {})) {
      if (resetRec.userId === userId) {
        delete db.passwordResetTokens[tokHash];
      }
    }
    for (const [idemKey, idemRec] of Object.entries(db.processedIdempotencyKeys || {})) {
      if (idemRec.userId === userId) {
        delete db.processedIdempotencyKeys[idemKey];
      }
    }
    if (userEmailLower) {
      if (db.accountLockouts?.[userEmailLower]) {
        delete db.accountLockouts[userEmailLower];
      }
      for (const lockKey of Object.keys(db.loginLockouts || {})) {
        if (lockKey.endsWith(`::${userEmailLower}`)) {
          delete db.loginLockouts[lockKey];
        }
      }
    }
    for (const [fId, fRec] of Object.entries(db.privateFiles || {})) {
      if (fRec.ownerUserId === userId) {
        delete db.privateFiles[fId];
        const privateRoot = path.resolve(process.cwd(), 'data', 'private_files');
        const resolved = path.resolve(fRec.storagePath || '');
        if (resolved.startsWith(`${privateRoot}${path.sep}`)) {
          try {
            if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
          } catch {}
        }
      }
    }
    for (const [appId, appRec] of Object.entries(db.cloudApps || {})) {
      if (appRec.userId === userId) {
        delete db.cloudApps[appId];
        const vaultRoot = path.resolve(process.cwd(), 'data', 'cloud_apps');
        const resolved = path.resolve(appRec.localPath || '');
        if (resolved.startsWith(`${vaultRoot}${path.sep}`)) {
          try {
            if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
          } catch {}
        }
      }
    }
    for (const [devId, devRec] of Object.entries(db.cloudDevices || {})) {
      if (devRec.userId === userId) {
        delete db.cloudDevices[devId];
      }
    }
    if (existingWallet?.referralCode && db.referrals[existingWallet.referralCode]?.ownerUserId === userId) {
      delete db.referrals[existingWallet.referralCode];
    }

    writeJsonDb(db);
  });

  let supabaseUserDeleted = false;
  const supabaseAdmin = getSupabaseClient();
  if (supabaseAdmin) {
    const deletions: Array<[string, string]> = [
      ['cloud_apps', 'user_id'],
      ['omni_passkeys', 'user_id'],
      ['omni_sessions', 'user_id'],
      ['omni_background_runs', 'user_id'],
      ['omni_task_outputs', 'user_id'],
      ['omni_scheduled_crons', 'user_id'],
      ['omni_quota_ledger', 'user_id'],
      ['omni_wallets', 'user_id'],
      ['omni_users', 'id'],
    ];
    for (const [tableName, columnName] of deletions) {
      try {
        await supabaseAdmin.from(tableName).delete().eq(columnName, userId);
      } catch {}
    }

    try {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (!error) {
        supabaseUserDeleted = true;
      } else {
        logSupabaseNotice('auth.admin.deleteUser', error);
      }
    } catch (err) {
      logSupabaseNotice('auth.admin.deleteUser', err);
    }
  }

  return { deleted: true, supabaseUserDeleted };
}

export function getTierForUserFast(userId: string): DbPlanTier {
  if (!userId) return 'free';
  const db = readJsonDb();
  return normalizeDbPlanTier(db.wallets[userId]?.planTier);
}

export async function getJwtClaimsSeedForUserInDb(userId: string): Promise<{
  userId: string;
  email: string;
  name: string;
  planTier: DbPlanTier;
  maxFleetSlots: number;
  permissions: string[];
  userExists: boolean;
}> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const user = db.users[userId];
    const wallet = ensureWalletInDb(db, userId);
    const planTier = normalizeDbPlanTier(wallet.planTier);
    const maxFleetSlots =
      typeof wallet.maxFleetSlots === 'number' && Number.isFinite(wallet.maxFleetSlots)
        ? Math.max(0, Math.floor(wallet.maxFleetSlots))
        : DB_PLAN_TIER_SLOTS[planTier];

    return {
      userId,
      email: user?.email || `${userId}@omniagent.local`,
      name: user?.name || 'Verified Operator',
      planTier,
      maxFleetSlots,
      permissions: getPermissionsForTier(planTier),
      userExists: Boolean(user),
    };
  });
}

export async function rotateRefreshSessionInDb(oldToken?: string | null): Promise<{
  ok: boolean;
  token?: string;
  user?: PublicDbUser & { isVerified: boolean; provider?: string };
  wallet?: DbWallet;
  ledger?: DbLedgerEntry[];
}> {
  const cleanOld = (oldToken || '').trim();
  if (!cleanOld) return { ok: false };

  const context = await getSessionContext(cleanOld);
  if (!context.authenticated || !context.verified || !context.user) {
    return { ok: false };
  }

  return withDbLock(async () => {
    const db = readJsonDb();
    const existingUser = db.users[context.user!.id];
    const wallet = ensureWalletInDb(db, context.user!.id, context.user!.referredBy);
    const userForSession: DbUser = existingUser || {
      id: context.user!.id,
      email: context.user!.email,
      name: context.user!.name,
      passwordHash: '',
      salt: '',
      referralCode: wallet.referralCode,
      referredBy: context.user!.referredBy,
      emailVerified: true,
      createdAt: context.user!.createdAt || new Date().toISOString(),
      twoFactorEnabled: Boolean(context.user!.twoFactorEnabled),
    };

    const provider = context.user!.provider || 'email';
    const nextSession = createSessionRecordInDb(db, userForSession, {
      verified: true,
      provider,
      tokenPrefix: provider === 'passkey' || cleanOld.startsWith('omni_sess_pk_') ? 'omni_sess_pk_' : 'omni_sess_',
      oldTokensToRevoke: [cleanOld],
    });
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.from('omni_sessions').delete().eq('token', cleanOld);
      } catch {}
    }
    await Promise.all([syncWalletToSupabase(wallet), syncSessionToSupabase(nextSession)]);

    return {
      ok: true,
      token: nextSession.token,
      user: {
        ...sanitizePublicUser(userForSession),
        isVerified: true,
        provider,
      },
      wallet,
      ledger: (db.ledger[userForSession.id] || []).slice(-150),
    };
  });
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
}

function issueRefreshTokenRecordInDb(
  db: OmniAgentJsonDb,
  userId: string,
  existingFamilyId?: string
): { rawRefreshToken: string; familyId: string; expiresAt: string } {
  db.refreshTokens = db.refreshTokens || {};
  const nowMs = Date.now();

  // Prune expired refresh tokens if store exceeds 2,500 entries
  const keys = Object.keys(db.refreshTokens);
  if (keys.length > 2500) {
    for (const k of keys) {
      const rec = db.refreshTokens[k];
      if (!rec || new Date(rec.expiresAt).getTime() <= nowMs) {
        delete db.refreshTokens[k];
      }
    }
  }

  const rawRefreshToken = crypto.randomBytes(48).toString('base64url');
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const familyId = existingFamilyId || crypto.randomUUID();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + REFRESH_TOKEN_TTL_MS).toISOString();

  db.refreshTokens[tokenHash] = {
    id: `rt_${crypto.randomUUID()}`,
    familyId,
    userId,
    tokenHash,
    used: false,
    revoked: false,
    createdAt,
    expiresAt,
  };

  return { rawRefreshToken, familyId, expiresAt };
}

export async function issueRefreshTokenFamilyInDb(
  userId: string,
  existingFamilyId?: string
): Promise<{ rawRefreshToken: string; familyId: string; expiresAt: string }> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const issued = issueRefreshTokenRecordInDb(db, userId, existingFamilyId);
    writeJsonDb(db);
    return issued;
  });
}

export async function inspectRefreshTokenInDb(rawRefreshToken?: string | null): Promise<{
  valid: boolean;
  reason?: 'missing' | 'invalid_or_expired' | 'token_reuse_detected';
  userId?: string;
  user?: PublicDbUser & { isVerified: boolean; provider?: string };
}> {
  const cleanRaw = (rawRefreshToken || '').trim();
  if (!cleanRaw) return { valid: false, reason: 'missing' };

  const tokenHash = hashRefreshToken(cleanRaw);
  const db = readJsonDb();
  const record = db.refreshTokens?.[tokenHash];
  if (!record || record.revoked || new Date(record.expiresAt).getTime() <= Date.now()) {
    return { valid: false, reason: 'invalid_or_expired' };
  }
  if (record.used) {
    return { valid: false, reason: 'token_reuse_detected', userId: record.userId };
  }
  const user = db.users[record.userId];
  if (!user) {
    return { valid: false, reason: 'invalid_or_expired' };
  }
  return {
    valid: true,
    userId: user.id,
    user: {
      ...sanitizePublicUser(user),
      isVerified: user.emailVerified !== false,
      provider: 'email',
    },
  };
}

export async function rotateRefreshTokenWithTheftDetectionInDb(rawRefreshToken?: string | null): Promise<{
  ok: boolean;
  reason?: 'invalid_or_expired' | 'token_reuse_detected';
  userId?: string;
  familyId?: string;
  newRawRefreshToken?: string;
  expiresAt?: string;
}> {
  const cleanRaw = (rawRefreshToken || '').trim();
  if (!cleanRaw) {
    return { ok: false, reason: 'invalid_or_expired' };
  }

  const tokenHash = hashRefreshToken(cleanRaw);
  let reuseDetectedUserId: string | undefined;
  let reuseDetectedFamilyId: string | undefined;

  const outcome = await withDbLock(async (): Promise<{
    ok: boolean;
    reason?: 'invalid_or_expired' | 'token_reuse_detected';
    userId?: string;
    familyId?: string;
    newRawRefreshToken?: string;
    expiresAt?: string;
  }> => {
    const db = readJsonDb();
    db.refreshTokens = db.refreshTokens || {};
    const record = db.refreshTokens[tokenHash];

    if (!record || record.revoked || new Date(record.expiresAt).getTime() <= Date.now()) {
      return { ok: false, reason: 'invalid_or_expired' };
    }

    // THEFT / COPY DETECTION: Replay of an already-rotated refresh token compromises the entire family
    if (record.used === true) {
      for (const [h, rt] of Object.entries(db.refreshTokens)) {
        if (rt.familyId === record.familyId) {
          rt.revoked = true;
          db.refreshTokens[h] = rt;
        }
      }
      for (const [sessTok, sess] of Object.entries(db.sessions || {})) {
        if (sess.userId === record.userId) {
          delete db.sessions[sessTok];
        }
      }
      writeJsonDb(db);
      reuseDetectedUserId = record.userId;
      reuseDetectedFamilyId = record.familyId;
      return {
        ok: false,
        reason: 'token_reuse_detected',
        userId: record.userId,
        familyId: record.familyId,
      };
    }

    const ownerUser = db.users[record.userId];
    if (!ownerUser && !db.wallets[record.userId]) {
      record.revoked = true;
      db.refreshTokens[tokenHash] = record;
      writeJsonDb(db);
      return { ok: false, reason: 'invalid_or_expired' };
    }

    // Mark current token used & mint successor in the same family
    record.used = true;
    db.refreshTokens[tokenHash] = record;

    const next = issueRefreshTokenRecordInDb(db, record.userId, record.familyId);
    writeJsonDb(db);

    return {
      ok: true,
      userId: record.userId,
      familyId: next.familyId,
      newRawRefreshToken: next.rawRefreshToken,
      expiresAt: next.expiresAt,
    };
  });

  if (outcome.reason === 'token_reuse_detected' && reuseDetectedUserId) {
    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.from('omni_sessions').delete().eq('user_id', reuseDetectedUserId);
      } catch {}
    }
    await recordSecurityAuditEvent({
      severity: 'critical',
      eventType: 'REFRESH_TOKEN_REUSE_DETECTED',
      userId: reuseDetectedUserId,
      details: `Refresh token reuse detected in family ${reuseDetectedFamilyId}; revoked entire token family and all active user sessions.`,
    });
  }

  return outcome;
}

export async function revokeRefreshFamilyByRawTokenInDb(rawRefreshToken?: string | null): Promise<void> {
  const cleanRaw = (rawRefreshToken || '').trim();
  if (!cleanRaw) return;
  const tokenHash = hashRefreshToken(cleanRaw);
  await withDbLock(async () => {
    const db = readJsonDb();
    db.refreshTokens = db.refreshTokens || {};
    const target = db.refreshTokens[tokenHash];
    if (!target) return;
    for (const [h, rt] of Object.entries(db.refreshTokens)) {
      if (rt.familyId === target.familyId) {
        rt.revoked = true;
        db.refreshTokens[h] = rt;
      }
    }
    writeJsonDb(db);
  });
}

export async function revokeAllRefreshFamiliesForUserInDb(userId: string): Promise<void> {
  if (!userId) return;
  await withDbLock(async () => {
    const db = readJsonDb();
    db.refreshTokens = db.refreshTokens || {};
    let changed = false;
    for (const [h, rt] of Object.entries(db.refreshTokens)) {
      if (rt.userId === userId && !rt.revoked) {
        rt.revoked = true;
        db.refreshTokens[h] = rt;
        changed = true;
      }
    }
    if (changed) {
      writeJsonDb(db);
    }
  });
}

function makeTrustedDeviceStorageKey(userId: string, deviceId: string): string {
  return `${userId}::${deviceId}`;
}

export function evaluateDeviceTrustInDb(input: {
  userId?: string | null;
  email?: string | null;
  deviceId?: string | null;
  deviceHash: string;
  ipPrefix: string;
}): {
  isKnownDevice: boolean;
  isKnownIpPrefix: boolean;
  trustedDevice?: DbTrustedDevice;
} {
  const db = readJsonDb();
  let resolvedUserId = (input.userId || '').trim();
  if (!resolvedUserId && input.email && isValidStrictEmail(input.email)) {
    const cleanEmail = input.email.trim().toLowerCase();
    resolvedUserId = getSafeUserIdByEmail(db, cleanEmail) || '';
  }

  if (!resolvedUserId) {
    return { isKnownDevice: false, isKnownIpPrefix: false };
  }

  const devicesForUser = Object.values(db.trustedDevices || {}).filter(
    (d) => d.userId === resolvedUserId
  );
  if (devicesForUser.length === 0) {
    return { isKnownDevice: false, isKnownIpPrefix: false };
  }

  const cleanDeviceId = (input.deviceId || '').trim();
  const cleanDeviceHash = (input.deviceHash || '').trim();
  const cleanIpPrefix = (input.ipPrefix || '').trim();

  const isKnownIpPrefix = Boolean(
    cleanIpPrefix && devicesForUser.some((d) => d.ipPrefix === cleanIpPrefix)
  );

  let matchedDevice: DbTrustedDevice | undefined;
  if (cleanDeviceId && cleanDeviceHash) {
    const direct = db.trustedDevices?.[makeTrustedDeviceStorageKey(resolvedUserId, cleanDeviceId)];
    if (direct && direct.userId === resolvedUserId && direct.deviceHash === cleanDeviceHash) {
      matchedDevice = direct;
    }
  }

  return {
    isKnownDevice: Boolean(matchedDevice),
    isKnownIpPrefix,
    trustedDevice: matchedDevice,
  };
}

export async function recordTrustedDeviceInDb(device: DbTrustedDevice): Promise<DbTrustedDevice> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.trustedDevices = db.trustedDevices || {};
    const storageKey = makeTrustedDeviceStorageKey(device.userId, device.deviceId);
    const existing = db.trustedDevices[storageKey];
    const nowIso = new Date().toISOString();

    const saved: DbTrustedDevice = {
      deviceId: device.deviceId,
      userId: device.userId,
      deviceHash: device.deviceHash,
      tlsCipherHint: device.tlsCipherHint,
      ipPrefix: device.ipPrefix,
      userAgentSummary: device.userAgentSummary,
      trustScore: Math.max(
        50,
        Math.min(100, existing ? Math.max(existing.trustScore, device.trustScore) : device.trustScore)
      ),
      firstSeenAt: existing?.firstSeenAt || device.firstSeenAt || nowIso,
      lastSeenAt: device.lastSeenAt || nowIso,
    };

    db.trustedDevices[storageKey] = saved;

    // Prune oldest trusted devices if table grows unusually large (> 10,000 entries)
    const keys = Object.keys(db.trustedDevices);
    if (keys.length > 10000) {
      keys
        .sort(
          (a, b) =>
            new Date(db.trustedDevices[a].lastSeenAt).getTime() -
            new Date(db.trustedDevices[b].lastSeenAt).getTime()
        )
        .slice(0, keys.length - 10000)
        .forEach((oldKey) => {
          delete db.trustedDevices[oldKey];
        });
    }

    writeJsonDb(db);
    return saved;
  });
}

export async function createPrivateFileRecordInDb(input: {
  id?: string;
  ownerUserId: string;
  allowedClientUserIds?: string[];
  fileName: string;
  storagePath: string;
  mimeType: string;
  isPrivateLabel: boolean;
  createdAt?: string;
}): Promise<DbPrivateFileRecord> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.privateFiles = db.privateFiles || {};
    const id = (input.id || `pf_${crypto.randomBytes(12).toString('hex')}`).trim();
    const record: DbPrivateFileRecord = {
      id,
      ownerUserId: input.ownerUserId,
      allowedClientUserIds: Array.from(
        new Set(
          (Array.isArray(input.allowedClientUserIds) ? input.allowedClientUserIds : [])
            .map((uid) => String(uid || '').trim())
            .filter(Boolean)
        )
      ),
      fileName: path.basename(String(input.fileName || 'download.bin')).slice(0, 180) || 'download.bin',
      storagePath: input.storagePath,
      mimeType: String(input.mimeType || 'application/octet-stream').trim() || 'application/octet-stream',
      isPrivateLabel: Boolean(input.isPrivateLabel),
      createdAt: input.createdAt || new Date().toISOString(),
    };
    db.privateFiles[id] = record;
    writeJsonDb(db);
    return record;
  });
}

export function getPrivateFileRecordByIdInDb(fileId: string): DbPrivateFileRecord | null {
  const cleanId = String(fileId || '').trim();
  if (!cleanId) return null;
  const db = readJsonDb();
  return db.privateFiles?.[cleanId] || null;
}

export function listPrivateFilesForUserInDb(userId: string): DbPrivateFileRecord[] {
  const cleanUserId = String(userId || '').trim();
  if (!cleanUserId) return [];
  const db = readJsonDb();
  return Object.values(db.privateFiles || {})
    .filter((f) => f.ownerUserId === cleanUserId || f.allowedClientUserIds.includes(cleanUserId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function updatePrivateFileAccessInDb(
  fileId: string,
  ownerUserId: string,
  allowedClientUserIds: string[]
): Promise<DbPrivateFileRecord | null> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existing = db.privateFiles?.[fileId];
    if (!existing || existing.ownerUserId !== ownerUserId) {
      return null;
    }
    existing.allowedClientUserIds = Array.from(
      new Set(
        allowedClientUserIds.map((uid) => String(uid || '').trim()).filter(Boolean)
      )
    );
    db.privateFiles[fileId] = existing;
    writeJsonDb(db);
    return existing;
  });
}

// ===============================================================================================
// POLAR BILLING, COMPUTE CREDITS, CLOUD APP VAULT & MULTI-OS CLOUD DEVICES
// ===============================================================================================
export async function recordPolarWebhookEventOnceInDb(
  webhookId: string,
  eventType: string
): Promise<boolean> {
  const cleanId = String(webhookId || '').trim();
  if (!cleanId) return false;
  return withDbLock(async () => {
    const db = readJsonDb();
    db.processedPolarEvents = db.processedPolarEvents || {};
    if (Object.prototype.hasOwnProperty.call(db.processedPolarEvents, cleanId)) {
      return false;
    }
    const now = new Date().toISOString();
    const keys = Object.keys(db.processedPolarEvents);
    if (keys.length > 5000) {
      for (const oldKey of keys.slice(0, keys.length - 4000)) {
        delete db.processedPolarEvents[oldKey];
      }
    }
    db.processedPolarEvents[cleanId] = `${eventType}:${now}`;
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.from('omni_polar_webhook_events').upsert({
          webhook_id: cleanId,
          event_type: eventType,
          processed_at: now,
        });
      } catch {}
    }
    return true;
  });
}

export async function deductCloudVmTokensInDb(
  userId: string,
  tokens: number,
  osType?: DbCloudOsType
): Promise<{ ok: boolean; remainingTokens: number; tokensDeducted: number; wallet: DbWallet }> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const wallet = ensureWalletInDb(db, userId);
    const amount = Math.max(0, Math.round(Number(tokens) || 0));
    if (amount === 0) {
      return { ok: true, remainingTokens: wallet.appTokenBalance, tokensDeducted: 0, wallet };
    }
    if ((wallet.appTokenBalance || 0) < amount) {
      const drained = Math.max(0, wallet.appTokenBalance || 0);
      const now = new Date().toISOString();
      wallet.appTokenBalance = 0;
      wallet.lifetimeTokensUsed = (wallet.lifetimeTokensUsed || 0) + drained;
      wallet.updatedAt = now;
      db.wallets[userId] = wallet;
      if (drained > 0) {
        const entry: DbLedgerEntry = {
          id: `vm-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          userId,
          timestamp: now,
          type: 'AUTOMATION_RUN',
          workflowName: `Cloud VM Compute (${(osType || 'cloud').toUpperCase()})`,
          tokensDelta: -drained,
          balanceAfter: 0,
          dollarEquivalent: Number((drained / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
          metadata: { provider: 'Cloud VM Compute Metering' },
        };
        db.ledger[userId] = [...(db.ledger[userId] || []), entry].slice(-150);
      }
      writeJsonDb(db);
      await syncWalletToSupabase(wallet);
      return { ok: false, remainingTokens: 0, tokensDeducted: drained, wallet };
    }

    const now = new Date().toISOString();
    wallet.appTokenBalance = Math.max(0, (wallet.appTokenBalance || 0) - amount);
    wallet.lifetimeTokensUsed = (wallet.lifetimeTokensUsed || 0) + amount;
    wallet.updatedAt = now;
    db.wallets[userId] = wallet;

    const entry: DbLedgerEntry = {
      id: `vm-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userId,
      timestamp: now,
      type: 'AUTOMATION_RUN',
      workflowName: `Cloud VM Compute (${(osType || 'cloud').toUpperCase()})`,
      tokensDelta: -amount,
      balanceAfter: wallet.appTokenBalance,
      dollarEquivalent: Number((amount / SERVER_TOKENS_PER_DOLLAR).toFixed(4)),
      metadata: { provider: 'Cloud VM Compute Metering' },
    };
    db.ledger[userId] = [...(db.ledger[userId] || []), entry].slice(-150);

    writeJsonDb(db);
    await Promise.all([syncWalletToSupabase(wallet), syncLedgerEntryToSupabase(entry)]);
    return { ok: true, remainingTokens: wallet.appTokenBalance, tokensDeducted: amount, wallet };
  });
}

export async function probeDbHealthReadWrite(): Promise<{
  ok: boolean;
  backend: 'supabase' | 'local_json';
  latencyMs: number;
  error?: string;
}> {
  const startedAt = Date.now();
  try {
    const db = readJsonDb();
    if (!db || typeof db !== 'object') {
      return { ok: false, backend: 'local_json', latencyMs: Date.now() - startedAt, error: 'DB unreadable' };
    }
    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb.from('omni_wallets').select('user_id').limit(1);
      if (error) {
        return {
          ok: false,
          backend: 'supabase',
          latencyMs: Date.now() - startedAt,
          error: error.message,
        };
      }
      return { ok: true, backend: 'supabase', latencyMs: Date.now() - startedAt };
    }
    // Verify writable data directory
    fs.accessSync(DATA_DIR, fs.constants.R_OK | fs.constants.W_OK);
    return { ok: true, backend: 'local_json', latencyMs: Date.now() - startedAt };
  } catch (err: any) {
    return {
      ok: false,
      backend: getStorageMode() === 'supabase' ? 'supabase' : 'local_json',
      latencyMs: Date.now() - startedAt,
      error: err?.message || 'Database health probe failed',
    };
  }
}

export async function applyPolarSubscriptionStateInDb(input: {
  userId?: string;
  polarCustomerId?: string;
  polarSubscriptionId?: string;
  status: string;
  planTier?: DbPlanTier;
}): Promise<DbWallet | null> {
  return withDbLock(async () => {
    const db = readJsonDb();
    let targetUserId = input.userId?.trim() || '';
    if (!targetUserId && input.polarCustomerId) {
      const match = Object.values(db.wallets).find(
        (w) => w.polarCustomerId === input.polarCustomerId || w.polarSubscriptionId === input.polarSubscriptionId
      );
      if (match) targetUserId = match.userId;
    }
    if (!targetUserId && input.polarSubscriptionId) {
      const match = Object.values(db.wallets).find((w) => w.polarSubscriptionId === input.polarSubscriptionId);
      if (match) targetUserId = match.userId;
    }
    if (!targetUserId) return null;

    const wallet = ensureWalletInDb(db, targetUserId);
    const cleanStatus = String(input.status || 'active').toLowerCase();
    const now = new Date().toISOString();

    if (input.polarCustomerId) wallet.polarCustomerId = input.polarCustomerId;
    if (input.polarSubscriptionId) wallet.polarSubscriptionId = input.polarSubscriptionId;
    wallet.subscriptionStatus = cleanStatus;
    wallet.updatedAt = now;

    if (cleanStatus === 'revoked' || cleanStatus === 'canceled' || cleanStatus === 'cancelled') {
      wallet.planTier = 'free';
      wallet.maxFleetSlots = 0;
      // Stop active cloud devices on downgrade to free tier
      for (const [devId, dev] of Object.entries(db.cloudDevices || {})) {
        if (dev.userId === targetUserId && dev.status === 'running') {
          db.cloudDevices[devId] = { ...dev, status: 'stopped', updatedAt: now };
        }
      }
    } else if (input.planTier) {
      const normalized = normalizeDbPlanTier(input.planTier);
      wallet.planTier = normalized;
      wallet.maxFleetSlots = Math.max(wallet.maxFleetSlots || 0, DB_PLAN_TIER_SLOTS[normalized]);
    }

    db.wallets[targetUserId] = wallet;
    writeJsonDb(db);
    await syncWalletToSupabase(wallet);
    return wallet;
  });
}

export function getCloudAppVaultUsageBytesForUser(userId: string): number {
  const db = readJsonDb();
  return Object.values(db.cloudApps || {})
    .filter((a) => a.userId === userId)
    .reduce((sum, a) => sum + Math.max(0, Number(a.fileSizeBytes) || 0), 0);
}

export async function createCloudAppInDb(record: DbCloudAppRecord): Promise<DbCloudAppRecord> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.cloudApps = db.cloudApps || {};
    db.cloudApps[record.id] = record;
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { error } = await sb.from('cloud_apps').upsert({
          id: record.id,
          user_id: record.userId,
          name: record.name,
          os_type: record.osType,
          file_format: record.fileFormat,
          storage_bucket: record.storageBucket,
          storage_path: record.storagePath,
          file_size_bytes: record.fileSizeBytes,
          sha256: record.sha256,
          package_identifier: record.packageIdentifier || null,
          created_at: record.createdAt,
        });
        if (error) logSupabaseNotice('cloud_apps', error);
      } catch {}
    }

    return record;
  });
}

export function listCloudAppsForUserFromDb(userId: string): DbCloudAppRecord[] {
  const db = readJsonDb();
  return Object.values(db.cloudApps || {})
    .filter((a) => a.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getCloudAppByIdFromDb(id: string): DbCloudAppRecord | undefined {
  const db = readJsonDb();
  return db.cloudApps?.[id];
}

export async function deleteCloudAppInDb(
  id: string,
  userId: string
): Promise<{ ok: true; record: DbCloudAppRecord } | { ok: false; status: 403 | 404; error: string }> {
  return withDbLock(async () => {
    const db = readJsonDb();
    const existing = db.cloudApps?.[id];
    if (!existing) {
      return { ok: false, status: 404, error: 'Cloud app binary not found.' };
    }
    if (existing.userId !== userId) {
      return { ok: false, status: 403, error: 'Forbidden: you do not own this cloud app binary.' };
    }
    delete db.cloudApps[id];
    writeJsonDb(db);

    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.from('cloud_apps').delete().eq('id', id).eq('user_id', userId);
      } catch {}
    }

    return { ok: true, record: existing };
  });
}

export async function upsertCloudDeviceInDb(session: DbCloudDeviceSession): Promise<DbCloudDeviceSession> {
  return withDbLock(async () => {
    const db = readJsonDb();
    db.cloudDevices = db.cloudDevices || {};
    db.cloudDevices[session.id] = session;
    writeJsonDb(db);
    return session;
  });
}

export function listCloudDevicesForUserFromDb(userId: string): DbCloudDeviceSession[] {
  const db = readJsonDb();
  return Object.values(db.cloudDevices || {})
    .filter((d) => d.userId === userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function listAllRunningCloudDevicesFromDb(): DbCloudDeviceSession[] {
  const db = readJsonDb();
  return Object.values(db.cloudDevices || {}).filter((d) => d.status === 'running');
}

export function getCloudDeviceByIdFromDb(id: string): DbCloudDeviceSession | undefined {
  const db = readJsonDb();
  return db.cloudDevices?.[id];
}

function parseNonNegativeIntEnv(raw: string | undefined, fallback: number): number {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.floor(parsed);
}

function parseNonNegativeFloatEnv(raw: string | undefined, fallback: number): number {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

export function getInfraBudgetConfigFromEnv(): InfraBudgetConfig {
  return {
    maxGlobalActiveVms: parseNonNegativeIntEnv(process.env.MAX_GLOBAL_ACTIVE_VMS, 12),
    maxMonthlyCloudSpendUsd: parseNonNegativeFloatEnv(process.env.MAX_MONTHLY_CLOUD_SPEND_USD, 100),
    estimatedCostPerMinuteUsd: {
      android: parseNonNegativeFloatEnv(process.env.COST_PER_MIN_ANDROID_USD, 0.004),
      linux: parseNonNegativeFloatEnv(process.env.COST_PER_MIN_LINUX_USD, 0.008),
      windows: parseNonNegativeFloatEnv(process.env.COST_PER_MIN_WINDOWS_USD, 0.025),
      ios: parseNonNegativeFloatEnv(process.env.COST_PER_MIN_IOS_USD, 0.08),
    },
  };
}

export function getCurrentBillingMonth(date: Date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

export async function recordCloudInfraUsageLogInDb(input: {
  sessionId: string;
  userId: string;
  osType: DbCloudOsType;
  minutesBilled?: number;
  estimatedCostUsd?: number;
  billingMonth?: string;
  createdAt?: string;
}): Promise<DbCloudInfraUsageLog> {
  const config = getInfraBudgetConfigFromEnv();
  const minutesBilled = Math.max(1, Math.round(Number(input.minutesBilled) || 1));
  const perMinUsd = config.estimatedCostPerMinuteUsd[input.osType] ?? 0;
  const estimatedCostUsd =
    typeof input.estimatedCostUsd === 'number' &&
    Number.isFinite(input.estimatedCostUsd) &&
    input.estimatedCostUsd >= 0
      ? Number(input.estimatedCostUsd.toFixed(6))
      : Number((perMinUsd * minutesBilled).toFixed(6));
  const createdAt = input.createdAt || new Date().toISOString();
  const billingMonth =
    typeof input.billingMonth === 'string' && /^\d{4}-\d{2}$/.test(input.billingMonth.trim())
      ? input.billingMonth.trim()
      : createdAt.slice(0, 7);

  const record: DbCloudInfraUsageLog = {
    id: `infra_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    sessionId: String(input.sessionId || '').trim(),
    userId: String(input.userId || '').trim(),
    osType: input.osType,
    minutesBilled,
    estimatedCostUsd,
    billingMonth,
    createdAt,
  };

  await withDbLock(async () => {
    const db = readJsonDb();
    db.cloudInfraUsageLogs = Array.isArray(db.cloudInfraUsageLogs) ? db.cloudInfraUsageLogs : [];
    db.cloudInfraUsageLogs.push(record);
    if (db.cloudInfraUsageLogs.length > 50_000) {
      db.cloudInfraUsageLogs = db.cloudInfraUsageLogs.slice(-40_000);
    }
    writeJsonDb(db);
  });

  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { error } = await sb.from('cloud_infra_usage_logs').upsert({
        id: record.id,
        session_id: record.sessionId,
        user_id: record.userId,
        os_type: record.osType,
        minutes_billed: record.minutesBilled,
        estimated_cost_usd: record.estimatedCostUsd,
        billing_month: record.billingMonth,
        created_at: record.createdAt,
      });
      if (error) logSupabaseNotice('cloud_infra_usage_logs', error);
    } catch (err) {
      logSupabaseNotice('cloud_infra_usage_logs', err);
    }
  }

  return record;
}

export async function getCurrentMonthEstimatedCloudSpendUsd(
  billingMonth: string = getCurrentBillingMonth()
): Promise<number> {
  const cleanMonth = /^\d{4}-\d{2}$/.test(String(billingMonth || '').trim())
    ? String(billingMonth).trim()
    : getCurrentBillingMonth();

  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('cloud_infra_usage_logs')
        .select('estimated_cost_usd')
        .eq('billing_month', cleanMonth);
      if (!error && Array.isArray(data)) {
        const total = data.reduce(
          (sum, row: any) => sum + Math.max(0, Number(row?.estimated_cost_usd) || 0),
          0
        );
        return Number(total.toFixed(6));
      }
      if (error) logSupabaseNotice('cloud_infra_usage_logs', error);
    } catch (err) {
      logSupabaseNotice('cloud_infra_usage_logs', err);
    }
  }

  const db = readJsonDb();
  const total = (db.cloudInfraUsageLogs || [])
    .filter((log) => log.billingMonth === cleanMonth)
    .reduce((sum, log) => sum + Math.max(0, Number(log.estimatedCostUsd) || 0), 0);
  return Number(total.toFixed(6));
}

export async function getGlobalActiveCloudVmCount(): Promise<number> {
  const db = readJsonDb();
  return Object.values(db.cloudDevices || {}).filter(
    (d) => d.status === 'running' || d.status === 'provisioning'
  ).length;
}

export async function getGlobalActiveCloudVmsByOsCounts(): Promise<Record<DbCloudOsType, number>> {
  const db = readJsonDb();
  const counts: Record<DbCloudOsType, number> = {
    android: 0,
    linux: 0,
    windows: 0,
    ios: 0,
  };
  for (const dev of Object.values(db.cloudDevices || {})) {
    if (dev.status === 'running' || dev.status === 'provisioning') {
      counts[dev.osType] = (counts[dev.osType] || 0) + 1;
    }
  }
  return counts;
}
