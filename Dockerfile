# ── Stage 1: build the client ───────────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app

# Install all workspace dependencies (lockfile keeps it reproducible)
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci

# Build the static client
COPY client ./client
RUN npm run build -w client

# ── Stage 2: runtime ────────────────────────────────────────────────────────
FROM node:24-alpine
WORKDIR /app

ENV NODE_ENV=production \
    PORT=5180

# Production-only dependencies (express + dotenv + client runtime)
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci --omit=dev && npm cache clean --force

# Server code + built client
COPY server ./server
COPY --from=build /app/client/dist ./client/dist

# Pre-create the data dir so mounted volumes inherit node ownership (a missing
# mount target would be created root-owned and the app couldn't write to it).
RUN mkdir -p /app/server/data && chown -R node:node /app
USER node
WORKDIR /app/server

EXPOSE 5180
VOLUME ["/app/server/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://localhost:5180/api/health || exit 1

CMD ["node", "index.js"]
