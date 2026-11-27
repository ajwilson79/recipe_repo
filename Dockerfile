FROM node:24-bookworm-slim

# Chromium for Puppeteer fallback scraping
RUN apt-get update && apt-get install -y \
    chromium \
    fonts-noto \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

# Use the system Chromium instead of letting Puppeteer download its own
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    NODE_ENV=production

WORKDIR /app

# No dependency needs an install script here: better-sqlite3 ships prebuilt
# binaries (so no compiler is needed) and Chromium comes from the system
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY . .

LABEL net.unraid.docker.webui="http://[IP]:[PORT:3000]/" \
      net.unraid.docker.icon="https://raw.githubusercontent.com/ajwilson79/recipe_repo/main/icon.png"

EXPOSE 3000

CMD ["node", "server.js"]
