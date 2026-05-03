# Stage 1 — compile native modules (better-sqlite3 needs build tools)
FROM node:20-bookworm-slim AS builder

RUN apt-get update && apt-get install -y \
    python3 make g++ \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
RUN npm ci --omit=dev

# Stage 2 — runtime image (no build tools, just what's needed to run)
FROM node:20-bookworm-slim

# Chromium for Puppeteer fallback scraping
RUN apt-get update && apt-get install -y \
    chromium \
    fonts-noto \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    NODE_ENV=production

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY . .

LABEL net.unraid.docker.webui="http://[IP]:[PORT:3000]/" \
      net.unraid.docker.icon="https://raw.githubusercontent.com/ajwilson79/recipe_repo/main/icon.png"

EXPOSE 3000

CMD ["node", "server.js"]
