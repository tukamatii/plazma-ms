FROM node:24.22.3-alpine3.24

RUN apk add --no-cache chromium font-dejavu tini

ENV NODE_ENV=production \
    CHROMIUM_PATH=/usr/bin/chromium \
    DATA_DIR=/app/data

WORKDIR /app

COPY app/package.json app/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY app/ .

RUN mkdir -p /app/data && chown node:node /app/data
USER node

EXPOSE 3001

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
