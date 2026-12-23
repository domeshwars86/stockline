#!/bin/bash
set -euo pipefail
cd /srv
export APP_ORIGIN="${RENDER_EXTERNAL_URL:-${APP_ORIGIN:?Missing external URL}}"
export KAFKA_BROKERS=127.0.0.1:9092
export STOCKLINE_BROKER_ID="$(node -p 'crypto.randomBytes(16).toString("base64url")')"
work="$(mktemp -d)"
mkdir "$work"/{config,mounted,logs}
kafka=/opt/kafka/kafka.Kafka
# Pass only broker settings to Kafka. Never forward the database URL or login.
env -i PATH="$PATH" CLUSTER_ID="$STOCKLINE_BROKER_ID" \
  KAFKA_PROCESS_ROLES=broker,controller KAFKA_NODE_ID=1 \
  KAFKA_LISTENERS=PLAINTEXT://127.0.0.1:9092,CONTROLLER://127.0.0.1:9093 \
  KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://127.0.0.1:9092 \
  KAFKA_CONTROLLER_QUORUM_VOTERS=1@127.0.0.1:9093 \
  KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER KAFKA_INTER_BROKER_LISTENER_NAME=PLAINTEXT \
  KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT \
  KAFKA_LOG_DIRS="$work/data" KAFKA_LOG_RETENTION_HOURS=1 \
  KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1 KAFKA_OFFSETS_TOPIC_NUM_PARTITIONS=1 \
  KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1 KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1 \
  KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=100 KAFKA_AUTO_CREATE_TOPICS_ENABLE=false \
  KAFKA_NUM_IO_THREADS=2 KAFKA_NUM_NETWORK_THREADS=2 KAFKA_LOG_CLEANER_DEDUPE_BUFFER_SIZE=8388608 \
  "$kafka" setup --default-configs-dir /etc/kafka/docker \
    --mounted-configs-dir "$work/mounted" --final-configs-dir "$work/config"
env -i PATH="$PATH" "$kafka" start --config "$work/config/server.properties" \
  -Xmx160m "-Dkafka.logs.dir=$work/logs" "-Dlog4j2.configurationFile=file:$work/config/log4j2.yaml" &
broker=$!
app=''
shutdown() {
  if [[ -n "$app" ]]; then
    kill -TERM "$app" 2>/dev/null || true
    wait "$app" || true
  fi
  kill -TERM "$broker" 2>/dev/null || true
  wait "$broker" || true
}
trap shutdown EXIT
trap 'exit 0' TERM INT
for attempt in {1..60}; do
  kill -0 "$broker"
  if (echo >/dev/tcp/127.0.0.1/9092) 2>/dev/null; then break; fi
  sleep 1
done
node server/dist/manage.js bootstrap
node --max-old-space-size=112 server/dist/main.js &
app=$!
# If either process fails, Render should restart the entire instance.
wait -n "$app" "$broker" || true
exit 1
