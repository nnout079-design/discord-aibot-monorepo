BEGIN;

ALTER TABLE ops_ai_jobs ADD COLUMN observation_game text
  CHECK (observation_game ~ '^[a-z0-9_-]{1,64}$');

CREATE INDEX ops_ai_dispatch_outbox_pending
  ON ops_ai_intents (created_at, job_id)
  WHERE kind = 'dispatch' AND published_at IS NULL;

COMMIT;
