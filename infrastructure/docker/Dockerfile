# Immagine unica per api e worker (monolite modulare, §19). Il comando sceglie il processo.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/balance/package.json packages/balance/
COPY packages/simulation/package.json packages/simulation/
COPY packages/database/package.json packages/database/
RUN pnpm install --frozen-lockfile

FROM deps AS source
COPY . .

FROM source AS web-build
RUN pnpm --filter @olive/web build

FROM source AS server
ENV NODE_ENV=production
USER node
CMD ["pnpm", "--filter", "@olive/api", "start"]

FROM nginx:1.27-alpine AS web
COPY infrastructure/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
