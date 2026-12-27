FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./

FROM base AS build
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY prisma.config.ts tsconfig*.json ./
COPY prisma ./prisma
COPY src ./src
# Prisma loads its config for generate even though it does not connect.
RUN DATABASE_URL=postgresql://postgres/build npm run db:generate && npm run build

# The CLI and tsx seeds are only needed by the one-shot initialization job.
FROM build AS migrate
USER node
CMD ["sh", "-ec", "npx --no-install prisma migrate deploy && npm run db:seed"]

FROM build AS production-deps
# Remove the dev roots before pruning. Otherwise the optional peers of
# @prisma/client retain the Prisma CLI and TypeScript in the runtime image.
RUN npm pkg delete devDependencies \
    && npm prune --offline --ignore-scripts --omit=dev --omit=peer --no-audit --no-fund \
    && test ! -d node_modules/prisma && test ! -d node_modules/typescript

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
CMD ["npm", "start"]
