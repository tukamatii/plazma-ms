FROM node:24.22.3-alpine3.24 AS deps

WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci --omit=dev

FROM node:24.22.3-alpine3.24

# npm, npx, corepack и yarn в рантайме не нужны, а их зависимости тянут CVE
RUN apk add --no-cache tini \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production \
    DATA_DIR=/app/data

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY app/ .

RUN mkdir -p /app/data && chown node:node /app/data
USER node

EXPOSE 3001

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
