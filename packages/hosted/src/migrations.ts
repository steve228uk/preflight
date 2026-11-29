import type { SQL } from 'bun';
export async function migrateHosted(sql: SQL) {
  await sql.begin(async (tx: any) => {
    await tx`SELECT pg_advisory_xact_lock(716228419831::bigint)`;
    await tx.unsafe(`
      CREATE TABLE IF NOT EXISTS preflight_schema(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS preflight_reviews(
        id text PRIMARY KEY, owner_id text NOT NULL, repository_key text NOT NULL, branch text NOT NULL,
        status text NOT NULL DEFAULT 'open', revision integer NOT NULL DEFAULT 0,
        producer_id text NOT NULL, producer_generation integer NOT NULL DEFAULT 1,
        data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS preflight_active_review ON preflight_reviews(owner_id,repository_key,branch) WHERE status='open';
      CREATE TABLE IF NOT EXISTS preflight_snapshots(id text NOT NULL,review_id text NOT NULL REFERENCES preflight_reviews(id),content_hash text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(review_id,id));
      CREATE TABLE IF NOT EXISTS preflight_history(review_id text NOT NULL REFERENCES preflight_reviews(id),kind text NOT NULL,id text NOT NULL,data jsonb NOT NULL,PRIMARY KEY(review_id,kind,id));
      ALTER TABLE preflight_history ADD COLUMN IF NOT EXISTS created_operation_id text;
      ALTER TABLE preflight_history ADD COLUMN IF NOT EXISTS sequence bigserial;
      CREATE TABLE IF NOT EXISTS preflight_operations(owner_id text NOT NULL,id text NOT NULL,review_id text NOT NULL REFERENCES preflight_reviews(id),request_hash text NOT NULL,result jsonb NOT NULL,PRIMARY KEY(owner_id,id));
      CREATE TABLE IF NOT EXISTS preflight_publications(id text PRIMARY KEY,review_id text NOT NULL REFERENCES preflight_reviews(id),owner_id text NOT NULL,repository_key text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS preflight_forge_bindings(review_id text PRIMARY KEY REFERENCES preflight_reviews(id),owner_id text NOT NULL,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS preflight_events(id bigserial PRIMARY KEY,owner_id text NOT NULL,review_id text NOT NULL,type text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO preflight_schema(version) VALUES(1) ON CONFLICT DO NOTHING;
    `);
  });
}
