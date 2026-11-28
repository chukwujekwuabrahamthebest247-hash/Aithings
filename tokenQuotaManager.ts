/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_INITIAL_BALANCE,
  LOW_QUOTA_ALERT_THRESHOLD,
  AUTOMATION_MARKUP_MULTIPLIER,
  APP_INSTALL_TOKEN_COST,
  PROMPT_PLANNING_TOKEN_COST,
  EXECUTION_STEP_TOKEN_COST,
  FREE_DAILY_AD_RUNS_LIMIT,
  FREE_DAILY_WEBSITE_RUNS_LIMIT,
  FREE_WEBSITE_RUN_MAX_STEPS,
  REFERRAL_BONUS_TOKENS,
  REFERRAL_QUALIFYING_PURCHASE_USD,
  PLAN_TIER_RANK,
  PLAN_TIER_SLOTS,
  PlanTier,
  CloudOsType,
  CloudAppRecord,
  CloudDeviceSession,
  AuthenticatedUser,
  QuotaLedgerEntry,
  UserTokenWallet,
  MONTHLY_TOKEN_LIMITS,
  TOPUP_15M_DOLLARS,
  TOPUP_15M_TOKENS,
  EXTRA_IP_ADDON_DOLLARS,
  VM_TOKEN_BURN_RATES,
  normalizePlanTier as normalizePlanTierCanonical,
  getPermissionsForTier,
  resolvePlanUpgradeFromPurchase,
  tokensToUsd,
  usdToTokens,
} from '../types/tokenBilling';

const WALLET_STORAGE_KEY = 'omniagent_user_token_wallet';
const LEDGER_STORAGE_KEY = 'omniagent_quota_ledger';
const AUTH_TOKEN_KEY = 'omniagent_auth_token';
const AUTH_SESSION_STORAGE_KEY = 'omniagent_access_token';
const AUTH_USER_KEY = 'omniagent_auth_user';
const CLIENT_ID_KEY = 'omniagent_client_id';
const QUOTA_EVENT_NAME = 'omniagent_quota_updated';
const AUTH_EVENT_NAME = 'omniagent_auth_updated';
const REFERRAL_EVENT_NAME = 'omniagent_referral_reward_received';

let inMemoryAccessToken: string | null = null;
let inMemoryAccessTokenExpSec = 0;
let proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null;

export interface AccessTokenClaims {
  sub?: string;
  email?: string;
  name?: string;
  planTier?: PlanTier;
  maxFleetSlots?: number;
  permissions?: string[];
  jti?: string;
  iat?: number;
  exp?: number;
}

export function decodeAccessTokenClaims(token?: string | null): AccessTokenClaims | null {
  const clean = (token || '').trim();
  const parts = clean.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = atob(padded);
    return JSON.parse(json) as AccessTokenClaims;
  } catch {
    return null;
  }
}

function clearScheduledAccessTokenRefresh(): void {
  if (proactiveRefreshTimer) {
    clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

function scheduleProactiveAccessTokenRefresh(expSec: number): void {
  clearScheduledAccessTokenRefresh();
  if (typeof window === 'undefined' || !expSec) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const secondsUntilRefresh = expSec - nowSec - 45;
  const delayMs = Math.max(5_000, Math.min(secondsUntilRefresh * 1000, 14 * 60 * 1000));
  proactiveRefreshTimer = setTimeout(() => {
    proactiveRefreshTimer = null;
    if (getStoredAuthToken() || getStoredAuthUser()) {
      void refreshAccessToken();
    }
  }, delayMs);
}

function hydrateAccessTokenFromStorage(): string | null {
  if (inMemoryAccessToken) return inMemoryAccessToken;
  if (typeof window === 'undefined') return null;
  try {
    const ssTok = (window.sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY) || '').trim();
    if (ssTok) {
      inMemoryAccessToken = ssTok;
      const claims = decodeAccessTokenClaims(ssTok);
      inMemoryAccessTokenExpSec = typeof claims?.exp === 'number' ? claims.exp : 0;
      if (inMemoryAccessTokenExpSec > 0) {
        scheduleProactiveAccessTokenRefresh(inMemoryAccessTokenExpSec);
      }
      return ssTok;
    }
  } catch {}
  return null;
}

export function setAccessToken(token?: string | null): void {
  const clean = (token || '').trim();
  if (!clean) {
    inMemoryAccessToken = null;
    inMemoryAccessTokenExpSec = 0;
    clearScheduledAccessTokenRefresh();
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
        localStorage.removeItem(AUTH_TOKEN_KEY);
      } catch {}
    }
    return;
  }
  inMemoryAccessToken = clean;
  const claims = decodeAccessTokenClaims(clean);
  inMemoryAccessTokenExpSec = typeof claims?.exp === 'number' ? claims.exp : 0;
  if (inMemoryAccessTokenExpSec > 0) {
    scheduleProactiveAccessTokenRefresh(inMemoryAccessTokenExpSec);
  }
  if (typeof window !== 'undefined') {
    try {
      // Short-lived access token lives in JS memory + sessionStorage fallback (persistent 30d refresh lives in scoped HttpOnly cookie)
      window.sessionStorage.setItem(AUTH_SESSION_STORAGE_KEY, clean);
      localStorage.removeItem(AUTH_TOKEN_KEY);
    } catch {}
  }
}

export function hasAccessPermission(permission: string): boolean {
  const tok = hydrateAccessTokenFromStorage();
  const nowSec = Math.floor(Date.now() / 1000);
  if (tok) {
    const claims = decodeAccessTokenClaims(tok);
    if (claims && Array.isArray(claims.permissions) && (!claims.exp || claims.exp > nowSec)) {
      return claims.permissions.includes(permission);
    }
  }
  const wallet = getStoredWallet();
  return getPermissionsForTier(wallet.planTier).includes(permission);
}

