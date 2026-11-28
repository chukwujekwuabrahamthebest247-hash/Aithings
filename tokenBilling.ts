/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * OmniAgent OS Billing, Multi-OS Cloud Compute & Unified Token Quota Definitions
 *
 * Pricing Tiers (1 Unified Token Balance for AI Reasoning + Cloud VM Compute):
 *   - free ($0): Browser Simulated Phone + Local Chrome Extension ($0 cloud compute cost)
 *   - pro ($15/mo): 20M Tokens/mo, Android + Linux Cloud VMs, 1 Concurrent VM, 5 Fleet Slots, 2 GB App Vault, Ad-Free
 *   - business ($55/mo): 85M Tokens/mo, + Windows Cloud VM, 3 Concurrent VMs, 50 Fleet Slots, 15 GB App Vault, 24/7 Runs, Ad-Free
 *   - enterprise ($150/mo): 250M Tokens/mo, + Real iOS Cloud VM, 10 Concurrent VMs, 500 Fleet Slots, 50 GB App Vault, Ad-Free
 *   - topup ($12 one-time, unlimited repeats): +15M Rollover Tokens (never expires)
 */
export const DEFAULT_INITIAL_BALANCE = 0; // Zero welcome grant: new accounts start with 0 tokens
export const TOKENS_PER_DOLLAR = 2_500_000;
export const PRO_PACKAGE_DOLLARS = 15;
export const PRO_PACKAGE_TOKENS = 20_000_000;
export const STANDARD_PACKAGE_DOLLARS = PRO_PACKAGE_DOLLARS;
export const STANDARD_PACKAGE_TOKENS = PRO_PACKAGE_TOKENS;
export const TOPUP_15M_DOLLARS = 12;
export const TOPUP_15M_TOKENS = 15_000_000;
export const LOW_QUOTA_ALERT_THRESHOLD = 250_000; // $0.10 value
export const AUTOMATION_MARKUP_MULTIPLIER = 1;

// Strict Action-Based Token Deduction Rates
export const APP_INSTALL_TOKEN_COST = 25_000;
export const PROMPT_PLANNING_TOKEN_COST = 5_000;
export const EXECUTION_STEP_TOKEN_COST = 1_500;

// Free Tier Website Automation Daily Limits (Chrome + Qwen, 4 ad-supported tasks/UTC day, max 15 steps/task)
export const FREE_DAILY_WEBSITE_RUNS_LIMIT = 4;
export const FREE_WEBSITE_RUN_MAX_STEPS = 15;
// Free Tier Ad-Supported Trial Limits (aliases kept for compatibility)
export const FREE_DAILY_AD_RUNS_LIMIT = FREE_DAILY_WEBSITE_RUNS_LIMIT;
export const FREE_AD_RUN_MAX_STEPS = FREE_WEBSITE_RUN_MAX_STEPS;

// 5M Token Referral Program: 5,000,000 Free Tokens whenever invited friend buys first $15+ pack
export const REFERRAL_BONUS_TOKENS = 5_000_000;
export const REFERRAL_QUALIFYING_PURCHASE_USD = 15;

export type PlanTier = 'free' | 'pro' | 'business' | 'enterprise';
export type CloudOsType = 'android' | 'linux' | 'windows' | 'ios';

// Weighted Multi-OS Cloud VM Unified Token Burn Rates (tokens deducted per running minute)
export const VM_TOKEN_BURN_RATES: Record<CloudOsType, number> = {
  android: 50_000,
  linux: 100_000,
  windows: 250_000,
  ios: 750_000,
};

export const MONTHLY_TOKEN_LIMITS: Record<PlanTier, number> = {
  free: 0,
  pro: 20_000_000,
  business: 85_000_000,
  enterprise: 250_000_000,
};

export const MIN_CLOUD_BOOT_MINUTES = 5;

export const APP_VAULT_LIMIT_BYTES: Record<PlanTier, number> = {
  free: 0,
  pro: 2 * 1024 * 1024 * 1024, // 2 GB
  business: 15 * 1024 * 1024 * 1024, // 15 GB
  enterprise: 50 * 1024 * 1024 * 1024, // 50 GB
};

export const CONCURRENT_VM_LIMITS: Record<PlanTier, number> = {
  free: 0,
  pro: 1,
  business: 3,
  enterprise: 10,
};

