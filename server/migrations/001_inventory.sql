CREATE TABLE runs (
  id uuid PRIMARY KEY,
  number serial UNIQUE,
  suffix text UNIQUE NOT NULL,
  started timestamptz NOT NULL DEFAULT clock_timestamp(),
  published integer NOT NULL DEFAULT 0 CHECK (published BETWEEN 0 AND 9),
  failed integer NOT NULL DEFAULT 0 CHECK (failed BETWEEN 0 AND 9-published),
  delay_ms int NOT NULL DEFAULT 1000
);
CREATE TABLE events (
  id bigserial PRIMARY KEY,
  topic text NOT NULL,
  partition_id integer NOT NULL CHECK (partition_id >= 0),
  broker_offset bigint NOT NULL CHECK (broker_offset >= 0),
  logical_id varchar(128) UNIQUE,
  fingerprint text NOT NULL,
  run_id uuid REFERENCES runs(id),
  product_id varchar(64),
  kind text CHECK (kind IN ('purchase','sale')),
  quantity int CHECK (quantity BETWEEN 1 AND 1000000),
  occurred timestamptz,
  ingested timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome text NOT NULL CHECK (outcome IN ('applied','rejected','replay')),
  reason text,
  original bigint REFERENCES events(id),
  UNIQUE(topic,partition_id,broker_offset),
  CHECK (outcome <> 'applied' OR
    (product_id IS NOT NULL AND quantity IS NOT NULL AND occurred IS NOT NULL AND kind IS NOT NULL))
);
CREATE INDEX events_time ON events ((coalesce(occurred,ingested)) DESC,id DESC);
CREATE INDEX events_product ON events (product_id,occurred DESC,id DESC);
CREATE INDEX events_run ON events (run_id,id);
CREATE TABLE products (
  id varchar(64) PRIMARY KEY,
  last_applied timestamptz NOT NULL
);
CREATE TABLE inventory_batches (
  id bigint PRIMARY KEY REFERENCES events(id),
  product_id varchar(64) NOT NULL REFERENCES products(id),
  original integer NOT NULL CHECK (original BETWEEN 1 AND 1000000),
  remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND original),
  unit_cost bigint NOT NULL CHECK (unit_cost BETWEEN 1 AND 99999999999),
  purchased timestamptz NOT NULL
);
CREATE INDEX open_batches ON inventory_batches (product_id,purchased,id) WHERE remaining>0;
CREATE FUNCTION guard_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (new.id, new.product_id, new.original, new.unit_cost, new.purchased)
     IS DISTINCT FROM (old.id, old.product_id, old.original, old.unit_cost, old.purchased)
     OR new.remaining > old.remaining THEN
    RAISE EXCEPTION 'Immutable batch fields';
  END IF;
  RETURN new;
END $$;
CREATE TRIGGER batch_guard BEFORE UPDATE ON inventory_batches FOR EACH ROW EXECUTE FUNCTION guard_batch();
CREATE TABLE sales (
  id bigint PRIMARY KEY REFERENCES events(id),
  product_id varchar(64) NOT NULL REFERENCES products(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  cost bigint NOT NULL CHECK (cost BETWEEN 1 AND 99999999999000000)
);
CREATE INDEX sales_product ON sales(product_id,id);
CREATE TABLE sale_allocations (
  sale_id bigint NOT NULL REFERENCES sales(id),
  batch_id bigint NOT NULL REFERENCES inventory_batches(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  unit_cost bigint NOT NULL CHECK (unit_cost BETWEEN 1 AND 99999999999),
  cost bigint GENERATED ALWAYS AS (quantity * unit_cost) STORED,
  PRIMARY KEY(sale_id,batch_id)
);
CREATE INDEX allocation_batch ON sale_allocations(batch_id);
CREATE TABLE sessions (
  digest text PRIMARY KEY,
  expires timestamptz NOT NULL
);