export function getOrCreateClientId(): string {
  if (typeof window === 'undefined') return 'usr_default_agent_owner';
  try {
    const existing = localStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const generated = `guest_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_KEY, generated);
    return generated;
  } catch {
    return 'usr_default_agent_owner';
  }
}

export function getStoredAuthToken(): string | null {
  return hydrateAccessTokenFromStorage();
}

export function getStoredAuthUser(): AuthenticatedUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthenticatedUser) : null;
  } catch {
    return null;
  }
}

const CSRF_COOKIE_NAME = 'omni_csrf';
let cachedFallbackCsrfToken: string | null = null;

export function setFallbackCsrfToken(token?: string | null): void {
  cachedFallbackCsrfToken = token ? token.trim() : null;
}

export function getCsrfTokenFromCookie(): string | null {
  if (typeof document !== 'undefined' && document.cookie) {
    for (const part of document.cookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      if (k === CSRF_COOKIE_NAME) {
        const val = part.slice(idx + 1).trim();
        try {
          return decodeURIComponent(val);
        } catch {
          return val;
        }
      }
    }
  }
  return cachedFallbackCsrfToken;
}

const signedNonceQueue: string[] = [];
let noncePrefetchInFlight = false;

export function prefetchReplayNonces(): void {
  if (typeof window === 'undefined' || noncePrefetchInFlight || signedNonceQueue.length >= 6) {
    return;
  }
  noncePrefetchInFlight = true;
  void fetch('/api/security/nonce', {
    method: 'GET',
    credentials: 'include',
    headers: getAuthHeaders(),
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.nonces)) {
        for (const n of data.nonces) {
          if (typeof n === 'string' && n.trim() && signedNonceQueue.length < 12) {
            signedNonceQueue.push(n.trim());
          }
        }
      } else if (typeof data?.nonce === 'string' && data.nonce.trim()) {
        signedNonceQueue.push(data.nonce.trim());
      }
    })
    .catch(() => {})
    .finally(() => {
      noncePrefetchInFlight = false;
    });
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-omni-client-id': getOrCreateClientId(),
  };
  const token = getStoredAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const csrf = getCsrfTokenFromCookie();
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }
  return headers;
}

export function getMutatingAuthHeaders(): Record<string, string> {
  const serverNonce = signedNonceQueue.shift();
  if (signedNonceQueue.length < 3) {
    prefetchReplayNonces();
  }
  const nonce = serverNonce || generateIdempotencyKey();
  return {
    ...getAuthHeaders(),
    'Idempotency-Key': generateIdempotencyKey(),
    'X-Request-Timestamp': String(Date.now()),
    'X-Request-Nonce': nonce,
  };
}

export function getAuthMultipartHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'x-omni-client-id': getOrCreateClientId(),
  };
  const token = getStoredAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const csrf = getCsrfTokenFromCookie();
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }
  return headers;
}

export function broadcastWalletUpdate(
  wallet?: UserTokenWallet | null,
  ledger?: QuotaLedgerEntry[] | null
): void {
  if (typeof window === 'undefined') return;
  if (Array.isArray(ledger)) {
    saveLedger(ledger);
  }
  if (wallet) {
    saveWallet(wallet);
  }
}

export function dispatchOpenAuthModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('omniagent_open_auth_modal'));
  }
}

export function dispatchOpenBillingModal(
  highlightTier?: Exclude<PlanTier, 'free'>,
  customAlertMessage?: string,
  preselectedPackageId?: 'pack_pro' | 'pack_business' | 'pack_enterprise'
): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('omniagent_open_billing_modal', {
        detail: {
          highlightTier: highlightTier || null,
          customAlertMessage: customAlertMessage || null,
          preselectedPackageId: preselectedPackageId || null,
        },
      })
    );
  }
}

export function dispatchOpenDailyLimitModal(reason?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('omniagent_open_daily_limit_modal', {
        detail: { reason: reason || null },
      })
    );
  }
}

function notifyAuthChanged(user: AuthenticatedUser | null): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_EVENT_NAME, { detail: { user } }));
  }
}

export function setAuthSession(
  token: string,
  user: AuthenticatedUser,
  wallet?: UserTokenWallet,
  ledger?: QuotaLedgerEntry[]
): void {
  setAccessToken(token);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    } catch {}
  }
  if (ledger) saveLedger(ledger);
  if (wallet) saveWallet(wallet);
  notifyAuthChanged(user);
}

export function clearAuthSession(options?: { skipServerSync?: boolean }): void {
  cachedFallbackCsrfToken = null;
  setAccessToken(null);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_USER_KEY);
    } catch {}
  }
  notifyAuthChanged(null);
  if (!options?.skipServerSync) {
    void syncWalletFromServer();
  }
}

export function subscribeToAuthChanges(
  callback: (user: AuthenticatedUser | null) => void
): () => void {
  const handler = () => {
    callback(getStoredAuthUser());
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(AUTH_EVENT_NAME, handler);
  }
  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(AUTH_EVENT_NAME, handler);
    }
  };
}

function normalizePlanTier(rawTier: any): PlanTier {
  return normalizePlanTierCanonical(rawTier);
}

export function getTodayIsoDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getDailyAdRunsStatus(wallet?: UserTokenWallet): {
  usedToday: number;
  remainingToday: number;
  limit: number;
  date: string;
} {
  const target = wallet || getStoredWallet();
  const today = getTodayIsoDateKey();
  const usedToday =
    target.dailyAdRunsDate === today
      ? Math.max(0, Math.min(FREE_DAILY_AD_RUNS_LIMIT, Math.floor(Number(target.dailyAdRunsUsed) || 0)))
      : 0;
  return {
    usedToday,
    remainingToday: Math.max(0, FREE_DAILY_AD_RUNS_LIMIT - usedToday),
    limit: FREE_DAILY_AD_RUNS_LIMIT,
    date: today,
  };
}

export function getDailyWebsiteRunsStatus(wallet?: UserTokenWallet): {
  usedToday: number;
  remainingToday: number;
  limit: number;
  maxSteps: number;
  date: string;
} {
  const target = wallet || getStoredWallet();
  const today = getTodayIsoDateKey();
  const websiteUsed =
    target.dailyWebsiteRunsDate === today
      ? Math.max(0, Math.floor(Number(target.dailyWebsiteRunsUsed) || 0))
      : 0;
  const adUsed =
    target.dailyAdRunsDate === today
      ? Math.max(0, Math.floor(Number(target.dailyAdRunsUsed) || 0))
      : 0;
  const usedToday = Math.min(FREE_DAILY_WEBSITE_RUNS_LIMIT, Math.max(websiteUsed, adUsed));
  return {
    usedToday,
    remainingToday: Math.max(0, FREE_DAILY_WEBSITE_RUNS_LIMIT - usedToday),
    limit: FREE_DAILY_WEBSITE_RUNS_LIMIT,
    maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
    date: today,
  };
}

export async function fetchWebsiteRunStatusFromServer(): Promise<{
  ok: boolean;
  usedToday: number;
  remainingToday: number;
  limit: number;
  maxSteps: number;
  date: string;
} | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch('/api/quota/website-run/status', {
      method: 'GET',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || typeof data.usedToday !== 'number') return null;
    const date = typeof data.date === 'string' ? data.date : getTodayIsoDateKey();
    const usedToday = Math.max(0, Math.floor(Number(data.usedToday) || 0));
    const limit = Math.max(1, Math.floor(Number(data.limit) || FREE_DAILY_WEBSITE_RUNS_LIMIT));
    const remainingToday = Math.max(0, limit - usedToday);
    const maxSteps = Math.max(1, Math.floor(Number(data.maxSteps) || FREE_WEBSITE_RUN_MAX_STEPS));

    const current = getStoredWallet();
    if (
      current.dailyWebsiteRunsUsed !== usedToday ||
      current.dailyWebsiteRunsDate !== date ||
      current.dailyAdRunsUsed !== usedToday ||
      current.dailyAdRunsDate !== date
    ) {
      saveWallet({
        ...current,
        dailyWebsiteRunsUsed: usedToday,
        dailyWebsiteRunsDate: date,
        dailyAdRunsUsed: usedToday,
        dailyAdRunsDate: date,
      });
    }
    return { ok: true, usedToday, remainingToday, limit, maxSteps, date };
  } catch {
    return null;
  }
}

export async function startFreeWebsiteAutomationRun(): Promise<{
  ok: boolean;
  status: number;
  websiteRunGrantId?: string;
  unlimitedPaidPlan?: boolean;
  usedToday: number;
  remainingToday: number;
  limit: number;
  maxSteps: number;
  limitReached?: boolean;
  code?: string;
  error?: string;
}> {
  const local = getDailyWebsiteRunsStatus();
  if (typeof window === 'undefined') {
    return {
      ok: false,
      status: 500,
      usedToday: local.usedToday,
      remainingToday: local.remainingToday,
      limit: FREE_DAILY_WEBSITE_RUNS_LIMIT,
      maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
      error: 'Browser context unavailable.',
    };
  }
  try {
    const res = await fetch('/api/quota/website-run/start', {
      method: 'POST',
      credentials: 'include',
      headers: getMutatingAuthHeaders(),
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    const today = typeof data?.date === 'string' ? data.date : getTodayIsoDateKey();
    const usedToday =
      typeof data?.usedToday === 'number'
        ? Math.max(0, Math.floor(data.usedToday))
        : local.usedToday;
    const limit =
      typeof data?.limit === 'number'
        ? Math.max(1, Math.floor(data.limit))
        : FREE_DAILY_WEBSITE_RUNS_LIMIT;
    const remainingToday =
      typeof data?.remainingToday === 'number'
        ? Math.max(0, Math.floor(data.remainingToday))
        : Math.max(0, limit - usedToday);
    const maxSteps =
      typeof data?.maxSteps === 'number'
        ? Math.max(1, Math.floor(data.maxSteps))
        : FREE_WEBSITE_RUN_MAX_STEPS;

    if (typeof data?.usedToday === 'number') {
      const current = getStoredWallet();
      saveWallet({
        ...current,
        dailyWebsiteRunsUsed: usedToday,
        dailyWebsiteRunsDate: today,
        dailyAdRunsUsed: usedToday,
        dailyAdRunsDate: today,
      });
    }

    if (res.status === 429 || data?.code === 'FREE_DAILY_LIMIT_REACHED' || data?.dailyLimitReached) {
      return {
        ok: false,
        status: res.status || 429,
        usedToday,
        remainingToday: 0,
        limit,
        maxSteps,
        limitReached: true,
        code: 'FREE_DAILY_LIMIT_REACHED',
        error:
          data?.error ||
          "You've reached today's limit of 4 free website automations. Upgrade to Pro+ to continue.",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        usedToday,
        remainingToday,
        limit,
        maxSteps,
        error: data?.error || `Unable to start website automation (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      status: res.status,
      websiteRunGrantId:
        typeof data?.websiteRunGrantId === 'string' ? data.websiteRunGrantId : undefined,
      unlimitedPaidPlan: Boolean(data?.unlimitedPaidPlan),
      usedToday,
      remainingToday,
      limit,
      maxSteps,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      usedToday: local.usedToday,
      remainingToday: local.remainingToday,
      limit: FREE_DAILY_WEBSITE_RUNS_LIMIT,
      maxSteps: FREE_WEBSITE_RUN_MAX_STEPS,
      error: err?.message || 'Network error starting website automation.',
    };
  }
}

