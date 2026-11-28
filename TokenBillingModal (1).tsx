/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  Coins,
  CreditCard,
  TrendingDown,
  Clock,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  History,
  Code,
  DollarSign,
  ArrowUpRight,
  ArrowDownLeft,
  ShieldCheck,
  Gift,
  Copy,
  Check,
  Users,
  Zap,
  Cpu,
  ExternalLink,
} from 'lucide-react';
import {
  getStoredWallet,
  getStoredLedger,
  dispatchOpenAuthModal,
  syncWalletFromServer,
  subscribeToQuotaChanges,
  getUserReferralLink,
  createPolarCheckoutSession,
  openPolarBillingPortal,
} from '../../utils/tokenQuotaManager';
import {
  TOKEN_TOPUP_PACKAGES,
  TOKEN_TOPUP_15M_PACK,
  TOKEN_EXTRA_IP_ADDON_PACK,
  DEDICATED_IP_LIMITS,
  ENTERPRISE_DFY_WHATSAPP_URL,
  CONCURRENT_VM_LIMITS,
  APP_VAULT_LIMIT_BYTES,
  LOW_QUOTA_ALERT_THRESHOLD,
  formatTokenCount,
  formatBytesCompact,
  tokensToUsd,
  UserTokenWallet,
  QuotaLedgerEntry,
  TokenTopupPackage,
  PlanTier,
} from '../../types/tokenBilling';

interface TokenBillingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialDeficitTokens?: number;
  initialHighlightTier?: Exclude<PlanTier, 'free'> | null;
  preselectedPackageId?: 'pack_pro' | 'pack_business' | 'pack_enterprise' | null;
  customAlertMessage?: string | null;
}

