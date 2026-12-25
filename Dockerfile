FROM node:22-slim

WORKDIR /app

ENV NODE_ENV=production \
    NODE_OPTIONS="--max-old-space-size=384"

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY . .

RUN mkdir -p /app/session && chown -R node:node /app

EXPOSE 3000

CMD ["sh", "-c", "mkdir -p \"${SESSION_PATH:-/app/session}\" && chown -R node:node \"${SESSION_PATH:-/app/session}\" && su -s /bin/sh node -c 'node server.js'"]
