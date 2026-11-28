/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import Redis from 'ioredis';
import { Queue, Worker, type Job } from 'bullmq';
import crypto from 'node:crypto';
import {
  completeFleetBatchHydrationInDb,
  DB_VM_TOKEN_BURN_RATES,
  deductCloudVmTokensInDb,
  deductQuotaFromDb,
  EXECUTION_STEP_TOKEN_COST,
  getBackgroundRunFromDb,
  getDashscopeConfigFromEnv,
  getInfraBudgetConfigFromEnv,
  getWalletAndLedger,
  listAllRunningCloudDevicesFromDb,
  recordCloudInfraUsageLogInDb,
  saveTaskOutputsInDb,
  upsertBackgroundRunInDb,
  upsertCloudDeviceInDb,
} from './db.ts';
import {
  decideNextAutonomousStep,
  executeServerContainerAction,
  senseServerContainerState,
} from './autonomousEngine.ts';
import {
  MAX_UNTRUSTED_PAGE_TEXT_CHARS,
  sanitizeAgentPlanOutput,
  sanitizeTrustedGoal,
  sanitizeUntrustedScreenText,
} from './aiGuardrails.ts';
import { generateServerLocalPlan, generateServerQwenPlan } from './agentPlannerServer.ts';

export interface AgentPlanJobPayload {
  prompt: string;
  currentApp?: string;
  serperKey?: string;
  tavilyKey?: string;
  slotId?: string;
  allowPaidExternalApis?: boolean;
  maxSteps?: number;
  liveWebContext?: {
    url?: string;
    title?: string;
    visibleTextSnippet?: string;
    elements?: Array<{
      id?: number;
      tag?: string;
      text?: string;
      placeholder?: string;
      href?: string;
      xPercent?: number;
      yPercent?: number;
    }>;
  };
}

export interface AgentPlanJobResult {
  fallbackToLocal?: boolean;
  webResearch?: {
    provider: string;
    query: string;
    answer: string;
  } | null;
  reasoning?: string;
  replyMessage?: string;
  steps?: any[];
  provider?: string;
  modelUsed?: string;
  tokenMultiplier?: number;
  queuedVia?: 'bullmq_redis' | 'in_process_async_queue';
  durationMs?: number;
}

export interface FleetHydrationJobPayload {
  batchId: string;
  spawnedCount: number;
  platform: string;
  region: string;
}

export interface BackgroundRunPayload {
  runId: string;
  userId: string;
  goal: string;
  currentApp: string;
  platform: 'ios' | 'android' | 'web';
  maxSteps: number;
}

export interface TrackedJobRecord {
  jobId: string;
  queue: 'agent-automation-plan' | 'fleet-container-hydration';
  status: 'queued' | 'active' | 'completed' | 'failed';
  createdAt: string;
  completedAt?: string;
  result?: any;
  error?: string;
}

const MAX_TRACKED_JOBS = 500;
const trackedJobs = new Map<string, TrackedJobRecord>();

function recordJobState(record: TrackedJobRecord): void {
  if (trackedJobs.size >= MAX_TRACKED_JOBS && !trackedJobs.has(record.jobId)) {
    const oldestKey = trackedJobs.keys().next().value;
    if (oldestKey) trackedJobs.delete(oldestKey);
  }
  trackedJobs.set(record.jobId, record);
}

