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
# Builds behind a TLS-inspecting proxy can pass its CA bundle as an optional
# BuildKit secret (`--secret id=build_ca,src=<bundle>`). It is mounted only for
# this step and never written to an image layer.
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then \
      export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca npm_config_cafile=/run/secrets/build_ca; \
    fi && \
    pnpm install --frozen-lockfile
# Keep source and compilation in one build layer. The mounted source excludes
# node_modules, secrets, output and test results via .dockerignore.
RUN --mount=type=bind,source=apps,target=/source/apps \
    --mount=type=bind,source=packages,target=/source/packages \
    --mount=type=bind,source=workers,target=/source/workers \
    cp -R /source/packages /source/apps /source/workers . && \
    pnpm --filter @ownvero-rank/web build && pnpm --filter @ownvero-rank/api bundle && \
    mkdir -p /runtime/apps/api /runtime/apps/web && \
    cp -R package.json pnpm-workspace.yaml workers /runtime/ && \
    cp -R apps/api/dist /runtime/apps/api/ && cp -R apps/web/dist /runtime/apps/web/

# The API ships as a self-contained esbuild bundle with no native modules, so
# the runtime uses the smaller Alpine base and drops the package-manager CLIs
# (npm, npx, corepack, yarn) that it never runs.
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build --chown=node:node /runtime/ ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# API by default; worker overrides CMD with ["node", "apps/api/dist/worker.mjs"]
CMD ["node", "apps/api/dist/server.mjs"]

FROM nginx:1.30-alpine AS web
# Take Alpine security updates published after the base image was built
# (V2.1: busybox 1.37.0-r32 for CVE-2026-140044, zlib 1.4-r0 for CVE-2026-4738).
# The optional build_ca secret is only for builds behind a TLS-inspecting proxy
# and is not left in the image.
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then \
      cat /etc/ssl/certs/ca-certificates.crt /run/secrets/build_ca > /tmp/build-ca.pem && \
      export SSL_CERT_FILE=/tmp/build-ca.pem; \
    fi && \
    apk upgrade --no-cache && rm -f /tmp/build-ca.pem
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
# Run the static server without root: drop the master's user switch, move the
# pid file somewhere writable and hand the cache directories to nginx.
RUN sed -i -e '/^user /d' -e 's#^pid .*#pid /tmp/nginx.pid;#' /etc/nginx/nginx.conf && \
    chown -R nginx:nginx /var/cache/nginx
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -Y off -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