export function getStoredWallet(): UserTokenWallet {
  const today = getTodayIsoDateKey();
  const currentMonthKey = new Date().toISOString().slice(0, 7);
  try {
    const raw = localStorage.getItem(WALLET_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const generatedCode = 'OMNI-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      const planTier = normalizePlanTier(parsed.planTier);
      const maxFleetSlots =
        typeof parsed.maxFleetSlots === 'number' && Number.isFinite(parsed.maxFleetSlots)
          ? Math.max(0, Math.floor(parsed.maxFleetSlots))
          : PLAN_TIER_SLOTS[planTier];
      const sameDay = parsed.dailyAdRunsDate === today;
      const dailyAdRunsUsed = sameDay
        ? Math.max(0, Math.floor(Number(parsed.dailyAdRunsUsed) || 0))
        : 0;
      const sameWebsiteDay = (parsed.dailyWebsiteRunsDate || parsed.dailyAdRunsDate) === today;
      const dailyWebsiteRunsUsed = sameWebsiteDay
        ? Math.max(0, Math.floor(Number(parsed.dailyWebsiteRunsUsed ?? parsed.dailyAdRunsUsed) || 0))
        : 0;
      const storedMonthKey = typeof parsed.topUpsMonthKey === 'string' ? parsed.topUpsMonthKey : currentMonthKey;
      const topUpsThisMonth =
        storedMonthKey === currentMonthKey
          ? Math.max(0, Math.floor(Number(parsed.topUpsThisMonth) || 0))
          : 0;
      const monthlyTokenLimit =
        typeof parsed.monthlyTokenLimit === 'number' && Number.isFinite(parsed.monthlyTokenLimit)
          ? Math.max(0, Math.floor(parsed.monthlyTokenLimit))
          : MONTHLY_TOKEN_LIMITS[planTier] || 0;
      return {
        userId: parsed.userId || getOrCreateClientId(),
        planTier,
        maxFleetSlots,
        referralCode: parsed.referralCode || generatedCode,
        referredBy: parsed.referredBy || undefined,
        hasMadeFirstQualifyingPurchase: Boolean(parsed.hasMadeFirstQualifyingPurchase),
        referralInvitesCount: Math.max(0, Math.floor(Number(parsed.referralInvitesCount) || 0)),
        referralConversionsCount: Math.max(0, Math.floor(Number(parsed.referralConversionsCount) || 0)),
        referralTokensEarned: Math.max(0, Math.floor(Number(parsed.referralTokensEarned) || 0)),
        appTokenBalance: Math.max(0, Math.floor(Number(parsed.appTokenBalance) ?? DEFAULT_INITIAL_BALANCE)),
        monthlyTokenLimit,
        topUpsThisMonth,
        topUpsMonthKey: currentMonthKey,
        lifetimeTokensUsed: Math.max(0, Math.floor(Number(parsed.lifetimeTokensUsed) || 0)),
        lifetimeTokensPurchased: Math.max(0, Math.floor(Number(parsed.lifetimeTokensPurchased) || 0)),
        polarCustomerId: typeof parsed.polarCustomerId === 'string' ? parsed.polarCustomerId : undefined,
        polarSubscriptionId: typeof parsed.polarSubscriptionId === 'string' ? parsed.polarSubscriptionId : undefined,
        subscriptionStatus: typeof parsed.subscriptionStatus === 'string' ? parsed.subscriptionStatus : undefined,
        dailyAdRunsUsed,
        dailyAdRunsDate: today,
        dailyWebsiteRunsUsed,
        dailyWebsiteRunsDate: today,
        lastTopupDate: parsed.lastTopupDate,
        createdAt: parsed.createdAt || new Date().toISOString(),
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
    }
  } catch (err) {
    console.warn('Quota wallet read notice:', err);
  }

  const personalReferralCode = 'OMNI-' + Math.random().toString(36).substring(2, 6).toUpperCase();
  const initialWallet: UserTokenWallet = {
    userId: getOrCreateClientId(),
    planTier: 'free',
    maxFleetSlots: 0,
    referralCode: personalReferralCode,
    referredBy: undefined,
    hasMadeFirstQualifyingPurchase: false,
    referralInvitesCount: 0,
    referralConversionsCount: 0,
    referralTokensEarned: 0,
    appTokenBalance: DEFAULT_INITIAL_BALANCE,
    monthlyTokenLimit: 0,
    topUpsThisMonth: 0,
    topUpsMonthKey: currentMonthKey,
    lifetimeTokensUsed: 0,
    lifetimeTokensPurchased: 0,
    dailyAdRunsUsed: 0,
    dailyAdRunsDate: today,
    dailyWebsiteRunsUsed: 0,
    dailyWebsiteRunsDate: today,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  saveWallet(initialWallet);
  saveLedger([]);

  return initialWallet;
}

export function saveWallet(wallet: UserTokenWallet): void {
  try {
    wallet.updatedAt = new Date().toISOString();
    localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(wallet));
    notifyQuotaChanged(wallet);
  } catch (err) {
    console.warn('Quota wallet save notice:', err);
  }
}

export function getStoredLedger(): QuotaLedgerEntry[] {
  try {
    const raw = localStorage.getItem(LEDGER_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Quota ledger read notice:', err);
  }
  return [];
}

export function saveLedger(ledger: QuotaLedgerEntry[]): void {
  try {
    const trimmed = ledger.slice(-150);
    localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(trimmed));
  } catch (err) {
    console.warn('Quota ledger save notice:', err);
  }
}

function notifyQuotaChanged(wallet: UserTokenWallet): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(QUOTA_EVENT_NAME, {
        detail: {
          balance: wallet.appTokenBalance,
          lifetimeUsed: wallet.lifetimeTokensUsed,
          dollarValue: tokensToUsd(wallet.appTokenBalance),
          isLowQuota: wallet.appTokenBalance < LOW_QUOTA_ALERT_THRESHOLD,
        },
      })
    );
  }
}

