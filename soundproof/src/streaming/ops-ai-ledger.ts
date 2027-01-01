import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export interface OpsScope { guildId: string; channelId: string; match: string }
export type OpsInvalidation = "cancelled" | "report_changed" | "observation_changed" | "readiness_changed";
export interface OpsJobInput {
  scope: OpsScope;
  applicationId: string;
  interactionId: string;
  gatewayEpoch: number;
  scopeRevision: number;
  observationId?: string;
  observationGame?: string;
  provider: "openai" | "claude";
  model: string;
  sharingConfirmed: boolean;
  authorizationConfirmed: boolean;
  promptEnvelope: Buffer;
  freshUntil: Date;
  deadline: Date;
}

export type JobState = "queued" | "running" | "completed" | "cancelled" | "expired" | "failed" | "outcome_unknown";
type TerminalState = Exclude<JobState, "queued" | "running">;
export interface JobLease { id: string; version: number }
export interface ClaimedJob {
  lease: JobLease;
  provider: OpsJobInput["provider"];
  model: string;
  promptEnvelope: Buffer;
  deadline: Date;
}
export interface ProviderEvidence { requestId?: string; input?: number; output?: number }
interface Gateway { epoch: number; paused: boolean; heartbeat_until: Date }
interface JobRow {
  id: string;
  guild_id: string;
  channel_id: string;
  match: string;
  gateway_epoch: number;
  scope_revision: number;
  sharing_confirmed: boolean;
  authorization_confirmed: boolean;
  provider: OpsJobInput["provider"];
  model: string;
  prompt_envelope: Buffer;
  deadline: Date;
  fresh_until: Date;
  lease_version: number;
  lease_until: Date | null;
  state: JobState;
  marked: boolean;
}
interface LockedJob { job: JobRow; gateway: Gateway; revision: number; now: Date; clockReadStarted: number }

const interactionWindowMs = 15 * 60_000;
const discordEpochMs = 1420070400000n;

function scopeValues(scope: OpsScope): [string, string, string] {
  const match = scope.match.toLowerCase();
  if (!scope.guildId || !scope.channelId || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(match)) throw new Error("Invalid ops scope.");
  return [scope.guildId, scope.channelId, match];
}

function interactionTime(id: string): Date {
  if (!/^[1-9][0-9]{0,19}$/.test(id) || BigInt(id) >= 2n ** 64n) throw new Error("Invalid Discord interaction ID.");
  return new Date(Number((BigInt(id) >> 22n) + discordEpochMs));
}

function stillCurrent({ job, gateway, revision, now }: LockedJob): boolean {
  return !gateway.paused && gateway.heartbeat_until > now && job.gateway_epoch === gateway.epoch
    && job.scope_revision === revision && job.sharing_confirmed && job.authorization_confirmed
    && job.deadline > now && job.fresh_until > now;
}

function holdsLease({ job, now }: LockedJob, lease: JobLease): boolean {
  return job.state === "running" && job.lease_version === lease.version && !!job.lease_until && job.lease_until > now;
}

export class OpsAiLedger {
  constructor(private readonly pool: Pick<Pool, "connect">) {}

