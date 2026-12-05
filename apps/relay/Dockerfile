# The relay for "The internet" mode, with the phone page it serves.
# Build from the repository root:  docker build -f apps/relay/Dockerfile -t pentecost-relay .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/relay ./apps/relay
COPY apps/listener ./apps/listener
RUN npm ci --workspace @pentecost/relay --workspace @pentecost/listener --workspace @pentecost/protocol --include-workspace-root
RUN npm run build -w @pentecost/listener

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0 LISTENER_DIST=/app/listener
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/relay ./apps/relay
COPY --from=build /app/apps/listener/dist ./listener
EXPOSE 8787
USER node
CMD ["node", "--import", "tsx", "apps/relay/src/index.ts"]