// Execute actual AI planning + web research task (shared by BullMQ worker & in-process fallback worker)
async function processAgentPlanTask(payload: AgentPlanJobPayload): Promise<AgentPlanJobResult> {
  const startedAt = Date.now();
  const {
    prompt,
    currentApp,
    serperKey,
    tavilyKey,
    allowPaidExternalApis = false,
    maxSteps,
    liveWebContext,
  } = payload;

  const safePrompt = sanitizeTrustedGoal(prompt, 4000);
  const safeApp = sanitizeTrustedGoal(currentApp || 'home', 120) || 'home';

  const capSteps = (steps: any[]): any[] =>
    typeof maxSteps === 'number' && maxSteps > 0 ? steps.slice(0, maxSteps) : steps;

  if (!allowPaidExternalApis) {
    return {
      fallbackToLocal: true,
      webResearch: null,
      provider: 'OmniAgent Lite Engine (Free Sandbox)',
      reasoning: 'Free Tier Sandbox runs locally at $0.00 cost.',
      durationMs: Date.now() - startedAt,
    };
  }

  let webResearch: AgentPlanJobResult['webResearch'] = null;
  if (tavilyKey && typeof tavilyKey === 'string' && tavilyKey.trim().length > 0) {
    try {
      const tavilyRes = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: tavilyKey.trim(),
          query: safePrompt,
          search_depth: 'basic',
          include_answer: true,
          max_results: 3,
        }),
      });
      if (tavilyRes.ok) {
        const tData = await tavilyRes.json();
        webResearch = {
          provider: 'Tavily AI',
          query: safePrompt,
          answer: sanitizeUntrustedScreenText(
            tData.answer ||
              (tData.results?.[0]?.content
                ? tData.results[0].content.slice(0, 160)
                : 'Synthesized online research'),
            MAX_UNTRUSTED_PAGE_TEXT_CHARS
          ),
        };
      }
    } catch (tErr) {
      console.warn('[WORKER] Tavily research note:', tErr);
    }
  }

  if (!webResearch && serperKey && typeof serperKey === 'string' && serperKey.trim().length > 0) {
    try {
      const serperRes = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': serperKey.trim(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: safePrompt, num: 3 }),
      });
      if (serperRes.ok) {
        const sData = await serperRes.json();
        const topSnippet =
          sData.organic?.[0]?.snippet || sData.knowledgeGraph?.description || 'Google Search verified';
        webResearch = {
          provider: 'Serper (Google)',
          query: safePrompt,
          answer: sanitizeUntrustedScreenText(topSnippet, MAX_UNTRUSTED_PAGE_TEXT_CHARS),
        };
      }
    } catch (sErr) {
      console.warn('[WORKER] Serper search note:', sErr);
    }
  }

  const dashscope = getDashscopeConfigFromEnv();
  if (dashscope.configured) {
    try {
      const qwenPlan = await generateServerQwenPlan({
        prompt: safePrompt,
        currentApp: safeApp as any,
        maxSteps,
        webResearchAnswer: webResearch?.answer,
        liveWebContext,
      });

      if (qwenPlan.provider.includes('Qwen')) {
        return sanitizeAgentPlanOutput(
          {
            replyMessage: qwenPlan.replyMessage,
            reasoning: qwenPlan.reasoning,
            steps: capSteps(qwenPlan.steps),
            provider: qwenPlan.provider,
            modelUsed: qwenPlan.modelUsed,
            tokenMultiplier: qwenPlan.tokenMultiplier,
            webResearch,
            durationMs: Date.now() - startedAt,
          },
          { goal: safePrompt }
        );
      }
    } catch (qwenErr) {
      console.warn('[WORKER] Qwen server plan exception:', qwenErr);
    }
  }

  const fallbackPlan = generateServerLocalPlan(safePrompt, safeApp as any);
  return {
    fallbackToLocal: false,
    replyMessage: fallbackPlan.replyMessage,
    reasoning: fallbackPlan.reasoning,
    steps: capSteps(fallbackPlan.steps),
    provider: 'OmniAgent Server Planner',
    modelUsed: 'server-rule-engine',
    webResearch,
    durationMs: Date.now() - startedAt,
  };
}

async function processFleetHydrationTask(payload: FleetHydrationJobPayload): Promise<{
  batchId: string;
  hydratedCount: number;
  completedAt: string;
}> {
  // Async yield so Express event loop stays free during batch hydration
  await new Promise((resolve) => setTimeout(resolve, 60));
  await completeFleetBatchHydrationInDb(payload.batchId, 'idle');
  return {
    batchId: payload.batchId,
    hydratedCount: payload.spawnedCount,
    completedAt: new Date().toISOString(),
  };
}