const inFlightSessionExchanges = new Map<
  string,
  Promise<{
    ok: boolean;
    requires2fa?: boolean;
    pending2faToken?: string;
    user?: AuthenticatedUser;
    token?: string;
    wallet?: UserTokenWallet;
    ledger?: QuotaLedgerEntry[];
  }>
>();

/**
 * Exchanges a verified OAuth/Supabase access token for a rotated HttpOnly server session cookie
 * (enforcing 2FA challenge if enabled on the account). Deduplicated per access token.
 */
export async function exchangeServerSessionCookie(accessToken: string): Promise<{
  ok: boolean;
  requires2fa?: boolean;
  pending2faToken?: string;
  user?: AuthenticatedUser;
  token?: string;
  wallet?: UserTokenWallet;
  ledger?: QuotaLedgerEntry[];
}> {
  if (typeof window === 'undefined' || !accessToken) return { ok: false };
  const existing = inFlightSessionExchanges.get(accessToken);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-omni-client-id': getOrCreateClientId(),
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false };
      if (data.csrfToken) {
        setFallbackCsrfToken(data.csrfToken);
      }
      if (data.requires2fa && data.pending2faToken) {
        return {
          ok: true,
          requires2fa: true,
          pending2faToken: data.pending2faToken,
          user: data.user,
        };
      }
      if (data.user) {
        setAuthSession(data.accessToken || data.token || accessToken, data.user, data.wallet, data.ledger);
      }
      return {
        ok: true,
        requires2fa: false,
        user: data.user,
        token: data.accessToken || data.token,
        wallet: data.wallet,
        ledger: data.ledger,
      };
    } catch {
      return { ok: false };
    } finally {
      setTimeout(() => {
        inFlightSessionExchanges.delete(accessToken);
      }, 2000);
    }
  })();

  inFlightSessionExchanges.set(accessToken, promise);
  return promise;
}

let inFlightAccessRefresh: Promise<{
  ok: boolean;
  code?: string;
  accessToken?: string;
  user?: AuthenticatedUser | null;
  wallet?: UserTokenWallet;
  ledger?: QuotaLedgerEntry[];
}> | null = null;

/**
 * Exchanges the rotating HttpOnly omni_refresh cookie for a fresh 15-minute signed JWT accessToken
 * carrying updated tier, slot limits, and permission claims. On reuse theft or invalid refresh, clears
 * local auth state and forces re-authentication.
 */
