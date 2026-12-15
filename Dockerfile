ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json .npmrc prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci --no-audit --strict-allow-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit && rm -rf .next/cache

FROM ${NODE_IMAGE}
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 BIND_ADDRESS=0.0.0.0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app ./
RUN mkdir -p .data && chown -R node:node .data .next
USER node
EXPOSE 3000
CMD ["node", "--import", "tsx", "server/main.ts"]

