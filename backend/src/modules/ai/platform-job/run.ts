import type { Logger } from "pino";
import type { EmailSender } from "../../notifications/providers.js";
import { produceReport } from "../platform-narrative/index.js";
import type { Narrator, ReportStore } from "../platform-narrative/index.js";
import type { PlatformOpsSource } from "../platform-reports/index.js";
import { renderAlert, renderDigest } from "./render.js";
import type { JobFailure } from "./render.js";
import type { PlatformJobRepo } from "./repo.js";
import { plannedReports } from "./schedule.js";

/**
 * Phase 95: the nightly report job, in four steps that never stop each other: (1) make the planned reports (phase 94 does one report), (2) email the
 * reports not yet delivered as ONE digest and mark exactly the ones whose text was in it, (3) the 12 month purge, (4) one alert email when anything
 * went wrong (codes only). Safe to run twice: a report exists once per kind and period, a delivered report is never sent again. Nothing here runs
 * inside a database transaction (the repo and the store open their own, the gateway and the email are called outside any).
 * The alert is NOT written by the AI: it is fixed text from `render.ts`, sent even when the AI is switched off.
 */
export interface PlatformJobDeps {
  repo: PlatformJobRepo;
  source: PlatformOpsSource;
  store: ReportStore;
  narrator: Narrator;
  /** Null when SendGrid is not set up. */
  email: EmailSender | null;
  /** PLATFORM_OWNER_EMAIL. Null: nothing is emailed and an alert is a log line only. */
  ownerEmail: string | null;
  /** The emergency switch (AI_DISABLED_SCOPES holds `all` or `platform`): no report is generated; delivery and the purge go on. */
  aiDisabled: boolean;
  now?: () => Date;
}
export interface PlatformJobContext {
  signal: AbortSignal;
  logger: Logger;
}

const errName = (e: unknown): string =>
  e instanceof Error && /^[A-Za-z0-9_]{1,40}$/.test(e.name) ? e.name : "error";
const label = (p: { start: string; end: string }): string =>
  p.start === p.end ? p.start : `${p.start}..${p.end}`;

export async function runPlatformReports(
  deps: PlatformJobDeps,
  ctx: PlatformJobContext,
): Promise<Record<string, number>> {
  const now = (deps.now ?? (() => new Date()))();
  const { logger, signal } = ctx;
  const failures: JobFailure[] = [];
  const n = {
    planned: 0,
    created: 0,
    existing: 0,
    narrated: 0,
    tablesOnly: 0,
    failed: 0,
    blocked: 0,
    delivered: 0,
    deliveryFailed: 0,
    deliverySkipped: 0,
    purgedReports: 0,
    purgedRuns: 0,
    alerted: 0,
  };

  // 1. generate
  if (deps.aiDisabled) {
    n.blocked = 1;
    failures.push({ kind: "job", period: null, code: "ai_switch_off" });
  } else {
    try {
      const agentId = await deps.repo.agentId();
      if (agentId === null) {
        n.blocked = 1;
        failures.push({ kind: "job", period: null, code: "agent_not_active" });
      } else {
        for (const p of plannedReports(now)) {
          if (signal.aborted) break;
          n.planned += 1;
          try {
            const out = await produceReport(
              { source: deps.source, store: deps.store, narrator: deps.narrator, now: () => now },
              {
                kind: p.kind,
                period: p.period,
                agentId,
                correlationId: `report:${p.kind}:${p.period.start}:${p.period.end}`,
              },
            );
            if (out.narrative === "existing") n.existing += 1;
            else n.created += 1;
            if (out.narrative === "stored") n.narrated += 1;
            if (out.narrative === "none" || out.narrative === "not_stored") {
              n.tablesOnly += 1;
              failures.push({
                kind: p.kind,
                period: label(p.period),
                code: `narrative_${out.reason ?? "none"}`,
              });
            }
          } catch (err) {
            n.failed += 1;
            failures.push({ kind: p.kind, period: label(p.period), code: `build_${errName(err)}` });
            logger.error(
              { kind: p.kind, period: label(p.period), err: errName(err) },
              "platform report could not be built; the others go on",
            );
          }
        }
      }
    } catch (err) {
      n.failed += 1;
      failures.push({ kind: "job", period: null, code: `generate_${errName(err)}` });
      logger.error({ err: errName(err) }, "platform report generation failed");
    }
  }

  // 2. deliver
  if (deps.email === null || deps.ownerEmail === null) {
    n.deliverySkipped = 1;
    logger.info(
      "no email sender or no PLATFORM_OWNER_EMAIL: platform reports are stored, not emailed",
    );
  } else {
    try {
      const pending = await deps.repo.toDeliver();
      if (pending.length > 0) {
        const digest = renderDigest(pending, now);
        await deps.email.send(deps.ownerEmail, { subject: digest.subject, text: digest.text });
        for (const id of digest.included) {
          try {
            await deps.repo.markDelivered(id);
            n.delivered += 1;
          } catch (err) {
            n.deliveryFailed += 1;
            logger.error(
              { err: errName(err) },
              "a report was emailed but could not be marked delivered; it may be sent again",
            );
          }
        }
      }
    } catch (err) {
      n.deliveryFailed += 1;
      failures.push({ kind: "job", period: null, code: `deliver_${errName(err)}` });
      logger.error(
        { err: errName(err) },
        "platform report email failed; the reports stay undelivered and are tried again",
      );
    }
  }

  // 3. purge (12 months)
  try {
    const purged = await deps.repo.purge();
    n.purgedReports = purged.reports;
    n.purgedRuns = purged.runs;
  } catch (err) {
    failures.push({ kind: "job", period: null, code: `purge_${errName(err)}` });
    logger.error({ err: errName(err) }, "platform report purge failed");
  }

  // 4. alert
  if (failures.length > 0) {
    logger.error(
      { problems: failures.map((f) => `${f.kind}:${f.code}`) },
      "platform reports had problems",
    );
    if (deps.email !== null && deps.ownerEmail !== null) {
      try {
        await deps.email.send(deps.ownerEmail, renderAlert(failures, now));
        n.alerted = 1;
      } catch (err) {
        logger.error({ err: errName(err) }, "the platform report alert email could not be sent");
      }
    }
  }
  return n;
}
