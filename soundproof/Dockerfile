FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY airhornbot/package.json ./airhornbot/package.json
COPY discord-aibot/package.json ./discord-aibot/package.json
COPY lastfm-client/package.json ./lastfm-client/package.json
COPY lastfm-companion/package.json ./lastfm-companion/package.json
COPY lkeff-listen/package.json ./lkeff-listen/package.json
COPY soundproof/package.json ./soundproof/package.json

RUN npm ci --workspace=soundproof --include-workspace-root --ignore-scripts --no-audit --fund=false

COPY soundproof/tsconfig.json ./soundproof/tsconfig.json
COPY soundproof/src ./soundproof/src
COPY soundproof/migrations ./soundproof/migrations

RUN npm run build --workspace=soundproof \
    && npm prune --omit=dev --workspace=soundproof --include-workspace-root

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV PORT=3000
ENV PROGRESS_DATA_PATH=/app/data/progress.json

WORKDIR /app

COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/soundproof/node_modules ./soundproof/node_modules
COPY --from=build --chown=node:node /app/soundproof/package.json ./soundproof/package.json
COPY --from=build --chown=node:node /app/soundproof/dist ./soundproof/dist
COPY --from=build --chown=node:node /app/soundproof/migrations ./soundproof/migrations

RUN mkdir -p /app/data && chown node:node /app/data

WORKDIR /app/soundproof
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
