FROM node:24-bookworm-slim AS build
WORKDIR /srv
COPY package.json package-lock.json ./
COPY web/package.json ./web/
COPY server/package.json ./server/
RUN npm ci --no-fund --no-audit
COPY web ./web
COPY server ./server
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# Only the Render demo uses an in-container, loopback-only Apache Kafka broker.
FROM apache/kafka-native:4.1.1 AS kafka
FROM node:24-bookworm-slim
WORKDIR /srv
COPY --from=kafka /opt/kafka/kafka.Kafka /opt/kafka/kafka.Kafka
COPY --from=kafka /etc/kafka/docker/ /etc/kafka/docker/
COPY --from=build /srv/node_modules ./node_modules
COPY --from=build /srv/server/package.json ./server/package.json
COPY --from=build /srv/server/dist ./server/dist
COPY --from=build /srv/server/migrations ./server/migrations
COPY --from=build /srv/web/dist ./web/dist
COPY deploy/render-start.sh ./render-start.sh
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000 TRUST_PROXY=1
USER node
EXPOSE 10000
CMD ["bash","render-start.sh"]