export async function executeAutonomousBackgroundRunLoop(
  payload: BackgroundRunPayload
): Promise<void> {
  const { runId, userId, goal, currentApp, platform, maxSteps } = payload;
  const actionHistory: Array<{ step: number; action: string; x?: number; y?: number; reasoning: string }> = [];
  let stuckCount = 0;
  let lastActionSignature = '';

  try {
    for (let stepNum = 1; stepNum <= maxSteps; stepNum++) {
      // 1) Check cancellation / stopped state from persistent DB
      const latestRun = getBackgroundRunFromDb(runId);
      if (!latestRun || latestRun.status === 'stopped') {
        return;
      }

      // 2) Deduct per-step execution tokens (1,500 tokens/step)
      const deductResult = await deductQuotaFromDb({
        userId,
        workflowName: `24/7 Cloud Background Step #${stepNum}: ${goal.slice(0, 36)}`,
        tokenCount: EXECUTION_STEP_TOKEN_COST,
        promptSnippet: goal,
        stepsCount: 1,
        requireFullAmount: true,
      });

      if (!deductResult.success) {
        await upsertBackgroundRunInDb({
          ...latestRun,
          status: 'failed',
          error: 'Out of tokens',
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      // 3) Sense Playwright WebKit DOM/screenshot or Android ADB UI tree directly on server
      const sensed = await senseServerContainerState({
        platform,
        goal,
        currentApp,
        navigateIfBlankOrFirstStep: stepNum === 1,
      });

      const decision = await decideNextAutonomousStep({
        goal,
        currentApp,
        platform: sensed.effectivePlatform,
        screenshotBase64: sensed.screenshotBase64,
        domElements: sensed.elements,
        pageTextSnippet: sensed.visibleTextSnippet,
        actionHistory,
        stuckCount,
        userTier: maxSteps >= 40 ? 'enterprise' : 'business',
        collectedOutputsCount: latestRun.capturedRecords.length,
      });

      // If Qwen multimodal AI executed (>1x model tier), charge the remaining multiplier delta cleanly
      const mult = decision.engine?.includes('Qwen') && typeof decision.tokenMultiplier === 'number'
        ? decision.tokenMultiplier
        : 1;
      if (mult > 1) {
        const extraTokens = Math.round(EXECUTION_STEP_TOKEN_COST * (mult - 1));
        if (extraTokens > 0) {
          await deductQuotaFromDb({
            userId,
            workflowName: `Qwen Model Multiplier (${mult}x): Step #${stepNum}`,
            tokenCount: extraTokens,
            promptSnippet: goal,
            stepsCount: 1,
            requireFullAmount: false,
          }).catch(() => null);
        }
      }

      // Re-check cancellation before writing results
      const rechecked = getBackgroundRunFromDb(runId);
      if (!rechecked || rechecked.status === 'stopped') {
        return;
      }

      const sig = `${decision.action}:${decision.targetId ?? ''}:${Math.round(decision.x)}:${Math.round(decision.y)}`;
      if (sig === lastActionSignature) {
        stuckCount += 1;
      } else {
        stuckCount = 0;
      }
      lastActionSignature = sig;

      actionHistory.push({
        step: stepNum,
        action: decision.action,
        x: decision.x,
        y: decision.y,
        reasoning: decision.reasoning,
      });

      let mergedRecords = [...rechecked.capturedRecords];
      if (Array.isArray(decision.capturedRecords) && decision.capturedRecords.length > 0) {
        const cleanRecords = decision.capturedRecords
          .filter((r) => r && typeof r.value === 'string' && r.value.trim().length > 0)
          .map((r) => ({
            title: String(r.title || 'Captured Output').trim(),
            value: String(r.value).trim(),
            sourceUrl: r.sourceUrl || sensed.currentUrl,
          }));
        if (cleanRecords.length > 0) {
          await saveTaskOutputsInDb({
            userId,
            goal,
            appName: currentApp || 'Cloud Browser',
            platform: sensed.effectivePlatform,
            records: cleanRecords,
          });
          for (const rec of cleanRecords) {
            const exists = mergedRecords.some(
              (m) => m.title === rec.title && m.value === rec.value
            );
            if (!exists) mergedRecords.push(rec);
          }
          mergedRecords = mergedRecords.slice(0, 100);
        }
      }

      const nextSteps = [
        ...rechecked.steps,
        {
          step: stepNum,
          action: decision.action,
          reasoning: decision.reasoning,
          timestamp: new Date().toISOString(),
        },
      ];

      if (decision.requiresApproval) {
        await upsertBackgroundRunInDb({
          ...rechecked,
          status: 'stopped',
          currentStep: stepNum,
          steps: nextSteps,
          capturedRecords: mergedRecords,
          error: decision.approvalReason
            ? `Paused for security confirmation: ${decision.approvalReason}`
            : 'Paused at sensitive action guardrail.',
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      if (decision.isDone || decision.action === 'done') {
        await upsertBackgroundRunInDb({
          ...rechecked,
          status: 'completed',
          currentStep: stepNum,
          steps: nextSteps,
          capturedRecords: mergedRecords,
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      // Execute action directly on server container
      await executeServerContainerAction({
        effectivePlatform: sensed.effectivePlatform,
        decision,
      });

      const postExecRecheck = getBackgroundRunFromDb(runId);
      if (!postExecRecheck || postExecRecheck.status === 'stopped') {
        return;
      }

      if (deductResult.remainingBalance <= 0) {
        await upsertBackgroundRunInDb({
          ...postExecRecheck,
          status: 'failed',
          currentStep: stepNum,
          steps: nextSteps,
          capturedRecords: mergedRecords,
          error: 'Out of tokens',
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      const isFinalStep = stepNum >= maxSteps;
      await upsertBackgroundRunInDb({
        ...postExecRecheck,
        status: isFinalStep ? 'completed' : 'running',
        currentStep: stepNum,
        steps: nextSteps,
        capturedRecords: mergedRecords,
        updatedAt: new Date().toISOString(),
      });

      if (!isFinalStep) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
  } catch (err: any) {
    const latest = getBackgroundRunFromDb(runId);
    if (latest && latest.status !== 'stopped') {
      await upsertBackgroundRunInDb({
        ...latest,
        status: 'failed',
        error: err?.message || 'Background execution error.',
        updatedAt: new Date().toISOString(),
      });
    }
  }
}

// ===============================================================================================
// BULLMQ + IOREDIS WORKER TIER (With Automatic Safe In-Process Async Queue Fallback)
// ===============================================================================================
let redisConnection: Redis | null = null;
let redisConnected = false;
let agentPlanQueue: Queue<AgentPlanJobPayload> | null = null;
let fleetHydrationQueue: Queue<FleetHydrationJobPayload> | null = null;
let agentBackgroundQueue: Queue<BackgroundRunPayload> | null = null;
let agentPlanWorker: Worker<AgentPlanJobPayload> | null = null;
let fleetHydrationWorker: Worker<FleetHydrationJobPayload> | null = null;
let agentBackgroundWorker: Worker<BackgroundRunPayload> | null = null;

let totalQueuedCount = 0;
let totalCompletedCount = 0;
let totalFailedCount = 0;
let activeInProcessCount = 0;

const REDIS_URL = (process.env.REDIS_URL || '').trim();

if (REDIS_URL) {
  try {
    redisConnection = new Redis(REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      retryStrategy(times) {
        if (times > 5) return null;
        return Math.min(times * 500, 3000);
      },
    });

    redisConnection.on('ready', () => {
      redisConnected = true;
      console.log('[QUEUE] Connected to Redis for BullMQ distributed background workers.');
    });

    redisConnection.on('error', (err) => {
      redisConnected = false;
      console.warn('[QUEUE] Redis connection notice (falling back to in-process async queue):', err.message);
    });

    redisConnection.on('close', () => {
      redisConnected = false;
    });

    const connectionOpt = redisConnection as any;
    agentPlanQueue = new Queue<AgentPlanJobPayload>('agent-automation-plan', {
      connection: connectionOpt,
      defaultJobOptions: {
        removeOnComplete: 200,
        removeOnFail: 100,
        attempts: 2,
      },
    });

    fleetHydrationQueue = new Queue<FleetHydrationJobPayload>('fleet-container-hydration', {
      connection: connectionOpt,
      defaultJobOptions: {
        removeOnComplete: 200,
        removeOnFail: 100,
        attempts: 2,
      },
    });

    agentBackgroundQueue = new Queue<BackgroundRunPayload>('agent-background-run', {
      connection: connectionOpt,
      defaultJobOptions: {
        removeOnComplete: 200,
        removeOnFail: 100,
        attempts: 1,
      },
    });

    agentPlanWorker = new Worker<AgentPlanJobPayload>(
      'agent-automation-plan',
      async (job: Job<AgentPlanJobPayload>) => {
        const res = await processAgentPlanTask(job.data);
        totalCompletedCount += 1;
        return { ...res, queuedVia: 'bullmq_redis' };
      },
      { connection: connectionOpt, concurrency: 16 }
    );
    agentPlanWorker.on('error', (err) => {
      console.warn('[QUEUE] Agent worker note:', err.message);
    });

    fleetHydrationWorker = new Worker<FleetHydrationJobPayload>(
      'fleet-container-hydration',
      async (job: Job<FleetHydrationJobPayload>) => {
        const res = await processFleetHydrationTask(job.data);
        totalCompletedCount += 1;
        return res;
      },
      { connection: connectionOpt, concurrency: 8 }
    );
    fleetHydrationWorker.on('error', (err) => {
      console.warn('[QUEUE] Fleet worker note:', err.message);
    });

    agentBackgroundWorker = new Worker<BackgroundRunPayload>(
      'agent-background-run',
      async (job: Job<BackgroundRunPayload>) => {
        await executeAutonomousBackgroundRunLoop(job.data);
        totalCompletedCount += 1;
        return { runId: job.data.runId, completedAt: new Date().toISOString() };
      },
      { connection: connectionOpt, concurrency: 12 }
    );
    agentBackgroundWorker.on('error', (err) => {
      console.warn('[QUEUE] Background worker note:', err.message);
    });
  } catch (err: any) {
    console.warn('[QUEUE] BullMQ initialization notice (using in-process async queue):', err?.message || err);
    redisConnection = null;
    agentPlanQueue = null;
    fleetHydrationQueue = null;
    agentBackgroundQueue = null;
  }
} else {
  console.log('[QUEUE] REDIS_URL not set; running decoupled in-process async worker queue fallback.');
}

export async function enqueueAgentPlanJob(
  payload: AgentPlanJobPayload,
  waitForResult: boolean = false
): Promise<{ jobId: string; result?: AgentPlanJobResult }> {
  const jobId = `job-plan-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  totalQueuedCount += 1;

  if (agentPlanQueue && redisConnected) {
    const bullJob = await agentPlanQueue.add('plan', payload, { jobId });
    recordJobState({
      jobId: bullJob.id || jobId,
      queue: 'agent-automation-plan',
      status: 'queued',
      createdAt: new Date().toISOString(),
    });
    if (waitForResult) {
      const result = await processAgentPlanTask(payload);
      return { jobId: bullJob.id || jobId, result: { ...result, queuedVia: 'bullmq_redis' } };
    }
    return { jobId: bullJob.id || jobId };
  }

  recordJobState({
    jobId,
    queue: 'agent-automation-plan',
    status: 'queued',
    createdAt: new Date().toISOString(),
  });

  const runPromise = (async (): Promise<AgentPlanJobResult> => {
    activeInProcessCount += 1;
    recordJobState({
      jobId,
      queue: 'agent-automation-plan',
      status: 'active',
      createdAt: trackedJobs.get(jobId)?.createdAt || new Date().toISOString(),
    });
    try {
      const result = await processAgentPlanTask(payload);
      totalCompletedCount += 1;
      const finalResult: AgentPlanJobResult = {
        ...result,
        queuedVia: 'in_process_async_queue',
      };
      recordJobState({
        jobId,
        queue: 'agent-automation-plan',
        status: 'completed',
        createdAt: trackedJobs.get(jobId)?.createdAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        result: finalResult,
      });
      return finalResult;
    } catch (err: any) {
      totalFailedCount += 1;
      recordJobState({
        jobId,
        queue: 'agent-automation-plan',
        status: 'failed',
        createdAt: trackedJobs.get(jobId)?.createdAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        error: err?.message || 'Agent plan worker failed',
      });
      throw err;
    } finally {
      activeInProcessCount = Math.max(0, activeInProcessCount - 1);
    }
  })();

  if (waitForResult) {
    const result = await runPromise;
    return { jobId, result };
  }

  void runPromise.catch(() => {});
  return { jobId };
}

export async function enqueueFleetHydrationJob(
  payload: FleetHydrationJobPayload
): Promise<{ jobId: string; mode: 'redis_bullmq' | 'in_process_fallback' }> {
  const jobId = `job-fleet-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  totalQueuedCount += 1;

  if (fleetHydrationQueue && redisConnected) {
    await fleetHydrationQueue.add('hydrate', payload, { jobId });
    recordJobState({
      jobId,
      queue: 'fleet-container-hydration',
      status: 'queued',
      createdAt: new Date().toISOString(),
    });
    return { jobId, mode: 'redis_bullmq' };
  }

  recordJobState({
    jobId,
    queue: 'fleet-container-hydration',
    status: 'queued',
    createdAt: new Date().toISOString(),
  });

  setImmediate(async () => {
    activeInProcessCount += 1;
    recordJobState({
      jobId,
      queue: 'fleet-container-hydration',
      status: 'active',
      createdAt: trackedJobs.get(jobId)?.createdAt || new Date().toISOString(),
    });
    try {
      const result = await processFleetHydrationTask(payload);
      totalCompletedCount += 1;
      recordJobState({
        jobId,
        queue: 'fleet-container-hydration',
        status: 'completed',
        createdAt: trackedJobs.get(jobId)?.createdAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        result,
      });
    } catch (err: any) {
      totalFailedCount += 1;
      recordJobState({
        jobId,
        queue: 'fleet-container-hydration',
        status: 'failed',
        createdAt: trackedJobs.get(jobId)?.createdAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        error: err?.message || 'Fleet hydration failed',
      });
    } finally {
      activeInProcessCount = Math.max(0, activeInProcessCount - 1);
    }
  });

  return { jobId, mode: 'in_process_fallback' };
}

export async function startServerAutonomousBackgroundRun(
  payload: BackgroundRunPayload
): Promise<{ mode: 'redis_bullmq' | 'in_process_setimmediate' }> {
  totalQueuedCount += 1;

  if (agentBackgroundQueue && redisConnected) {
    try {
      await agentBackgroundQueue.add('run-background', payload, { jobId: payload.runId });
      return { mode: 'redis_bullmq' };
    } catch {}
  }

  setImmediate(() => {
    activeInProcessCount += 1;
    void executeAutonomousBackgroundRunLoop(payload)
      .then(() => {
        totalCompletedCount += 1;
      })
      .catch(() => {
        totalFailedCount += 1;
      })
      .finally(() => {
        activeInProcessCount = Math.max(0, activeInProcessCount - 1);
      });
  });

  return { mode: 'in_process_setimmediate' };
}

export async function getQueueJobStatus(jobId: string): Promise<TrackedJobRecord | null> {
  const localRecord = trackedJobs.get(jobId);
  if (localRecord) return localRecord;

  if (redisConnected && agentPlanQueue && fleetHydrationQueue) {
    try {
      const planJob = await agentPlanQueue.getJob(jobId);
      if (planJob) {
        const state = await planJob.getState();
        return {
          jobId,
          queue: 'agent-automation-plan',
          status:
            state === 'completed'
              ? 'completed'
              : state === 'failed'
              ? 'failed'
              : state === 'active'
              ? 'active'
              : 'queued',
          createdAt: new Date(planJob.timestamp).toISOString(),
          completedAt: planJob.finishedOn ? new Date(planJob.finishedOn).toISOString() : undefined,
          result: planJob.returnvalue,
          error: planJob.failedReason || undefined,
        };
      }

      const fleetJob = await fleetHydrationQueue.getJob(jobId);
      if (fleetJob) {
        const state = await fleetJob.getState();
        return {
          jobId,
          queue: 'fleet-container-hydration',
          status:
            state === 'completed'
              ? 'completed'
              : state === 'failed'
              ? 'failed'
              : state === 'active'
              ? 'active'
              : 'queued',
          createdAt: new Date(fleetJob.timestamp).toISOString(),
          completedAt: fleetJob.finishedOn ? new Date(fleetJob.finishedOn).toISOString() : undefined,
          result: fleetJob.returnvalue,
          error: fleetJob.failedReason || undefined,
        };
      }
    } catch {}
  }

  return null;
}

export async function getWorkerQueueMetrics(): Promise<{
  mode: 'redis_bullmq' | 'in_process_fallback';
  redisConfigured: boolean;
  redisConnected: boolean;
  totals: {
    queued: number;
    completed: number;
    failed: number;
    activeInProcess: number;
    trackedJobsCount: number;
  };
  queues: Record<string, any>;
}> {
  let queueCounts: Record<string, any> = {
    agentPlan: { active: activeInProcessCount },
    fleetHydration: { active: activeInProcessCount },
  };

  if (redisConnected && agentPlanQueue && fleetHydrationQueue) {
    try {
      const [planCounts, fleetCounts] = await Promise.all([
        agentPlanQueue.getJobCounts(),
        fleetHydrationQueue.getJobCounts(),
      ]);
      queueCounts = {
        agentPlan: planCounts,
        fleetHydration: fleetCounts,
      };
    } catch {}
  }

  return {
    mode: redisConnected ? 'redis_bullmq' : 'in_process_fallback',
    redisConfigured: Boolean(REDIS_URL),
    redisConnected,
    totals: {
      queued: totalQueuedCount,
      completed: totalCompletedCount,
      failed: totalFailedCount,
      activeInProcess: activeInProcessCount,
      trackedJobsCount: trackedJobs.size,
    },
    queues: queueCounts,
  };
}

export async function runCloudVmComputeMeteringCycle(): Promise<{
  checkedRunningCount: number;
  billedCount: number;
  hibernatedCount: number;
  stoppedZeroTokensCount: number;
  usageLogsRecorded: number;
}> {
  const running = listAllRunningCloudDevicesFromDb();
  const config = getInfraBudgetConfigFromEnv();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let billedCount = 0;
  let hibernatedCount = 0;
  let stoppedZeroTokensCount = 0;
  let usageLogsRecorded = 0;

  for (const dev of running) {
    const idleMs = nowMs - new Date(dev.lastActivityAt || dev.createdAt).getTime();
    if (idleMs > 5 * 60 * 1000) {
      await upsertCloudDeviceInDb({
        ...dev,
        status: 'hibernated',
        updatedAt: nowIso,
      });
      hibernatedCount += 1;
      continue;
    }

    const { wallet } = await getWalletAndLedger(dev.userId);
    if ((wallet.appTokenBalance || 0) <= 0) {
      await upsertCloudDeviceInDb({
        ...dev,
        status: 'stopped',
        updatedAt: nowIso,
      });
      stoppedZeroTokensCount += 1;
      continue;
    }

    const lastBilledMs = new Date(dev.lastBilledAt || dev.createdAt).getTime();
    if (nowMs - lastBilledMs >= 60 * 1000) {
      const rate = dev.tokenRatePerMin || DB_VM_TOKEN_BURN_RATES[dev.osType];
      const deductRes = await deductCloudVmTokensInDb(dev.userId, rate, dev.osType);
      if (!deductRes.ok) {
        await upsertCloudDeviceInDb({
          ...dev,
          status: 'stopped',
          tokensConsumed: (dev.tokensConsumed || 0) + deductRes.tokensDeducted,
          lastBilledAt: nowIso,
          updatedAt: nowIso,
        });
        stoppedZeroTokensCount += 1;
      } else {
        const perMinCostUsd = config.estimatedCostPerMinuteUsd[dev.osType] ?? 0;
        await recordCloudInfraUsageLogInDb({
          sessionId: dev.id,
          userId: dev.userId,
          osType: dev.osType,
          minutesBilled: 1,
          estimatedCostUsd: Number(perMinCostUsd.toFixed(6)),
          createdAt: nowIso,
        });
        usageLogsRecorded += 1;

        const outOfTokensAfter = deductRes.remainingTokens <= 0;
        await upsertCloudDeviceInDb({
          ...dev,
          status: outOfTokensAfter ? 'stopped' : 'running',
          tokensConsumed: (dev.tokensConsumed || 0) + rate,
          lastBilledAt: nowIso,
          updatedAt: nowIso,
        });
        if (outOfTokensAfter) {
          stoppedZeroTokensCount += 1;
        } else {
          billedCount += 1;
        }
      }
    }
  }

  return {
    checkedRunningCount: running.length,
    billedCount,
    hibernatedCount,
    stoppedZeroTokensCount,
    usageLogsRecorded,
  };
}

