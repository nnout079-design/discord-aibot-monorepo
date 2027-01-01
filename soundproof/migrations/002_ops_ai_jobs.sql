BEGIN;

CREATE TABLE ops_ai_gateway (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  epoch integer NOT NULL DEFAULT 0,
  heartbeat_until timestamptz NOT NULL DEFAULT '-infinity',
  paused boolean NOT NULL DEFAULT true,
  interaction_floor timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO ops_ai_gateway DEFAULT VALUES;

CREATE TABLE ops_ai_scopes (
  guild_id text NOT NULL,
  channel_id text NOT NULL,
  match text NOT NULL CHECK (match ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  revision integer NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, channel_id, match)
);

CREATE TABLE ops_ai_jobs (
  id uuid PRIMARY KEY,
  application_id text NOT NULL,
  interaction_id text NOT NULL,
  guild_id text NOT NULL,
  channel_id text NOT NULL,
  match text NOT NULL,
  gateway_epoch integer NOT NULL,
  scope_revision integer NOT NULL,
  observation_id text,
  provider text NOT NULL CHECK (provider IN ('openai', 'claude')),
  model text NOT NULL CHECK (model <> ''),
  sharing_confirmed boolean NOT NULL CHECK (sharing_confirmed),
  authorization_confirmed boolean NOT NULL CHECK (authorization_confirmed),
  prompt_envelope bytea,
  fresh_until timestamptz NOT NULL,
  deadline timestamptz NOT NULL CHECK (deadline <= fresh_until),
  retain_until timestamptz NOT NULL CHECK (retain_until >= deadline),
  lease_version integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'running', 'completed', 'cancelled', 'expired', 'failed', 'outcome_unknown')),
  reason text,
  delivery_version integer NOT NULL DEFAULT 0,
  reply_envelope bytea,
  UNIQUE (application_id, interaction_id),
  FOREIGN KEY (guild_id, channel_id, match) REFERENCES ops_ai_scopes
);

CREATE UNIQUE INDEX ops_ai_one_active_plan
  ON ops_ai_jobs (guild_id, channel_id, match) WHERE state IN ('queued', 'running');
CREATE INDEX ops_ai_jobs_recovery ON ops_ai_jobs (deadline, id) WHERE state IN ('queued', 'running');

CREATE TABLE ops_ai_attempts (
  job_id uuid PRIMARY KEY REFERENCES ops_ai_jobs ON DELETE CASCADE,
  lease_version integer NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id text,
  input_tokens integer CHECK (input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  completed_at timestamptz
);

CREATE TABLE ops_ai_intents (
  job_id uuid NOT NULL REFERENCES ops_ai_jobs ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('dispatch', 'delivery')),
  version integer NOT NULL CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  PRIMARY KEY (job_id, kind, version)
);

COMMIT;