export const TokenBillingModal: React.FC<TokenBillingModalProps> = ({
  isOpen,
  onClose,
  initialDeficitTokens,
  initialHighlightTier = null,
  preselectedPackageId = null,
  customAlertMessage = null,
}) => {
  const [wallet, setWallet] = useState<UserTokenWallet>(getStoredWallet);
  const [ledger, setLedger] = useState<QuotaLedgerEntry[]>(getStoredLedger);
  const [purchasingPackId, setPurchasingPackId] = useState<string | null>(null);
  const [isOpeningPortal, setIsOpeningPortal] = useState<boolean>(false);
  const [selectedTab, setSelectedTab] = useState<'packages' | 'ledger' | 'referral' | 'developer'>('packages');
  const [ledgerFilter, setLedgerFilter] = useState<'ALL' | 'USAGE' | 'TOPUP'>('ALL');
  const [notification, setNotification] = useState<string | null>(null);
  const [errorNotification, setErrorNotification] = useState<string | null>(null);
  const [isRefCopied, setIsRefCopied] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen && (preselectedPackageId || initialHighlightTier)) {
      setSelectedTab('packages');
    }
  }, [isOpen, preselectedPackageId, initialHighlightTier]);

  useEffect(() => {
    if (isOpen) {
      setWallet(getStoredWallet());
      setLedger(getStoredLedger());
      void syncWalletFromServer().then((res) => {
        if (res) {
          setWallet(res.wallet);
          setLedger(res.ledger);
        }
      });
    }
  }, [isOpen]);

  useEffect(() => {
    return subscribeToQuotaChanges((updated) => {
      setWallet(updated);
      setLedger(getStoredLedger());
    });
  }, []);

  if (!isOpen) return null;

  const paidLowThreshold =
    wallet.planTier !== 'free' && wallet.monthlyTokenLimit > 0
      ? Math.floor(wallet.monthlyTokenLimit * 0.1)
      : LOW_QUOTA_ALERT_THRESHOLD;
  const isLowQuota = wallet.appTokenBalance <= paidLowThreshold;
  const currentTierLabel =
    wallet.planTier === 'enterprise'
      ? 'Enterprise ($150)'
      : wallet.planTier === 'business'
      ? 'Business ($55)'
      : wallet.planTier === 'pro'
      ? 'Pro ($15)'
      : 'Free ($0 Simulated Phone)';
  const preselectedPackage = preselectedPackageId
    ? TOKEN_TOPUP_PACKAGES.find((p) => p.id === preselectedPackageId)
    : initialHighlightTier
    ? TOKEN_TOPUP_PACKAGES.find((p) => p.planTier === initialHighlightTier)
    : undefined;

  const handlePolarCheckout = async (packageId: string, label: string) => {
    setPurchasingPackId(packageId);
    setErrorNotification(null);
    setNotification(null);
    try {
      const res = await createPolarCheckoutSession(packageId);
      if (res.status === 401 || res.status === 403 || res.status === 503) {
        setErrorNotification(res.error || 'Please sign in and verify your email before checking out.');
        dispatchOpenAuthModal();
        return;
      }
      if (!res.ok || !res.checkoutUrl) {
        setErrorNotification(res.error || 'Failed to initialize Polar checkout. Please try again.');
        return;
      }
      setNotification(`Redirecting to Polar checkout for ${label}...`);
      window.location.href = res.checkoutUrl;
    } catch (err: any) {
      setErrorNotification(err?.message || 'Network error connecting to Polar.');
    } finally {
      setPurchasingPackId(null);
    }
  };

  const handleOpenPortal = async () => {
    setIsOpeningPortal(true);
    setErrorNotification(null);
    try {
      const res = await openPolarBillingPortal();
      if (!res.ok || !res.portalUrl) {
        setErrorNotification(res.error || 'Unable to open Polar Customer Portal.');
        return;
      }
      window.location.href = res.portalUrl;
    } catch (err: any) {
      setErrorNotification(err?.message || 'Failed opening Polar Customer Portal.');
    } finally {
      setIsOpeningPortal(false);
    }
  };

  const filteredLedger = ledger.filter((entry) => {
    if (ledgerFilter === 'USAGE') return entry.type === 'AUTOMATION_RUN';
    if (ledgerFilter === 'TOPUP') return entry.type === 'TOPUP';
    return true;
  }).reverse();

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-150">
      <div className="w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 flex items-center justify-center text-slate-950 font-bold shadow-md">
              <Coins className="w-4 h-4 fill-current" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white flex items-center gap-2">
                <span>App Token Billing & Quota Manager</span>
                <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-500/30">
                  From $15/mo · 20M Tokens
                </span>
              </h3>
              <p className="text-[11px] text-slate-400">
                Provider-independent quota ledger • Single master API key execution
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Deficit Alert Banner if blocked during automation */}
          {initialDeficitTokens && initialDeficitTokens > 0 && (
            <div className="p-3.5 bg-rose-950/80 border border-rose-500/60 rounded-2xl flex items-start gap-3 text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-rose-100">
                  Out of Quota — Automation Workflow Blocked
                </p>
                <p className="text-[11px] text-rose-300 mt-0.5">
                  This task requires approximately{' '}
                  <span className="font-mono font-bold text-white">
                    {formatTokenCount(initialDeficitTokens)}
                  </span>{' '}
                  more tokens. Please top up your wallet below to resume automation.
                </p>
              </div>
            </div>
          )}

          {/* Low Quota Alert Banner */}
          {isLowQuota && !initialDeficitTokens && (
            <div className="p-3 bg-amber-950/70 border border-amber-500/50 rounded-2xl flex items-center gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Low Quota Warning: Balance is below 250,000 tokens ($0.10). Top up to ensure uninterrupted background workflows.
              </span>
            </div>
          )}

          {/* Error Notification */}
          {errorNotification && (
            <div className="p-3 bg-rose-950/80 border border-rose-500/60 rounded-2xl flex items-center gap-2 text-xs text-rose-200 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorNotification}</span>
            </div>
          )}

          {/* Custom Limit / Daily Ad Exhausted Banner */}
          {customAlertMessage && (
            <div
              data-agent-target="billing-custom-alert"
              className="p-3.5 bg-amber-950/80 border border-amber-500/60 rounded-2xl flex items-start gap-2.5 text-xs text-amber-100 font-semibold"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>{customAlertMessage}</span>
            </div>
          )}

          {/* Pre-Selected Polar Checkout Banner (when routed from DailyLimitUpgradeModal) */}
          {preselectedPackageId && preselectedPackage && (
            <div
              data-agent-target="billing-preselected-polar-banner"
              className="p-4 bg-emerald-950/60 border border-emerald-500/60 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="font-bold text-emerald-200 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Pre-Selected for Polar Checkout: {preselectedPackage.name} (${preselectedPackage.priceUsd}/mo)
                  </span>
                </div>
                <p className="text-[11px] text-emerald-100/80">
                  {preselectedPackage.tagline} · 100% Ad-Free
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(purchasingPackId)}
                onClick={() => void handlePolarCheckout(preselectedPackage.id, preselectedPackage.name)}
                data-agent-target="btn-preselected-polar-checkout"
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 disabled:opacity-60"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>
                  {purchasingPackId === preselectedPackage.id
                    ? 'Opening Polar...'
                    : `Continue to Polar ($${preselectedPackage.priceUsd}/mo)`}
                </span>
              </button>
            </div>
          )}

          {/* Highlighted Feature Upgrade Notice */}
          {initialHighlightTier && !customAlertMessage && !preselectedPackageId && (
            <div className="p-3 bg-cyan-950/60 border border-cyan-500/50 rounded-2xl flex items-center gap-2.5 text-xs text-cyan-200">
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>
                {initialHighlightTier === 'enterprise'
                  ? 'Selected feature requires the Enterprise ($150/mo) plan (includes Real iOS Cloud VM, 10 Concurrent VMs, 50 GB App Vault, 500 Fleet Slots, Anti-Ban Proxies & CSV/JSON Exports).'
                  : initialHighlightTier === 'business'
                  ? 'Selected feature requires the Business ($55/mo) plan (includes Real Windows Cloud VM, 3 Concurrent VMs, 15 GB App Vault, 50 Fleet Slots, Setup AI & 24/7 Background Runs).'
                  : 'Upgrade to Pro ($15/mo) or higher to unlock Real Android & Linux Cloud VMs, 2 GB App Vault, and 5 Cloud Fleet Slots.'}
              </span>
            </div>
          )}

          {/* Success Notification */}
          {notification && (
            <div className="p-3 bg-emerald-950/80 border border-emerald-500/60 rounded-2xl flex items-center gap-2 text-xs text-emerald-200 font-semibold animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{notification}</span>
            </div>
          )}

          {/* Wallet Overview Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-2xl space-y-1">
              <span className="text-[10px] font-mono uppercase text-slate-400">
                Unified App Tokens
              </span>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-400 tracking-tight">
                {formatTokenCount(wallet.appTokenBalance)}
              </div>
              <span className="text-[11px] text-slate-400">
                ≈ ${tokensToUsd(wallet.appTokenBalance).toFixed(2)} USD
              </span>
            </div>

            <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-2xl space-y-1">
              <span className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1">
                <Cpu className="w-3 h-3 text-sky-400" />
                <span>Monthly Allowance</span>
              </span>
              <div className="text-lg font-bold font-mono tabular-nums text-sky-400 tracking-tight">
                {formatTokenCount(wallet.monthlyTokenLimit || 0)}
              </div>
              <span className="text-[11px] text-slate-400">
                {CONCURRENT_VM_LIMITS[wallet.planTier]} Concurrent VM{CONCURRENT_VM_LIMITS[wallet.planTier] === 1 ? '' : 's'}
              </span>
            </div>

            <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-2xl space-y-1">
              <span className="text-[10px] font-mono uppercase text-slate-400">
                Active Plan &amp; Vault
              </span>
              <div className="text-xs font-bold text-white truncate">
                {currentTierLabel}
              </div>
              <span className="text-[11px] font-mono tabular-nums text-cyan-300">
                {wallet.maxFleetSlots} Slots · {formatBytesCompact(APP_VAULT_LIMIT_BYTES[wallet.planTier])} Vault
              </span>
            </div>

            <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-2xl space-y-1">
              <span className="text-[10px] font-mono uppercase text-slate-400">
                Lifetime Consumed
              </span>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-300 tracking-tight">
                {formatTokenCount(wallet.lifetimeTokensUsed)}
              </div>
              <span className="text-[11px] text-slate-500">
                ≈ ${tokensToUsd(wallet.lifetimeTokensUsed).toFixed(2)} USD used
              </span>
            </div>
          </div>

          {/* Tabs Navigation */}
          <div className="flex items-center gap-1 p-1 bg-slate-950/80 border border-slate-800/80 rounded-xl text-xs">
            <button
              onClick={() => setSelectedTab('packages')}
              className={`flex-1 py-1.5 px-3 rounded-lg font-medium transition cursor-pointer ${
                selectedTab === 'packages'
                  ? 'bg-slate-800 text-emerald-400 font-bold shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Top-Up Packages
            </button>
            <button
              onClick={() => setSelectedTab('ledger')}
              className={`flex-1 py-1.5 px-3 rounded-lg font-medium transition cursor-pointer flex items-center justify-center gap-1.5 ${
                selectedTab === 'ledger'
                  ? 'bg-slate-800 text-emerald-400 font-bold shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Usage Breakdown Ledger ({ledger.length})</span>
            </button>
            <button
              onClick={() => setSelectedTab('referral')}
              className={`flex-1 py-1.5 px-3 rounded-lg font-medium transition cursor-pointer flex items-center justify-center gap-1.5 ${
                selectedTab === 'referral'
                  ? 'bg-slate-800 text-emerald-400 font-bold shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Gift className="w-3.5 h-3.5 text-amber-400" />
              <span>Referral (+5M)</span>
            </button>
            <button
              onClick={() => setSelectedTab('developer')}
              className={`flex-1 py-1.5 px-3 rounded-lg font-medium transition cursor-pointer flex items-center justify-center gap-1.5 ${
                selectedTab === 'developer'
                  ? 'bg-slate-800 text-emerald-400 font-bold shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Code className="w-3.5 h-3.5" />
              <span>Webhooks</span>
            </button>
          </div>

          {/* TAB 1: Paid Plans ($15 Pro, $55 Business, $150 Enterprise) & Unlimited $12 Rollover Top-Up */}
          {selectedTab === 'packages' && (
            <div className="space-y-4">
              {/* Polar Checkout & Customer Portal Header */}
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-2xl flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-300 font-bold">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Powered by Polar (polar.sh)</span>
                  </span>
                  <span className="text-[11px] text-slate-400 hidden sm:inline">
                    Merchant of Record · Instant tier &amp; unified token activation
                  </span>
                </div>

                <button
                  type="button"
                  disabled={isOpeningPortal}
                  onClick={() => void handleOpenPortal()}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-sky-400" />
                  <span>{isOpeningPortal ? 'Opening...' : 'Manage Subscription'}</span>
                </button>
              </div>

              {/* Instant Unlock Guarantee Strip */}
              <div
                data-agent-target="instant-unlock-guarantee"
                className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-950/70 via-slate-900 to-sky-950/60 border border-emerald-500/40 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2 text-emerald-100">
                  <Zap className="w-4 h-4 text-emerald-400 shrink-0 fill-current" />
                  <span className="font-semibold">
                    Instant Activation: Free stays on Browser Simulated Phone ($0 cost to you); paid plans unlock Real Multi-OS Cloud VMs &amp; 100% Ad-Free execution immediately.
                  </span>
                </div>
              </div>

              {/* 3 Paid Plan Cards ($15 Pro, $55 Business, $150 Enterprise) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                {TOKEN_TOPUP_PACKAGES.map((pack: TokenTopupPackage) => {
                  const isCurrentTier = wallet.planTier === pack.planTier;
                  const isHighlighted =
                    preselectedPackageId === pack.id || initialHighlightTier === pack.planTier;
                  const isPurchasing = purchasingPackId === pack.id;
                  const isBusiness = pack.planTier === 'business';
                  const isEnterprise = pack.planTier === 'enterprise';

                  return (
                    <div
                      key={pack.id}
                      data-agent-target={`pricing-card-${pack.id}`}
                      className={`p-4 rounded-2xl border transition flex flex-col justify-between space-y-3.5 ${
                        isHighlighted
                          ? 'bg-slate-950 border-cyan-400 ring-2 ring-cyan-400/50 shadow-[0_0_26px_-4px_rgba(34,211,238,0.4)]'
                          : isBusiness
                          ? 'bg-slate-950 border-emerald-400/80 ring-1 ring-emerald-500/40 shadow-[0_0_28px_-6px_rgba(16,185,129,0.5)]'
                          : isEnterprise
                          ? 'bg-gradient-to-b from-indigo-950/35 via-slate-950 to-slate-950 border-amber-400/55 shadow-[0_0_24px_-8px_rgba(251,191,36,0.35)]'
                          : 'bg-slate-950/85 border-slate-700/80 hover:border-slate-600'
                      }`}
                    >
                      <div className="space-y-2.5">
                        {/* Top Badge */}
                        <div
                          className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold tracking-wide uppercase text-center leading-tight ${
                            isEnterprise
                              ? 'bg-gradient-to-r from-amber-500/20 via-indigo-500/25 to-amber-500/20 border-amber-400/55 text-amber-200'
                              : isBusiness
                              ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                              : 'bg-slate-800/90 border-slate-700 text-sky-300'
                          }`}
                        >
                          {pack.badge}
                        </div>

                        <div className="flex items-start justify-between gap-2 pt-0.5">
                          <div>
                            <h4 className="font-bold text-sm text-white">{pack.name}</h4>
                            {isHighlighted && (
                              <span className="text-[10px] font-semibold text-cyan-300 block">
                                Required for Selected Feature
                              </span>
                            )}
                            {isCurrentTier && (
                              <span className="text-[10px] font-semibold text-emerald-400 block">
                                Active Plan
                              </span>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span
                              className={`text-lg font-bold font-mono tabular-nums block leading-none ${
                                isEnterprise ? 'text-amber-300' : 'text-emerald-400'
                              }`}
                            >
                              ${pack.priceUsd}.00
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 block mt-0.5">
                              / month USD
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] font-bold font-mono tabular-nums text-white py-1.5 px-2.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2">
                          <span>{formatTokenCount(pack.tokens)} Tokens/mo</span>
                          <span className="text-sky-300">{pack.maxConcurrentVms} Concurrent VM{pack.maxConcurrentVms === 1 ? '' : 's'}</span>
                        </div>

                        {pack.includesHeader && (
                          <div
                            className={`font-bold text-[11px] ${
                              isEnterprise ? 'text-amber-300' : 'text-emerald-300'
                            }`}
                          >
                            {pack.includesHeader}
                          </div>
                        )}

                        <ul className="space-y-1.5 text-[11px] text-slate-300 pt-0.5">
                          {pack.features.map((feat, fIdx) => (
                            <li key={fIdx} className="flex items-start gap-1.5 leading-snug">
                              <CheckCircle2
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  isEnterprise
                                    ? 'text-amber-400'
                                    : isBusiness
                                    ? 'text-emerald-400'
                                    : 'text-sky-400'
                                }`}
                              />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="space-y-1.5 pt-1">
                        <button
                          type="button"
                          disabled={Boolean(purchasingPackId)}
                          onClick={() => void handlePolarCheckout(pack.id, pack.name)}
                          data-agent-target={`btn-pay-${pack.id}`}
                          className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 shadow-sm ${
                            isHighlighted
                              ? 'bg-cyan-600 hover:bg-cyan-500 text-white'
                              : isBusiness
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-500/20'
                              : isEnterprise
                              ? 'bg-gradient-to-r from-amber-500 to-indigo-600 hover:from-amber-400 hover:to-indigo-500 text-white'
                              : 'bg-sky-600 hover:bg-sky-500 text-white'
                          }`}
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          <span>
                            {isPurchasing ? 'Opening Polar...' : `Subscribe $${pack.priceUsd}/mo (Polar)`}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Unlimited Repeat $12 Rollover Token Top-Up Pack */}
              <div
                data-agent-target="card-topup-15m"
                className="p-4 bg-slate-950/90 border border-sky-500/30 rounded-2xl flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
                    <h4 className="text-xs font-bold text-white">{TOKEN_TOPUP_15M_PACK.name}</h4>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                      {TOKEN_TOPUP_15M_PACK.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug">
                    {TOKEN_TOPUP_15M_PACK.description}
                  </p>
                  <p className="text-[10px] font-mono text-slate-400">
                    Cloud VM Burn Rates: Android 50,000 tok/min · Linux 100,000 tok/min · Windows 250,000 tok/min · iOS 750,000 tok/min
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(purchasingPackId)}
                  onClick={() => void handlePolarCheckout(TOKEN_TOPUP_15M_PACK.id, TOKEN_TOPUP_15M_PACK.name)}
                  data-agent-target="btn-buy-topup-15m"
                  className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-60 transition whitespace-nowrap"
                >
                  {purchasingPackId === TOKEN_TOPUP_15M_PACK.id
                    ? 'Opening Polar...'
                    : `Buy 15M Tokens — $${TOKEN_TOPUP_15M_PACK.priceUsd}`}
                </button>
              </div>

              <p className="text-[11px] text-slate-400 px-1">
                Free accounts stay on the browser-based Simulated Phone ($0 server cost). Upgrade to Pro, Business, or Enterprise to boot real cloud containers and upload native binaries.
              </p>
            </div>
          )}

          {/* TAB 2: Quota Ledger Table */}
          {selectedTab === 'ledger' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 text-[11px]">
                  Real-time integer ledger audit trail ({filteredLedger.length} entries)
                </span>
                <div className="flex gap-1">
                  {(['ALL', 'USAGE', 'TOPUP'] as const).map((filter) => (
                    <button
                      key={filter}
                      onClick={() => setLedgerFilter(filter)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono transition cursor-pointer ${
                        ledgerFilter === filter
                          ? 'bg-slate-800 text-emerald-400 font-bold'
                          : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {filter}
                    </button>
                  ))}
                </div>
              </div>

              <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900/90 text-slate-400 text-[10px] font-mono uppercase sticky top-0 border-b border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Workflow / Source</th>
                        <th className="py-2.5 px-3 text-right">Tokens</th>
                        <th className="py-2.5 px-3 text-right">USD</th>
                        <th className="py-2.5 px-3 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
                      {filteredLedger.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-500 font-sans">
                            No ledger transactions recorded yet.
                          </td>
                        </tr>
                      ) : (
                        filteredLedger.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-900/40">
                            <td className="py-2 px-3">
                              {item.type === 'TOPUP' ? (
                                <span className="inline-flex items-center gap-1 text-emerald-400 text-[10px] font-bold">
                                  <ArrowDownLeft className="w-3 h-3" />
                                  <span>CREDIT</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-amber-400 text-[10px] font-bold">
                                  <ArrowUpRight className="w-3 h-3" />
                                  <span>USAGE</span>
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-300 font-sans truncate max-w-[180px]">
                              {item.workflowName}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-bold ${
                                item.tokensDelta >= 0 ? 'text-emerald-400' : 'text-slate-300'
                              }`}
                            >
                              {item.tokensDelta >= 0 ? '+' : ''}
                              {formatTokenCount(item.tokensDelta)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-400">
                              ${item.dollarEquivalent.toFixed(4)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-400">
                              {formatTokenCount(item.balanceAfter)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: 5M Referral Program */}
          {selectedTab === 'referral' && (
            <div className="space-y-4">
              <div className="p-4 bg-gradient-to-r from-emerald-950/60 to-slate-950 border border-emerald-500/40 rounded-2xl space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-emerald-400 font-bold">
                    <Gift className="w-4 h-4 text-amber-400" />
                    <span>5,000,000 Free Tokens Referral Program</span>
                  </div>
                  <span className="font-mono text-[10px] text-amber-300 font-bold bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-full">
                    Costs us ~$0.50
                  </span>
                </div>

                <p className="text-slate-300 text-xs">
                  Whenever an invited friend signs up with your link and buys their first <strong className="text-white">$15 Pro (20M token) pack</strong>, you instantly receive <strong className="text-emerald-400">5,000,000 free bonus tokens</strong> directly to your balance!
                </p>

                {/* Referral Link Box */}
                <div className="space-y-1.5 pt-1">
                  <label className="text-[11px] font-semibold text-slate-400">
                    Your Personal Referral Link:
                  </label>
                  <div className="flex gap-2">
                    <div className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 font-mono text-emerald-400 text-xs truncate select-all">
                      {getUserReferralLink(wallet.referralCode)}
                    </div>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(getUserReferralLink(wallet.referralCode)).then(() => {
                          setIsRefCopied(true);
                          setTimeout(() => setIsRefCopied(false), 3000);
                        });
                      }}
                      className={`px-3.5 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                        isRefCopied
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white active:scale-95'
                      }`}
                    >
                      {isRefCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{isRefCopied ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-3 gap-2 pt-2">
                  <div className="p-2.5 bg-slate-900 border border-slate-800 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">Friends Joined</span>
                    <span className="text-base font-bold font-mono text-white block">{wallet.referralInvitesCount}</span>
                  </div>
                  <div className="p-2.5 bg-slate-900 border border-slate-800 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">$15 Pack Buyers</span>
                    <span className="text-base font-bold font-mono text-emerald-400 block">{wallet.referralConversionsCount}</span>
                  </div>
                  <div className="p-2.5 bg-slate-900 border border-slate-800 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">Bonus Tokens</span>
                    <span className="text-base font-bold font-mono text-amber-400 block">{formatTokenCount(wallet.referralTokensEarned)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Polar Standard Webhooks */}
          {selectedTab === 'developer' && (
            <div className="p-4 bg-slate-950 border border-slate-800 rounded-2xl space-y-3 text-xs">
              <div className="flex items-center gap-2 text-emerald-400 font-bold">
                <ShieldCheck className="w-4 h-4" />
                <span>Polar Standard Webhooks Endpoint (/api/webhooks/polar)</span>
              </div>
              <p className="text-slate-400 text-[11px]">
                Configure Polar in your dashboard to send <code className="text-sky-300 font-mono">order.paid</code>, <code className="text-sky-300 font-mono">subscription.active</code>, <code className="text-sky-300 font-mono">subscription.canceled</code>, and <code className="text-sky-300 font-mono">subscription.revoked</code> events to <code className="text-emerald-300 font-mono">POST /api/webhooks/polar</code>.
              </p>

              <div className="p-3 bg-slate-900 rounded-xl font-mono text-[11px] text-slate-300 overflow-x-auto space-y-2 border border-slate-800">
                <p className="text-slate-500">// Standard Webhooks HMAC-SHA256 verification headers</p>
                <p>
                  webhook-id: msg_...<br />
                  webhook-timestamp: 1732480000<br />
                  webhook-signature: v1,&lt;base64_hmac_sha256&gt;
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-slate-900/90 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <span className="text-[11px]">
            Master Key Isolation Active • Decoupled User Quotas
          </span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-medium transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
