# Deploy Stockline

## Render review deployment

The [Blueprint](../render.yaml) requests one Free Docker web service and one Free PostgreSQL 17 database in Singapore. The database accepts only private connections. Use a workspace with a free database slot and sufficient included hours, build minutes and bandwidth. Read [Render's free limits](https://render.com/docs/free) before applying. The app sleeps after 15 idle minutes. A first visit wakes it and can take a minute or more. Free PostgreSQL **expires after 30 days**. Export or migrate the ledger before then if needed. A workspace with a payment method can incur overages.

1. Run `npm ci` and `npm run setup` in a private clean checkout to generate a reviewer login. Keep the password and the generated `.env` private.
2. Create a Render Blueprint from the GitHub repo, select the correct branch and review both Free plans. Supply the generated base64 bcrypt value of `LOGIN_HASH` as a secret. Keep the password out of the Blueprint. Render injects the internal database connection and external HTTPS origin. Use the generated onrender.com hostname. Future code deploys are manual.
3. Check `/api/ready`, sign in and run nine events. Verify the same stock and allocations after a new startup. The CLI targets a local development broker. The public simulation button runs the producer in Render.

The [Render image](Render.Dockerfile) includes the official experimental Apache Kafka native broker for this demo. Both listeners bind only to loopback. The [launcher](render-start.sh) creates a new single-node cluster at each boot and supervises it with Node. Each broker gets a new identity so reused offsets cannot mask fresh events. PostgreSQL stores the ledger, sessions and run cursor. With this ephemeral broker the producer advances the cursor only after Kafka acknowledges the event and the consumer commits it to PostgreSQL. An interruption can replay a step with the same logical ID, which the consumer deduplicates. There is no external ingestion or continuous consumption while asleep. For a permanent installation use durable Kafka and PostgreSQL.

## Existing Docker host

Use a long-running Linux VM with Docker Compose, persistent disk and an approved DNS name. The supplied stack runs a single KRaft broker and PostgreSQL on a private Docker network, Express and the consumer in one Node container, and Caddy as the only public listener. Obtain approval for costs, account creation, DNS or firewall changes if required. Never publish a development database, login or private reference files.

## Eligibility

An existing Oracle Cloud Always Free Ampere A1 VM with sufficient free disk, CPU and memory is one candidate. Confirm the tenant's current entitlement and existing usage first. [Oracle’s resource limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) describe capacity constraints and idle reclamation. A free VM can be reclaimed, so maintain backups. [Oracle’s signup FAQ](https://www.oracle.com/cloud/free/faq/) explains payment verification. No new account or payment method is needed for an existing eligible host. The configuration is portable to other approved Docker VMs. Local verification covered Linux containers on amd64. Check image support on the target architecture before release.

Use an always-on host for a continuous external event feed.

## Release steps

1. Verify the target repository and branch. Review `git status --short` and `git ls-files`. Exclude `brief/`, `.env`, `.private/`, tool caches, screenshots and test traces. Check the remote history before a normal push. Never force-push over an existing project. On the existing host, use a clean checkout of the reviewed revision, with no local development data.
2. Verify that the approved hostname resolves to the host and only ports 80 and 443 are publicly available for the web app. Limit administrative access. In the checkout run the following with Node 24 and Docker Compose. Set `DOMAIN` to the actual approved hostname without scheme or path.

```sh
umask 077
npm ci
npm run setup
export DOMAIN='replace-with-approved-hostname'
docker compose -f compose.yaml -f deploy/https.yaml config --quiet
docker compose -f compose.yaml -f deploy/https.yaml up --build -d --wait
docker compose -f compose.yaml -f deploy/https.yaml ps
curl -fsS "https://$DOMAIN/api/health"
curl -fsS "https://$DOMAIN/api/ready"
curl --user reviewer "https://$DOMAIN/api/overview"
```

The reverse proxy requests TLS certificates and flushes server-sent events immediately. Its volumes persist across restarts. The compose override sets `APP_ORIGIN=https://$DOMAIN`, `TRUST_PROXY=1` and the secure cookie flag follows the origin. The app binds to loopback on the host. The broker and database host ports are also loopback only. Keep the Docker bridge and administrative access private. Persist `DOMAIN` in the host’s private environment for later restarts.

Generated values include `LOGIN_ID`, `LOGIN_HASH` and `DB_PASSWORD`. Retrieve the generated login from the host’s `.private/login.txt` via an authorized private session. Transfer the login to the reviewer separately through a secure channel. Do not post it to GitHub, logs or the README. Compose supplies internal `DATABASE_URL` and `KAFKA_BROKERS` automatically. To use managed dependencies, override these two variables with the provider endpoints, require verified PostgreSQL TLS, set `KAFKA_TLS=true`, `KAFKA_USERNAME` and `KAFKA_PASSWORD` for SASL/PLAIN over TLS, and set the provider’s replication factor in `KAFKA_REPLICAS`. Grant the app access to the topic and consumer group. Pre-provision `inventory-events` if the provider restricts topic creation. The bootstrap needs permission to list topics.

## External release gate

From a fresh external browser verify the certificate, sign-in, 401 for anonymous protected reads, live connection, a nine-event run, the last two allocations and a second independent session. Refresh, safely restart the app container, confirm the same records and test logout. Check the public GitHub link as the intended reviewer. Record verified frontend, API, health and repository links in the root README only after these checks.

For updates, back up PostgreSQL and broker data, retain secrets and reuse the existing named volumes. Roll back the app image only if it remains compatible with the applied schema. Monitor disk use, broker lag and readiness. A single VM has no failover. Do not delete volumes to resolve an unhealthy service.