export const CLOUD_OS_REQUIRED_TIER: Record<CloudOsType, Exclude<PlanTier, 'free'>> = {
  android: 'pro',
  linux: 'pro',
  windows: 'business',
  ios: 'enterprise',
};

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  referralCode: string;
  referredBy?: string;
  createdAt: string;
  emailConfirmedAt?: string | null;
  isVerified?: boolean;
  avatarUrl?: string;
  provider?: string;
  twoFactorEnabled?: boolean;
}

export interface QuotaLedgerEntry {
  id: string;
  timestamp: string;
  type: 'TOPUP' | 'AUTOMATION_RUN' | 'REFUND' | 'REFERRAL_BONUS';
  workflowName: string;
  tokensDelta: number;
  balanceAfter: number;
  dollarEquivalent: number;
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

export const TIER_RANK: Record<PlanTier, number> = {
  free: 0,
  pro: 1,
  business: 2,
  enterprise: 3,
};

export const PLAN_TIER_RANK = TIER_RANK;

export const PLAN_TIER_SLOTS: Record<PlanTier, number> = {
  free: 0,
  pro: 5,
  business: 50,
  enterprise: 500,
};

export function normalizePlanTier(raw: unknown): PlanTier {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'enterprise' || s === 'agency') return 'enterprise';
  if (s === 'business') return 'business';
  if (s === 'pro' || s === 'standard') return 'pro';
  return 'free';
}

export function hasTierAccess(
  userTier: PlanTier | string | undefined,
  requiredTier: PlanTier
): boolean {
  const normalized = normalizePlanTier(userTier);
  return (TIER_RANK[normalized] ?? 0) >= (TIER_RANK[requiredTier] ?? 0);
}

export function getMaxInstalledAppsForTier(tier: PlanTier | string | undefined): number {
  const normalized = normalizePlanTier(tier);
  if (normalized === 'enterprise') return 9999;
  if (normalized === 'business') return 40;
  if (normalized === 'pro') return 15;
  return 3;
}