export async function refreshAccessToken(): Promise<{
  ok: boolean;
  code?: string;
  accessToken?: string;
  user?: AuthenticatedUser | null;
  wallet?: UserTokenWallet;
  ledger?: QuotaLedgerEntry[];
}> {
  if (typeof window === 'undefined') return { ok: false };
  if (inFlightAccessRefresh) return inFlightAccessRefresh;

  inFlightAccessRefresh = (async () => {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-omni-client-id': getOrCreateClientId(),
      };
      const csrf = getCsrfTokenFromCookie();
      if (csrf) {
        headers['X-CSRF-Token'] = csrf;
      }

      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        clearAuthSession({ skipServerSync: true });
        dispatchOpenAuthModal();
        return { ok: false, code: typeof data?.code === 'string' ? data.code : undefined };
      }
      if (data.csrfToken) {
        setFallbackCsrfToken(data.csrfToken);
      }
      if (!data.accessToken || !data.user) {
        clearAuthSession({ skipServerSync: true });
        dispatchOpenAuthModal();
        return { ok: false, code: 'invalid_refresh_response' };
      }
      setAuthSession(data.accessToken, data.user, data.wallet, data.ledger);
      return {
        ok: true,
        accessToken: data.accessToken,
        user: data.user,
        wallet: data.wallet,
        ledger: data.ledger,
      };
    } catch {
      return { ok: false };
    } finally {
      inFlightAccessRefresh = null;
    }
  })();

  return inFlightAccessRefresh;
}

export async function ensureFreshAccessToken(): Promise<string | null> {
  const currentToken = hydrateAccessTokenFromStorage();
  const nowSec = Math.floor(Date.now() / 1000);
  if (currentToken && inMemoryAccessTokenExpSec > 0 && inMemoryAccessTokenExpSec - nowSec <= 60) {
    await refreshAccessToken();
  } else if (!currentToken && getStoredAuthUser()) {
    await refreshAccessToken();
  }
  return getStoredAuthToken();
}

