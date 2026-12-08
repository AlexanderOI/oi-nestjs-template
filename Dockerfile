# Production images (docker-compose.prod.yml):
#   release: bun with every dependency, runs scripts/release.sh (migrations + admin:create)
#   app:     Node LTS with production dependencies only, runs node dist/main.js

FROM oven/bun:1.3-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM deps AS build
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN bun run build

FROM oven/bun:1.3-slim AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# drizzle-kit is a dev dependency; admin:create imports src/schema.ts.
FROM deps AS release
COPY drizzle.config.ts ./
COPY drizzle ./drizzle
COPY scripts ./scripts
COPY src ./src
USER bun
CMD ["sh", "scripts/release.sh"]

FROM node:24-slim AS app
ENV NODE_ENV=production
WORKDIR /app
# package.json maps #/* to dist/*.js.
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