export function canUseCloudOsForTier(
  userTier: PlanTier | string | undefined,
  osType: CloudOsType
): boolean {
  return hasTierAccess(userTier, CLOUD_OS_REQUIRED_TIER[osType]);
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

export const FREE_TIER_WHITELIST_APP_IDS = [
  'chrome',
  'whatsapp',
  'telegram',
  'instagram',
  'store-instagram',
  'store-instagram-ios',
  'gmail',
  'spotify',
  'store-spotify',
  'store-spotify-ios',
] as const;

export const FREE_TIER_WHITELIST_PACKAGE_NAMES = [
  'com.android.chrome',
  'com.google.chrome.ios',
  'com.whatsapp',
  'net.whatsapp.whatsapp',
  'org.telegram.messenger',
  'ph.telegra.telegraph',
  'com.instagram.android',
  'com.burbn.instagram',
  'com.google.android.gm',
  'com.google.gmail',
  'com.spotify.music',
  'com.spotify.client',
] as const;

export function isFreeTierWhitelistedApp(app: {
  id?: string;
  name?: string;
  packageName?: string;
  bundleId?: string;
}): boolean {
  const id = (app.id || '').toLowerCase().trim();
  const pkg = (app.packageName || '').toLowerCase().trim();
  const bundle = (app.bundleId || '').toLowerCase().trim();
  const name = (app.name || '').toLowerCase().trim();
  if ((FREE_TIER_WHITELIST_APP_IDS as readonly string[]).includes(id)) return true;
  if (pkg && (FREE_TIER_WHITELIST_PACKAGE_NAMES as readonly string[]).includes(pkg)) return true;
  if (bundle && (FREE_TIER_WHITELIST_PACKAGE_NAMES as readonly string[]).includes(bundle)) return true;
  return ['whatsapp', 'telegram', 'google chrome', 'chrome', 'instagram', 'gmail', 'spotify'].includes(name);
}

export const TIER_PERMISSIONS: Record<PlanTier, string[]> = {
  free: ['sandbox_apps', 'ad_trial_4_daily'],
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

export function getPermissionsForTier(tier: PlanTier | string | undefined): string[] {
  return [...TIER_PERMISSIONS[normalizePlanTier(tier)]];
}

export interface UserTokenWallet {
  userId: string;
  planTier: PlanTier;
  maxFleetSlots: number;
  referralCode: string;
  referredBy?: string;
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

export interface CloudAppRecord {
  id: string;
  userId: string;
  name: string;
  osType: CloudOsType;
  fileFormat: string;
  storageBucket: string;
  storagePath: string;
  fileSizeBytes: number;
  sha256: string;
  packageIdentifier?: string;
  createdAt: string;
}

export interface CloudDeviceSession {
  id: string;
  userId: string;
  osType: CloudOsType;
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

export interface TokenTopupPackage {
  id: string;
  name: string;
  badge: string;
  priceUsd: number;
  tokens: number;
  maxConcurrentVms: number;
  appVaultLimitBytes: number;
  planTier: Exclude<PlanTier, 'free'>;
  maxFleetSlots: number;
  maxInstalledApps: number | null;
  retentionLabel: string;
  includesHeader?: string;
  features: string[];
  isPopular?: boolean;
  tagline: string;
}

export interface TokenRolloverTopupPack {
  id: 'pack_topup_15m';
  name: string;
  badge: string;
  priceUsd: number;
  tokens: number;
  isRolloverTopup: true;
  description: string;
}

export const TOKEN_TOPUP_15M_PACK: TokenRolloverTopupPack = {
  id: 'pack_topup_15m',
  name: '15M Rollover Token Top-Up',
  badge: 'UNLIMITED REPEATS · ROLLS OVER FOREVER',
  priceUsd: TOPUP_15M_DOLLARS,
  tokens: TOPUP_15M_TOKENS,
  isRolloverTopup: true,
  description:
    'Adds 15,000,000 rollover tokens to your unified balance for AI runs & Cloud VMs (300 Android mins · 150 Linux · 60 Windows · 20 iOS). Buy anytime — never expires.',
};

export const TOKEN_EXTRA_IP_ADDON_PACK = {
  id: 'pack_extra_ip' as const,
  name: '+1 Dedicated Residential IP & Concurrent VM Slot',
  badge: 'ANTI-BAN RESIDENTIAL IP · +1 CONCURRENT AGENT',
  priceUsd: EXTRA_IP_ADDON_DOLLARS,
  extraIpSlots: 1,
  description:
    'Adds 1 dedicated residential IP proxy + 1 extra concurrent VM/fleet slot to your account so you can run more outreach agents simultaneously without bans.',
};


export const TOKEN_TOPUP_PACKAGES: TokenTopupPackage[] = [
  {
    id: 'pack_pro',
    name: 'Pro Plan',
    badge: 'BEST STARTER · ANDROID + LINUX CLOUD VMs',
    priceUsd: 15,
    tokens: 20_000_000,
    maxConcurrentVms: 1,
    appVaultLimitBytes: APP_VAULT_LIMIT_BYTES.pro,
    planTier: 'pro',
    maxFleetSlots: 5,
    maxInstalledApps: 15,
    retentionLabel: '7-day saved app logins',
    features: [
      '20,000,000 Monthly Unified Tokens (AI Reasoning + Cloud VM Compute)',
      'Real Android (50k tok/min) & Linux (100k tok/min) Cloud VMs · 1 Concurrent VM',
      '2 GB Native Cloud App Vault (.apk, .deb, .AppImage) + 5 Fleet Slots',
      '7-Day Persistent Sessions & 100% Ad-Free Autonomous Execution',
      '1-Click Clone of All Community Workflow Templates',
    ],
    tagline: '$15/mo · 20M Tokens/mo · Android & Linux Cloud VMs · 100% Ad-Free',
  },
  {
    id: 'pack_business',
    name: 'Business Plan',
    badge: 'MOST POPULAR · +WINDOWS VM & 24/7 CLOUD RUNS',
    priceUsd: 55,
    tokens: 85_000_000,
    maxConcurrentVms: 3,
    appVaultLimitBytes: APP_VAULT_LIMIT_BYTES.business,
    planTier: 'business',
    maxFleetSlots: 50,
    maxInstalledApps: 40,
    retentionLabel: '30-day persistent sessions + 24/7 background runs',
    includesHeader: 'Everything in $15 Pro, plus:',
    features: [
      '85,000,000 Monthly Unified Tokens (AI Reasoning + Cloud VM Compute)',
      'Real Windows Cloud VM (250k tok/min) + Android & Linux · 3 Concurrent VMs',
      '15 GB Native Cloud App Vault (.exe, .msi + .apk/.deb) + 50 Fleet Slots',
      '24/7 Server Background Mode (Runs even when browser closes)',
      "1-Click 'Setup AI' Goal Builder + 24/7 Cron Scheduler + 100% Ad-Free",
    ],
    isPopular: true,
    tagline: '$55/mo · 85M Tokens/mo · Windows/Linux/Android VMs · 3 Concurrent VMs',
  },
  {
    id: 'pack_enterprise',
    name: 'Enterprise Plan',
    badge: 'FULL MULTI-OS · +REAL iOS CLOUD VM',
    priceUsd: 150,
    tokens: 250_000_000,
    maxConcurrentVms: 10,
    appVaultLimitBytes: APP_VAULT_LIMIT_BYTES.enterprise,
    planTier: 'enterprise',
    maxFleetSlots: 500,
    maxInstalledApps: null,
    retentionLabel: 'Permanent 24/7 warm sessions + priority queue',
    includesHeader: 'Everything in $15 Pro & $55 Business, plus:',
    features: [
      '250,000,000 Monthly Unified Tokens (AI Reasoning + Cloud VM Compute)',
      'Real Apple iOS Cloud VM (750k tok/min) + Windows/Linux/Android · 10 VMs',
      '50 GB Cloud App Vault (.ipa + all formats) + 500 Fleet Slots + Sub-Accounts',
      'Zero-Ban Shield: Residential Proxies & Unique Device Fingerprints',
      '40-Step Self-Healing Engine + CSV/JSON Exports + 100% Ad-Free',
    ],
    tagline: '$150/mo · 250M Tokens/mo · iOS/Windows/Linux/Android · 10 Concurrent VMs',
  },
];

export function resolvePackageBySelection(
  dollars?: number,
  packageIdOrName?: string
): TokenTopupPackage | undefined {
  if (packageIdOrName) {
    const clean = packageIdOrName.trim().toLowerCase();
    const mapped =
      clean === 'pack_standard'
        ? 'pack_pro'
        : clean === 'pack_agency'
        ? 'pack_enterprise'
        : clean;
    const byIdOrName = TOKEN_TOPUP_PACKAGES.find(
      (p) => p.id.toLowerCase() === mapped || p.name.toLowerCase() === clean
    );
    if (byIdOrName) return byIdOrName;
  }
  if (typeof dollars === 'number' && Number.isFinite(dollars)) {
    const exactPrice = TOKEN_TOPUP_PACKAGES.find((p) => p.priceUsd === Math.round(dollars));
    if (exactPrice) return exactPrice;
  }
  return undefined;
}

export function resolvePlanUpgradeFromPurchase(
  dollars: number,
  packageIdOrName?: string
): { planTier: PlanTier; maxFleetSlots: number; tokens: number; monthlyTokenLimit: number } {
  const pkg = resolvePackageBySelection(dollars, packageIdOrName);
  if (pkg) {
    return {
      planTier: pkg.planTier,
      maxFleetSlots: pkg.maxFleetSlots,
      tokens: pkg.tokens,
      monthlyTokenLimit: pkg.tokens,
    };
  }
  if (dollars >= 150) {
    return {
      planTier: 'enterprise',
      maxFleetSlots: 500,
      tokens: MONTHLY_TOKEN_LIMITS.enterprise,
      monthlyTokenLimit: MONTHLY_TOKEN_LIMITS.enterprise,
    };
  }
  if (dollars >= 55) {
    return {
      planTier: 'business',
      maxFleetSlots: 50,
      tokens: MONTHLY_TOKEN_LIMITS.business,
      monthlyTokenLimit: MONTHLY_TOKEN_LIMITS.business,
    };
  }
  if (dollars >= 15) {
    return {
      planTier: 'pro',
      maxFleetSlots: 5,
      tokens: MONTHLY_TOKEN_LIMITS.pro,
      monthlyTokenLimit: MONTHLY_TOKEN_LIMITS.pro,
    };
  }
  return {
    planTier: 'free',
    maxFleetSlots: 0,
    tokens: Math.round(dollars * TOKENS_PER_DOLLAR),
    monthlyTokenLimit: 0,
  };
}

export function tokensToUsd(tokens: number): number {
  return Number((tokens / TOKENS_PER_DOLLAR).toFixed(4));
}

export function usdToTokens(dollars: number): number {
  return Math.round(dollars * TOKENS_PER_DOLLAR);
}

export function formatTokenCount(tokens: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(tokens));
}