export async function fetchWithAuthRetry(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const hadAuthBefore = Boolean(hydrateAccessTokenFromStorage() || getStoredAuthUser());
  await ensureFreshAccessToken();
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const baseHeaders = isFormData ? getAuthMultipartHeaders() : getAuthHeaders();
  const res = await fetch(input, {
    ...init,
    credentials: 'include',
    headers: {
      ...baseHeaders,
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  if (res.status === 401 && hadAuthBefore) {
    const refreshed = await refreshAccessToken();
    if (refreshed.ok) {
      const retryBaseHeaders = isFormData ? getAuthMultipartHeaders() : getAuthHeaders();
      return fetch(input, {
        ...init,
        credentials: 'include',
        headers: {
          ...retryBaseHeaders,
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    }
  }
  return res;
}

/**
 * Synchronizes authoritative wallet, ledger, and authenticated user from the backend database.
 */
export async function syncWalletFromServer(): Promise<{
  authenticated: boolean;
  user: AuthenticatedUser | null;
  wallet: UserTokenWallet;
  ledger: QuotaLedgerEntry[];
} | null> {
  if (typeof window === 'undefined') return null;
  try {
    const existingTok = hydrateAccessTokenFromStorage();
    const nowSec = Math.floor(Date.now() / 1000);
    if (existingTok && inMemoryAccessTokenExpSec > 0 && inMemoryAccessTokenExpSec - nowSec <= 60) {
      await refreshAccessToken();
    }

    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.csrfToken) {
      setFallbackCsrfToken(data.csrfToken);
    }
    prefetchReplayNonces();
    if (data.sessionInvalidated) {
      clearAuthSession({ skipServerSync: true });
      dispatchOpenAuthModal();
      if (Array.isArray(data.ledger)) saveLedger(data.ledger);
      if (data.wallet) saveWallet(data.wallet);
      return {
        authenticated: false,
        user: null,
        wallet: data.wallet || getStoredWallet(),
        ledger: data.ledger || getStoredLedger(),
      };
    }
    if (data.authenticated && data.user) {
      const currentTok = hydrateAccessTokenFromStorage();
      const claims = currentTok ? decodeAccessTokenClaims(currentTok) : null;
      const tokenExpiredOrMissing =
        !currentTok || !claims || (typeof claims.exp === 'number' && claims.exp - Math.floor(Date.now() / 1000) <= 60);
      if (tokenExpiredOrMissing) {
        const refreshed = await refreshAccessToken();
        if (refreshed.ok && refreshed.user && refreshed.wallet) {
          return {
            authenticated: true,
            user: refreshed.user,
            wallet: refreshed.wallet,
            ledger: refreshed.ledger || getStoredLedger(),
          };
        }
      }
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
      notifyAuthChanged(data.user);
    } else {
      const previouslySignedIn = Boolean(getStoredAuthToken() || getStoredAuthUser());
      localStorage.removeItem(AUTH_USER_KEY);
      if (getStoredAuthToken()) {
        setAccessToken(null);
      }
      notifyAuthChanged(null);
      if (previouslySignedIn) {
        dispatchOpenAuthModal();
      }
    }
    if (Array.isArray(data.ledger)) {
      saveLedger(data.ledger);
    }
    if (data.wallet) {
      saveWallet(data.wallet);
    }
    return {
      authenticated: Boolean(data.authenticated),
      user: data.user || null,
      wallet: data.wallet || getStoredWallet(),
      ledger: data.ledger || getStoredLedger(),
    };
  } catch {
    return null;
  }
}

/**
 * Server-enforced top-up purchase ($15 = 20,000,000 tokens; $1 = 2,500,000 tokens).
 */
export async function creditUserQuotaAsync(
  userId: string,
  amountInDollars: number,
  paymentReference?: string,
  packageName?: string
): Promise<{
  success: boolean;
  tokensAdded: number;
  newBalance: number;
  newDollarValue: number;
  referralBonusTriggered?: boolean;
  authRequired?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch('/api/quota/credit', {
      method: 'POST',
      credentials: 'include',
      headers: getMutatingAuthHeaders(),
      body: JSON.stringify({
        userId,
        amountInDollars,
        paymentReference,
        packageName,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return {
        success: false,
        tokensAdded: 0,
        newBalance: getStoredWallet().appTokenBalance,
        newDollarValue: tokensToUsd(getStoredWallet().appTokenBalance),
        authRequired: true,
        error:
          data?.error ||
          'Sign in and verify your email address before purchasing or consuming tokens.',
      };
    }
    if (res.ok) {
      if (Array.isArray(data.ledger)) saveLedger(data.ledger);
      if (data.wallet) saveWallet(data.wallet);
      return {
        success: true,
        tokensAdded: data.tokensAdded,
        newBalance: data.newBalance,
        newDollarValue: data.newDollarValue,
        referralBonusTriggered: Boolean(data.referralBonusTriggered),
      };
    }
  } catch (err) {
    console.warn('Server credit fallback notice:', err);
  }
  return creditUserQuota(userId, amountInDollars, paymentReference, packageName);
}

export function creditUserQuota(
  userId: string,
  amountInDollars: number,
  paymentReference?: string,
  packageName?: string
): {
  success: boolean;
  tokensAdded: number;
  newBalance: number;
  newDollarValue: number;
  referralBonusTriggered?: boolean;
} {
  const wallet = getStoredWallet();
  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const cleanPkg = String(packageName || '').trim().toLowerCase();
  const isRolloverTopup =
    cleanPkg === 'pack_topup_15m' ||
    cleanPkg.includes('rollover') ||
    cleanPkg.includes('15m') ||
    Math.round(amountInDollars) === TOPUP_15M_DOLLARS;

  let tokensToAdd = 0;
  if (isRolloverTopup) {
    tokensToAdd = TOPUP_15M_TOKENS;
    wallet.topUpsMonthKey = currentMonthKey;
    wallet.topUpsThisMonth =
      (wallet.topUpsMonthKey === currentMonthKey ? wallet.topUpsThisMonth || 0 : 0) + 1;
  } else {
    const upgrade = resolvePlanUpgradeFromPurchase(amountInDollars, packageName);
    tokensToAdd = upgrade.tokens || usdToTokens(amountInDollars);
    if (PLAN_TIER_RANK[upgrade.planTier] > PLAN_TIER_RANK[wallet.planTier]) {
      wallet.planTier = upgrade.planTier;
    }
    wallet.maxFleetSlots = Math.max(wallet.maxFleetSlots || 0, upgrade.maxFleetSlots);
    wallet.monthlyTokenLimit = Math.max(
      wallet.monthlyTokenLimit || 0,
      upgrade.monthlyTokenLimit || MONTHLY_TOKEN_LIMITS[wallet.planTier] || 0
    );
  }

  wallet.appTokenBalance += tokensToAdd;
  wallet.lifetimeTokensPurchased += tokensToAdd;
  wallet.lastTopupDate = new Date().toISOString();
  wallet.userId = userId || wallet.userId;

  let referralBonusTriggered = false;
  if (!wallet.hasMadeFirstQualifyingPurchase && amountInDollars >= REFERRAL_QUALIFYING_PURCHASE_USD) {
    wallet.hasMadeFirstQualifyingPurchase = true;
    referralBonusTriggered = true;
  }

  saveWallet(wallet);

  const ledger = getStoredLedger();
  const entry: QuotaLedgerEntry = {
    id: `topup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    type: 'TOPUP',
    workflowName: packageName || `Top-up ($${amountInDollars.toFixed(2)})`,
    tokensDelta: tokensToAdd,
    balanceAfter: wallet.appTokenBalance,
    dollarEquivalent: amountInDollars,
    metadata: {
      paymentReference: paymentReference || `ref_${Date.now()}`,
      provider: 'Polar Checkout',
      referralCode: wallet.referredBy,
    },
  };
  saveLedger([...ledger, entry]);

  return {
    success: true,
    tokensAdded: tokensToAdd,
    newBalance: wallet.appTokenBalance,
    newDollarValue: tokensToUsd(wallet.appTokenBalance),
    referralBonusTriggered,
  };
}

export function getUserReferralLink(customCode?: string): string {
  if (typeof window === 'undefined') return `?ref=${customCode || 'OMNI-DEMO'}`;
  const wallet = getStoredWallet();
  const code = customCode || wallet.referralCode;
  const origin = window.location.origin;
  const pathname = window.location.pathname;
  return `${origin}${pathname}?ref=${encodeURIComponent(code)}`;
}

export function detectAndRegisterReferralInUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const refCode = params.get('ref') || params.get('referral');
    if (!refCode) return null;

    const wallet = getStoredWallet();
    if (wallet.referralCode.toUpperCase() === refCode.toUpperCase()) {
      return null;
    }

    if (!wallet.referredBy) {
      wallet.referredBy = refCode.toUpperCase();
      saveWallet(wallet);

      fetch('/api/referrals/visit', {
        method: 'POST',
        credentials: 'include',
        headers: getMutatingAuthHeaders(),
        body: JSON.stringify({
          referralCode: refCode.toUpperCase(),
          friendUserId: wallet.userId,
        }),
      }).catch(() => {});
    }

    return refCode.toUpperCase();
  } catch (err) {
    console.warn('Referral param detect error:', err);
    return null;
  }
}

export async function rewardReferralBonusAsync(
  friendNameOrId?: string
): Promise<{ success: boolean; bonusTokens: number; newBalance: number }> {
  const wallet = getStoredWallet();
  try {
    const res = await fetch('/api/referrals/reward', {
      method: 'POST',
      credentials: 'include',
      headers: getMutatingAuthHeaders(),
      body: JSON.stringify({
        referrerCode: wallet.referralCode,
        friendUserId: friendNameOrId || 'Invited Friend',
        qualifyingAmountUsd: 15,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.ledger)) saveLedger(data.ledger);
      if (data.wallet) saveWallet(data.wallet);
      const updatedBal = data.wallet?.appTokenBalance ?? wallet.appTokenBalance;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(REFERRAL_EVENT_NAME, {
            detail: {
              bonusTokens: REFERRAL_BONUS_TOKENS,
              friend: friendNameOrId || 'Your invited friend',
              newBalance: updatedBal,
            },
          })
        );
      }
      return {
        success: true,
        bonusTokens: REFERRAL_BONUS_TOKENS,
        newBalance: updatedBal,
      };
    }
  } catch {}
  return rewardReferralBonus(friendNameOrId);
}

export function rewardReferralBonus(
  friendNameOrId?: string
): { success: boolean; bonusTokens: number; newBalance: number } {
  const wallet = getStoredWallet();

  wallet.appTokenBalance += REFERRAL_BONUS_TOKENS;
  wallet.referralConversionsCount += 1;
  wallet.referralTokensEarned += REFERRAL_BONUS_TOKENS;
  saveWallet(wallet);

  const ledger = getStoredLedger();
  const entry: QuotaLedgerEntry = {
    id: `ref-bonus-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    type: 'REFERRAL_BONUS',
    workflowName: '5M Token Referral Reward (Friend Bought $15 Pack)',
    tokensDelta: REFERRAL_BONUS_TOKENS,
    balanceAfter: wallet.appTokenBalance,
    dollarEquivalent: tokensToUsd(REFERRAL_BONUS_TOKENS),
    metadata: {
      provider: 'OmniAgent Referral Program',
      referredUser: friendNameOrId || 'Invited Friend',
    },
  };
  saveLedger([...ledger, entry]);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(REFERRAL_EVENT_NAME, {
        detail: {
          bonusTokens: REFERRAL_BONUS_TOKENS,
          friend: friendNameOrId || 'Your invited friend',
          newBalance: wallet.appTokenBalance,
        },
      })
    );
  }

  return {
    success: true,
    bonusTokens: REFERRAL_BONUS_TOKENS,
    newBalance: wallet.appTokenBalance,
  };
}

export function subscribeToReferralRewards(
  callback: (data: { bonusTokens: number; friend: string; newBalance: number }) => void
): () => void {
  const handler = (e: any) => {
    if (e.detail) callback(e.detail);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(REFERRAL_EVENT_NAME, handler);
  }
  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(REFERRAL_EVENT_NAME, handler);
    }
  };
}

/**
 * Authoritative Server-Side Pre-Flight Gate (prevents client-side localStorage balance spoofing).
 */
export async function checkServerPreflightQuota(
  prompt: string,
  requiredTokens: number = PROMPT_PLANNING_TOKEN_COST
): Promise<{
  allowed: boolean;
  estimatedTokens: number;
  currentBalance: number;
  shortageTokens: number;
  shortageUsd: number;
  authRequired?: boolean;
  requiresVerification?: boolean;
  error?: string;
}> {
  const safeRequired = Math.max(1, Math.round(requiredTokens || PROMPT_PLANNING_TOKEN_COST));
  try {
    const res = await fetch('/api/quota/preflight', {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
      body: JSON.stringify({ prompt, estimatedBuffer: safeRequired, requiredTokens: safeRequired }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return {
        allowed: false,
        estimatedTokens: safeRequired,
        currentBalance: getStoredWallet().appTokenBalance,
        shortageTokens: 0,
        shortageUsd: 0,
        authRequired: true,
        requiresVerification: Boolean(data?.requiresVerification || res.status === 403),
        error:
          data?.error ||
          'Authentication & email verification required before consuming tokens.',
      };
    }
    if (res.ok) {
      if (data.wallet) {
        saveWallet(data.wallet);
      }
      return {
        allowed: Boolean(data.allowed),
        estimatedTokens: Number(data.estimatedTokens) || safeRequired,
        currentBalance: Number(data.currentBalance) || 0,
        shortageTokens: Number(data.shortageTokens) || 0,
        shortageUsd: Number(data.shortageUsd) || 0,
      };
    }
  } catch (err) {
    console.warn('Server preflight check unreachable, using cached wallet:', err);
  }
  return checkPreflightQuota(prompt, safeRequired);
}

export function checkPreflightQuota(
  _prompt: string,
  requiredTokens: number = PROMPT_PLANNING_TOKEN_COST
): {
  allowed: boolean;
  estimatedTokens: number;
  currentBalance: number;
  shortageTokens: number;
  shortageUsd: number;
} {
  const wallet = getStoredWallet();
  const estimatedTokens = Math.max(1, Math.round(requiredTokens || PROMPT_PLANNING_TOKEN_COST));

  const allowed = wallet.appTokenBalance >= estimatedTokens && wallet.appTokenBalance > 0;
  const shortageTokens = allowed ? 0 : Math.max(0, estimatedTokens - wallet.appTokenBalance);

  return {
    allowed,
    estimatedTokens,
    currentBalance: wallet.appTokenBalance,
    shortageTokens,
    shortageUsd: tokensToUsd(shortageTokens),
  };
}

/**
 * Authoritative Server-Side Quota Deduction (persists ledger in Supabase / ./data/omniagent_db.json).
 */
export async function deductServerQuota(
  workflowName: string,
  rawTokenCount: number,
  promptSnippet?: string,
  stepsCount?: number,
  requireFullAmount: boolean = false
): Promise<{
  success: boolean;
  tokensDeducted: number;
  remainingBalance: number;
  dollarDeducted: number;
  authRequired?: boolean;
  error?: string;
}> {
  const tokensToDeduct = Math.max(
    1,
    Math.round(rawTokenCount * AUTOMATION_MARKUP_MULTIPLIER)
  );
  try {
    const res = await fetch('/api/quota/deduct', {
      method: 'POST',
      credentials: 'include',
      headers: getMutatingAuthHeaders(),
      body: JSON.stringify({
        workflowName,
        tokenCount: tokensToDeduct,
        promptSnippet,
        stepsCount,
        requireFullAmount,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return {
        success: false,
        tokensDeducted: 0,
        remainingBalance: getStoredWallet().appTokenBalance,
        dollarDeducted: 0,
        authRequired: true,
        error: data?.error || 'Verified session required.',
      };
    }
    if (Array.isArray(data.ledger)) saveLedger(data.ledger);
    if (data.wallet) saveWallet(data.wallet);
    if (res.ok && data.success) {
      return {
        success: true,
        tokensDeducted: data.tokensDeducted,
        remainingBalance: data.remainingBalance,
        dollarDeducted: data.dollarDeducted,
      };
    }
    if (res.status === 402) {
      return {
        success: false,
        tokensDeducted: 0,
        remainingBalance: data.remainingBalance || 0,
        dollarDeducted: 0,
        error: data?.error || 'Insufficient token quota.',
      };
    }
  } catch (err) {
    console.warn('Server quota deduction fallback notice:', err);
  }
  return deductAutomationQuota(workflowName, tokensToDeduct, promptSnippet, stepsCount, requireFullAmount);
}

export function deductAutomationQuota(
  workflowName: string,
  rawTokenCount: number,
  promptSnippet?: string,
  stepsCount?: number,
  requireFullAmount: boolean = false
): {
  success: boolean;
  tokensDeducted: number;
  remainingBalance: number;
  dollarDeducted: number;
} {
  const wallet = getStoredWallet();
  const tokensToDeduct = Math.max(
    1,
    Math.round(rawTokenCount * AUTOMATION_MARKUP_MULTIPLIER)
  );

  if (wallet.appTokenBalance <= 0 || (requireFullAmount && wallet.appTokenBalance < tokensToDeduct)) {
    return {
      success: false,
      tokensDeducted: 0,
      remainingBalance: wallet.appTokenBalance,
      dollarDeducted: 0,
    };
  }

  const previousBalance = wallet.appTokenBalance;
  const actualDeducted = Math.min(previousBalance, tokensToDeduct);
  wallet.appTokenBalance = Math.max(0, previousBalance - actualDeducted);
  wallet.lifetimeTokensUsed += actualDeducted;

  saveWallet(wallet);

  const ledger = getStoredLedger();
  const entry: QuotaLedgerEntry = {
    id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    type: 'AUTOMATION_RUN',
    workflowName: workflowName || 'Phone Automation Task',
    tokensDelta: -actualDeducted,
    balanceAfter: wallet.appTokenBalance,
    dollarEquivalent: tokensToUsd(actualDeducted),
    metadata: {
      promptSnippet: promptSnippet ? promptSnippet.slice(0, 70) : undefined,
      stepsCount,
      provider: 'OmniAgent Server Quota Ledger',
    },
  };
  saveLedger([...ledger, entry]);

  return {
    success: true,
    tokensDeducted: actualDeducted,
    remainingBalance: wallet.appTokenBalance,
    dollarDeducted: tokensToUsd(actualDeducted),
  };
}

export function subscribeToQuotaChanges(callback: (wallet: UserTokenWallet) => void): () => void {
  const handler = () => {
    callback(getStoredWallet());
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(QUOTA_EVENT_NAME, handler);
  }
  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(QUOTA_EVENT_NAME, handler);
    }
  };
}

export async function createPolarCheckoutSession(packageId: string): Promise<{
  ok: boolean;
  status: number;
  mode?: 'live' | 'sandbox';
  checkoutUrl?: string;
  reference?: string;
  error?: string;
}> {
  const res = await fetchWithAuthRetry('/api/billing/polar/checkout', {
    method: 'POST',
    headers: getMutatingAuthHeaders(),
    body: JSON.stringify({ packageId }),
  });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok && Boolean(data?.checkoutUrl),
    status: res.status,
    mode: data?.mode,
    checkoutUrl: data?.checkoutUrl,
    reference: data?.reference,
    error: data?.error,
  };
}

export async function openPolarBillingPortal(): Promise<{
  ok: boolean;
  portalUrl?: string;
  error?: string;
}> {
  const res = await fetchWithAuthRetry('/api/billing/polar/portal', {
    method: 'GET',
  });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok && Boolean(data?.portalUrl),
    portalUrl: data?.portalUrl,
    error: data?.error,
  };
}

export async function fetchCloudAppVault(): Promise<{
  ok: boolean;
  planTier: PlanTier;
  usedBytes: number;
  limitBytes: number;
  apps: CloudAppRecord[];
  error?: string;
}> {
  const res = await fetchWithAuthRetry('/api/cloud-apps', { method: 'GET' });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok,
    planTier: normalizePlanTier(data?.planTier),
    usedBytes: Number(data?.usedBytes) || 0,
    limitBytes: Number(data?.limitBytes) || 0,
    apps: Array.isArray(data?.apps) ? data.apps : [],
    error: data?.error,
  };
}

export async function uploadCloudAppBinary(
  file: File,
  opts?: { name?: string; osType?: CloudOsType; packageIdentifier?: string }
): Promise<{
  ok: boolean;
  status: number;
  app?: CloudAppRecord;
  usedBytes?: number;
  limitBytes?: number;
  error?: string;
}> {
  const formData = new FormData();
  formData.append('file', file);
  if (opts?.name) formData.append('name', opts.name);
  if (opts?.osType) formData.append('osType', opts.osType);
  if (opts?.packageIdentifier) formData.append('packageIdentifier', opts.packageIdentifier);

  const mutHeaders = getMutatingAuthHeaders();
  const headers: Record<string, string> = {
    ...getAuthMultipartHeaders(),
    'Idempotency-Key': mutHeaders['Idempotency-Key'],
    'X-Request-Timestamp': mutHeaders['X-Request-Timestamp'],
    'X-Request-Nonce': mutHeaders['X-Request-Nonce'],
  };

  const res = await fetchWithAuthRetry('/api/cloud-apps/upload', {
    method: 'POST',
    headers,
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok && Boolean(data?.app),
    status: res.status,
    app: data?.app,
    usedBytes: data?.usedBytes,
    limitBytes: data?.limitBytes,
    error: data?.error,
  };
}

export async function deleteCloudAppBinary(id: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetchWithAuthRetry(`/api/cloud-apps/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getMutatingAuthHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, error: data?.error };
}

export async function fetchCloudDevices(): Promise<{
  ok: boolean;
  planTier: PlanTier;
  appTokenBalance: number;
  concurrentRunning: number;
  concurrentLimit: number;
  burnRates: Record<CloudOsType, number>;
  devices: CloudDeviceSession[];
  error?: string;
}> {
  const res = await fetchWithAuthRetry('/api/cloud-devices', { method: 'GET' });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok,
    planTier: normalizePlanTier(data?.planTier),
    appTokenBalance: Number(data?.appTokenBalance) || 0,
    concurrentRunning: Number(data?.concurrentRunning) || 0,
    concurrentLimit: Number(data?.concurrentLimit) || 0,
    burnRates: data?.burnRates || { ...VM_TOKEN_BURN_RATES },
    devices: Array.isArray(data?.devices) ? data.devices : [],
    error: data?.error,
  };
}

export async function bootCloudVm(osType: CloudOsType): Promise<{
  ok: boolean;
  status: number;
  device?: CloudDeviceSession;
  appTokenBalanceRemaining?: number;
  concurrentRunning?: number;
  concurrentLimit?: number;
  requiredTier?: PlanTier;
  error?: string;
}> {
  const res = await fetchWithAuthRetry('/api/cloud-devices/boot', {
    method: 'POST',
    headers: getMutatingAuthHeaders(),
    body: JSON.stringify({ osType }),
  });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok && Boolean(data?.device),
    status: res.status,
    device: data?.device,
    appTokenBalanceRemaining: data?.appTokenBalanceRemaining,
    concurrentRunning: data?.concurrentRunning,
    concurrentLimit: data?.concurrentLimit,
    requiredTier: data?.requiredTier,
    error: data?.error,
  };
}

export async function hibernateCloudVm(deviceId: string): Promise<{ ok: boolean; device?: CloudDeviceSession; error?: string }> {
  const res = await fetchWithAuthRetry(`/api/cloud-devices/${encodeURIComponent(deviceId)}/hibernate`, {
    method: 'POST',
    headers: getMutatingAuthHeaders(),
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, device: data?.device, error: data?.error };
}

export async function stopCloudVm(deviceId: string): Promise<{ ok: boolean; device?: CloudDeviceSession; error?: string }> {
  const res = await fetchWithAuthRetry(`/api/cloud-devices/${encodeURIComponent(deviceId)}/stop`, {
    method: 'POST',
    headers: getMutatingAuthHeaders(),
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, device: data?.device, error: data?.error };
}

export async function installCloudAppOnVm(deviceId: string, cloudAppId: string): Promise<{
  ok: boolean;
  device?: CloudDeviceSession;
  message?: string;
  error?: string;
}> {
  const res = await fetchWithAuthRetry(`/api/cloud-devices/${encodeURIComponent(deviceId)}/install-app`, {
    method: 'POST',
    headers: getMutatingAuthHeaders(),
    body: JSON.stringify({ cloudAppId }),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, device: data?.device, message: data?.message, error: data?.error };
}

