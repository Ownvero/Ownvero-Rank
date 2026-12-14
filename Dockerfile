# Compile the portable JS bundles once on the builder. Only the final
# Node and nginx images need to match the target CPU.
FROM --platform=$BUILDPLATFORM node:22-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS build
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/mcp/package.json apps/mcp/
COPY apps/web/package.json apps/web/
COPY packages/ai-visibility/package.json packages/ai-visibility/
COPY packages/content-execution/package.json packages/content-execution/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/intelligence/package.json packages/intelligence/
COPY packages/jobs/package.json packages/jobs/
COPY packages/search-infra/package.json packages/search-infra/
RUN pnpm install --frozen-lockfile
# Keep source and compilation in one build layer. The mounted source excludes
# node_modules, secrets, output and test results via .dockerignore.
RUN --mount=type=bind,source=apps,target=/source/apps \
    --mount=type=bind,source=packages,target=/source/packages \
    --mount=type=bind,source=workers,target=/source/workers \
    cp -R /source/packages /source/apps /source/workers . && \
    pnpm --filter @signal/web build && pnpm --filter @signal/api bundle && \
    mkdir -p /runtime/apps/api /runtime/apps/web && \
    cp -R package.json pnpm-workspace.yaml workers /runtime/ && \
    cp -R apps/api/dist /runtime/apps/api/ && cp -R apps/web/dist /runtime/apps/web/

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /runtime/ ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# API by default; worker overrides CMD with ["node", "apps/api/dist/worker.mjs"]
CMD ["node", "apps/api/dist/server.mjs"]

FROM nginx:1.27-alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -Y off -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
