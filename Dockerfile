# syntax=docker/dockerfile:1

# Stage 1: build the self-contained practice page from src/.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY scripts ./scripts
COPY src ./src
RUN npm run build

# Stage 2: zero-dependency Node server plus the built page.
FROM node:22-alpine
RUN apk add --no-cache su-exec
WORKDIR /app
ENV NODE_ENV=production PORT=8086 DATA_DIR=/data
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
COPY server ./server
COPY --from=build /app/dist ./dist
EXPOSE 8086
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8086/api/session || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server/server.mjs"]
