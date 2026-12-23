FROM node:24-bookworm-slim AS build
WORKDIR /srv
COPY package.json package-lock.json ./
COPY web/package.json ./web/
COPY server/package.json ./server/
RUN npm ci --no-fund --no-audit
COPY web ./web
COPY server ./server
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /srv
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci --workspace @stockline/server --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /srv/server/dist ./server/dist
COPY --from=build /srv/server/migrations ./server/migrations
COPY --from=build /srv/web/dist ./web/dist
USER node
EXPOSE 3000
HEALTHCHECK --start-period=25s --interval=15s --timeout=6s --retries=4 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/api/ready').then(r=>process.exit(r.ok?0:1))"]
CMD ["sh","-c","node server/dist/manage.js bootstrap && exec node server/dist/main.js"]
