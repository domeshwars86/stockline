-- A newly formatted broker starts offsets at zero. Existing persistent brokers
-- retain the original empty namespace and all their previous checkpoints.
ALTER TABLE events
  ADD COLUMN broker_id text NOT NULL DEFAULT '',
  DROP CONSTRAINT events_topic_partition_id_broker_offset_key,
  ADD UNIQUE (broker_id, topic, partition_id, broker_offset);