  private async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await run(client);
      await client.query("COMMIT");
      client.release();
      return value;
    } catch (error) {
      // A COMMIT failure can mean the database committed and the acknowledgement was lost.
      // Discard the connection and propagate the error. No caller gets the transaction value.
      client.release(true);
      throw error;
    }
  }

  private async gateway(client: PoolClient): Promise<Gateway> {
    const result = await client.query<Gateway>("SELECT epoch, paused, heartbeat_until FROM ops_ai_gateway FOR SHARE");
    return result.rows[0];
  }

  private async now(client: PoolClient): Promise<Date> {
    return (await client.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now;
  }

  private async scopeRevision(client: PoolClient, values: [string, string, string]): Promise<number> {
    await client.query("INSERT INTO ops_ai_scopes (guild_id, channel_id, match) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", values);
    const row = await client.query<{ revision: number }>(
      "SELECT revision FROM ops_ai_scopes WHERE (guild_id, channel_id, match)=($1,$2,$3) FOR UPDATE", values);
    return row.rows[0].revision;
  }

  private async lockJob(client: PoolClient, id: string): Promise<LockedJob | undefined> {
    const gateway = await this.gateway(client);
    const identity = (await client.query<JobRow>("SELECT guild_id, channel_id, match FROM ops_ai_jobs WHERE id=$1", [id])).rows[0];
    if (!identity) return;
    const revision = await this.scopeRevision(client, [identity.guild_id, identity.channel_id, identity.match]);
    const job = (await client.query<JobRow>(
      `SELECT j.*, EXISTS (SELECT 1 FROM ops_ai_attempts a WHERE a.job_id=j.id) AS marked
       FROM ops_ai_jobs j WHERE j.id=$1 FOR UPDATE`, [id])).rows[0];
    if (job) {
      const clockReadStarted = performance.now();
      return { job, gateway, revision, now: await this.now(client), clockReadStarted };
    }
  }

  private async terminal(client: PoolClient, id: string, state: TerminalState, reason: string, reply?: Buffer): Promise<void> {
    await client.query(
      `WITH updated AS (
         UPDATE ops_ai_jobs SET state=$2, reason=$3, reply_envelope=$4, prompt_envelope=NULL,
           delivery_version=delivery_version+1 WHERE id=$1 RETURNING id, delivery_version
       ) INSERT INTO ops_ai_intents (job_id, kind, version) SELECT id, 'delivery', delivery_version FROM updated`,
      [id, state, reason, reply ?? null]);
  }

  private async withdrawPreviousEpoch(client: PoolClient, reason: string): Promise<void> {
    await client.query(
      `WITH changed AS (
         UPDATE ops_ai_jobs j SET state='cancelled', reason=$1, prompt_envelope=NULL, reply_envelope=NULL,
           delivery_version=delivery_version+1
         WHERE state IN ('queued','running') OR (
           state='completed' AND EXISTS (SELECT 1 FROM ops_ai_intents i
             WHERE i.job_id=j.id AND i.kind='delivery' AND i.version=j.delivery_version AND i.published_at IS NULL))
         RETURNING id, delivery_version
       ) INSERT INTO ops_ai_intents (job_id, kind, version) SELECT id, 'delivery', delivery_version FROM changed`, [reason]);
  }

  async pauseAfterRestore(): Promise<void> {
    await this.transaction(async client => {
      await client.query(`UPDATE ops_ai_gateway SET paused=true, interaction_floor=clock_timestamp(),
        heartbeat_until='-infinity'`);
      await this.withdrawPreviousEpoch(client, "database_restore");
    });
  }

  async startGateway(heartbeatMs: number): Promise<number> {
    return this.transaction(async client => {
      const row = await client.query<{ epoch: number }>(`UPDATE ops_ai_gateway
        SET epoch=epoch+1, paused=false, heartbeat_until=clock_timestamp()+$1*interval '1 millisecond' RETURNING epoch`, [heartbeatMs]);
      await this.withdrawPreviousEpoch(client, "gateway_restarted");
      return row.rows[0].epoch;
    });
  }

  async heartbeat(epoch: number, heartbeatMs: number): Promise<boolean> {
    return this.transaction(async client => {
      const row = await client.query(`UPDATE ops_ai_gateway
        SET heartbeat_until=clock_timestamp()+$2*interval '1 millisecond'
        WHERE epoch=$1 AND NOT paused AND heartbeat_until>clock_timestamp()`, [epoch, heartbeatMs]);
      return row.rowCount === 1;
    });
  }

  async accept(input: OpsJobInput): Promise<{ id: string; duplicate: boolean }> {
    if (!input.authorizationConfirmed || !input.sharingConfirmed || !input.promptEnvelope.length) {
      throw new Error("Ops authorization, consent and encrypted prompt are required.");
    }
    const createdAt = interactionTime(input.interactionId);
    const values = scopeValues(input.scope);
    return this.transaction(async client => {
      const gateway = await this.gateway(client);
      const revision = await this.scopeRevision(client, values);
      const now = await this.now(client);
      const expiry = new Date(createdAt.getTime() + interactionWindowMs);
      const floor = (await client.query<{ eligible: boolean }>(
        "SELECT $1::timestamptz > interaction_floor AS eligible FROM ops_ai_gateway", [createdAt])).rows[0];
      if (!floor.eligible || createdAt > now || expiry <= now) throw new Error("Ops interaction expired or invalid.");
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM ops_ai_jobs WHERE (application_id, interaction_id)=($1,$2)", [input.applicationId, input.interactionId]);
      if (existing.rows[0]) return { id: existing.rows[0].id, duplicate: true };
      const deadline = new Date(Math.min(input.deadline.getTime(), input.freshUntil.getTime(), expiry.getTime(), now.getTime() + 15_000));
      if (gateway.paused || gateway.epoch !== input.gatewayEpoch || gateway.heartbeat_until <= now
        || revision !== input.scopeRevision || !(deadline > now)) throw new Error("Ops context is unavailable or stale.");
      const id = randomUUID();
      const inserted = await client.query(
        `INSERT INTO ops_ai_jobs (id, guild_id, channel_id, match, application_id, interaction_id,
            gateway_epoch, scope_revision, observation_id, provider, model, sharing_confirmed,
            authorization_confirmed, prompt_envelope, fresh_until, deadline, retain_until, observation_game)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,true,$12,$13,$14,$15,$16)
          ON CONFLICT (application_id, interaction_id) DO NOTHING`,
        [id, ...values, input.applicationId, input.interactionId, input.gatewayEpoch, revision, input.observationId ?? null,
          input.provider, input.model, input.promptEnvelope, input.freshUntil, deadline, expiry, input.observationGame ?? null]);
      if (!inserted.rowCount) {
        const duplicate = await client.query<{ id: string }>(
          "SELECT id FROM ops_ai_jobs WHERE (application_id, interaction_id)=($1,$2)", [input.applicationId, input.interactionId]);
        return { id: duplicate.rows[0].id, duplicate: true };
      }
      await client.query("INSERT INTO ops_ai_intents (job_id, kind, version) VALUES ($1,'dispatch',0)", [id]);
      return { id, duplicate: false };
    });
  }

  async readScope(scope: OpsScope, epoch: number): Promise<{ revision: number; state?: JobState; unknownAttempt: boolean }> {
    return this.transaction(async client => {
      const gateway = await this.gateway(client);
      const values = scopeValues(scope);
      const revision = await this.scopeRevision(client, values);
      if (gateway.paused || gateway.epoch !== epoch || gateway.heartbeat_until <= await this.now(client)) {
        throw new Error("Ops gateway is unavailable.");
      }
      const { rows } = await client.query<{ state: JobState; unknown_attempt: boolean }>(
        `SELECT j.state, (a.job_id IS NOT NULL AND a.completed_at IS NULL AND j.state NOT IN ('queued','running')) AS unknown_attempt
         FROM ops_ai_jobs j LEFT JOIN ops_ai_attempts a ON a.job_id=j.id
         WHERE (guild_id, channel_id, match)=($1,$2,$3)
         ORDER BY length(interaction_id) DESC, interaction_id DESC LIMIT 1`, values);
      return { revision, state: rows[0]?.state, unknownAttempt: rows[0]?.unknown_attempt ?? false };
    });
  }

  async invalidate(scope: OpsScope, epoch: number, reason: OpsInvalidation): Promise<number> {
    return (await this.invalidateContext(scope, epoch, reason)).revision;
  }

  async invalidateContext(scope: OpsScope, epoch: number, reason: OpsInvalidation, game?: string): Promise<{ revision: number; jobs: string[] }> {
    const values = scopeValues(scope);
    return this.transaction(async client => {
      const gateway = await this.gateway(client);
      const revision = await this.scopeRevision(client, values);
      if (gateway.paused || gateway.epoch !== epoch || gateway.heartbeat_until <= await this.now(client)) {
        throw new Error("Ops gateway is unavailable.");
      }
      if (game === undefined) {
        await client.query("UPDATE ops_ai_scopes SET revision=revision+1 WHERE (guild_id, channel_id, match)=($1,$2,$3)", values);
      }
      const affected = await client.query<{ id: string }>(
        `SELECT j.id FROM ops_ai_jobs j WHERE (guild_id, channel_id, match)=($1,$2,$3)
          AND ($4::text IS NULL OR observation_game=$4)
          AND (state IN ('queued','running') OR (state='completed' AND EXISTS (
            SELECT 1 FROM ops_ai_intents i WHERE i.job_id=j.id AND i.kind='delivery'
              AND i.version=j.delivery_version AND i.published_at IS NULL))) FOR UPDATE`, [...values, game?.toLowerCase() ?? null]);
      for (const job of affected.rows) await this.terminal(client, job.id, "cancelled", reason);
      return { revision: game === undefined ? revision + 1 : revision, jobs: affected.rows.map(job => job.id) };
    });
  }

  async pendingDispatch(limit: number): Promise<string[]> {
    return this.transaction(async client => {
      const { rows } = await client.query<{ job_id: string }>(`SELECT i.job_id FROM ops_ai_intents i
        JOIN ops_ai_jobs j ON j.id=i.job_id WHERE i.kind='dispatch' AND i.published_at IS NULL
        AND j.state IN ('queued','running') ORDER BY i.created_at, i.job_id LIMIT $1`, [limit]);
      return rows.map(row => row.job_id);
    });
  }

  async findInteraction(scope: OpsScope, applicationId: string, interactionId: string): Promise<string | undefined> {
    const created = interactionTime(interactionId);
    const expires = new Date(created.getTime() + interactionWindowMs);
    return this.transaction(async client => {
      const { rows } = await client.query<{ id: string }>(`SELECT j.id FROM ops_ai_jobs j CROSS JOIN ops_ai_gateway g
        WHERE (guild_id, channel_id, match)=($1,$2,$3) AND application_id=$4 AND interaction_id=$5
        AND $6::timestamptz > g.interaction_floor AND $7::timestamptz > clock_timestamp()`,
        [...scopeValues(scope), applicationId, interactionId, created, expires]);
      return rows[0]?.id;
    });
  }

  async markDispatchPublished(id: string): Promise<void> {
    await this.transaction(async client => {
      await client.query(`UPDATE ops_ai_intents SET published_at=clock_timestamp()
        WHERE job_id=$1 AND kind='dispatch' AND version=0 AND published_at IS NULL`, [id]);
    });
  }

  async recoveryCandidates(limit: number): Promise<string[]> {
    return this.transaction(async client => {
      const { rows } = await client.query<{ id: string }>(`SELECT id FROM ops_ai_jobs
        WHERE state='queued' OR (state='running' AND lease_until <= clock_timestamp())
        ORDER BY deadline, id LIMIT $1`, [limit]);
      return rows.map(row => row.id);
    });
  }

  async dispatchHandled(id: string): Promise<boolean> {
    return this.transaction(async client => {
      const { rows } = await client.query<{ state: JobState }>("SELECT state FROM ops_ai_jobs WHERE id=$1", [id]);
      return !rows[0] || !["queued", "running"].includes(rows[0].state);
    });
  }

  async claim(id: string, leaseMs: number): Promise<ClaimedJob | undefined> {
    return this.transaction(async client => {
      const row = await this.lockJob(client, id);
      if (!row || (row.job.state !== "queued" && row.job.state !== "running")) return;
      const { job, now } = row;
      if (job.marked) {
        if (!job.lease_until || job.lease_until <= now) await this.terminal(client, id, "outcome_unknown", "attempt_abandoned");
        return;
      }
      if (!stillCurrent(row)) {
        await this.terminal(client, id, "expired", "context_expired");
        return;
      }
      if (job.lease_until && job.lease_until > now) return;
      const lease = await client.query<{ lease_version: number }>(
        `UPDATE ops_ai_jobs SET state='running', lease_version=lease_version+1,
         lease_until=LEAST(deadline, clock_timestamp()+$2*interval '1 millisecond') WHERE id=$1 RETURNING lease_version`, [id, leaseMs]);
      return { lease: { id, version: lease.rows[0].lease_version }, provider: job.provider, model: job.model,
        promptEnvelope: job.prompt_envelope, deadline: job.deadline };
    });
  }

  async renew(lease: JobLease, leaseMs: number): Promise<boolean> {
    return this.transaction(async client => {
      const row = await this.lockJob(client, lease.id);
      if (!row || !holdsLease(row, lease) || !stillCurrent(row)) return false;
      await client.query(`UPDATE ops_ai_jobs SET lease_until=LEAST(deadline, clock_timestamp()+$2*interval '1 millisecond')
        WHERE id=$1`, [lease.id, leaseMs]);
      return true;
    });
  }

  async dispatchPermit(lease: JobLease): Promise<(() => void) | undefined> {
    const usableBefore = await this.transaction(async client => {
      const row = await this.lockJob(client, lease.id);
      if (!row || !row.job.lease_until || !holdsLease(row, lease) || !stillCurrent(row) || row.job.marked) return;
      const inserted = await client.query(`INSERT INTO ops_ai_attempts (job_id, lease_version) VALUES ($1,$2)
        ON CONFLICT DO NOTHING`, [lease.id, lease.version]);
      if (inserted.rowCount !== 1) return;
      return row.clockReadStarted + Math.min(row.job.lease_until.getTime(), row.job.deadline.getTime(),
        row.gateway.heartbeat_until.getTime()) - row.now.getTime();
    });
    if (usableBefore === undefined) return;
    let used = false;
    return () => {
      if (used) throw new Error("Ops dispatch permit already consumed.");
      used = true;
      if (performance.now() >= usableBefore) throw new Error("Ops dispatch permit expired before use.");
    };
  }

  async pruneExpired(): Promise<number> {
    return this.transaction(async client => {
      const deleted = await client.query(`WITH expired AS (
        SELECT id FROM ops_ai_jobs WHERE retain_until <= clock_timestamp()
          AND state NOT IN ('queued','running') ORDER BY retain_until LIMIT 100 FOR UPDATE SKIP LOCKED
      ) DELETE FROM ops_ai_jobs j USING expired WHERE j.id=expired.id`);
      return deleted.rowCount ?? 0;
    });
  }

  async checkpoint(lease: JobLease, draftEnvelope: Buffer): Promise<boolean> {
    return this.transaction(async client => {
      const row = await this.lockJob(client, lease.id);
      if (!row || !holdsLease(row, lease) || !stillCurrent(row) || !row.job.marked) return false;
      await client.query(
        `WITH updated AS (
           UPDATE ops_ai_jobs SET reply_envelope=$2, delivery_version=delivery_version+1 WHERE id=$1 RETURNING id, delivery_version
         ) INSERT INTO ops_ai_intents (job_id, kind, version) SELECT id, 'delivery', delivery_version FROM updated`,
        [lease.id, draftEnvelope]);
      return true;
    });
  }

  async finish(lease: JobLease, result: Buffer, evidence: ProviderEvidence): Promise<boolean> {
    return this.transaction(async client => {
      const row = await this.lockJob(client, lease.id);
      if (!row || !holdsLease(row, lease) || !stillCurrent(row) || !row.job.marked) return false;
      await client.query(`UPDATE ops_ai_attempts SET request_id=$3, input_tokens=$4, output_tokens=$5, completed_at=clock_timestamp()
        WHERE job_id=$1 AND lease_version=$2`, [lease.id, lease.version, evidence.requestId, evidence.input, evidence.output]);
      await this.terminal(client, lease.id, "completed", "provider_completed", result);
      return true;
    });
  }

  async recordRequestId(lease: JobLease, requestId: string): Promise<void> {
    await this.transaction(async client => {
      await client.query(`UPDATE ops_ai_attempts SET request_id=$3
        WHERE job_id=$1 AND lease_version=$2 AND request_id IS NULL`, [lease.id, lease.version, requestId]);
    });
  }

  async stop(lease: JobLease, evidence: ProviderEvidence, preflightFailed: boolean): Promise<void> {
    await this.transaction(async client => {
      const row = await this.lockJob(client, lease.id);
      if (!row || row.job.lease_version !== lease.version) return;
      if (row.job.marked && row.job.state !== "completed") {
        await client.query(`UPDATE ops_ai_attempts SET request_id=COALESCE($3,request_id),
          input_tokens=COALESCE($4,input_tokens), output_tokens=COALESCE($5,output_tokens)
          WHERE job_id=$1 AND lease_version=$2`, [lease.id, lease.version, evidence.requestId, evidence.input, evidence.output]);
      }
      if (row.job.state !== "running") return;
      if (row.job.marked) await this.terminal(client, lease.id, "outcome_unknown", "provider_result_missing");
      else if (!stillCurrent(row)) await this.terminal(client, lease.id, "expired", "context_expired");
      else if (preflightFailed && holdsLease(row, lease)) await this.terminal(client, lease.id, "failed", "provider_preflight_failed");
    });
  }
}
