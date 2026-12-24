# Nothing here is compiled for one kind of processor, so both images can share these steps.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/eval/package.json packages/eval/
RUN npm ci
COPY . .
RUN npm run build -w @encorr/web

FROM --platform=$BUILDPLATFORM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/eval/package.json packages/eval/
RUN npm ci --omit=dev -w @encorr/server

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5056 CONFIG_DIR=/config
WORKDIR /app
# npm is not needed to run Encorr, and removing it leaves less to attack.
# Fixes for the system packages often come out before the Node image is rebuilt.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* \
 && mkdir /config && chown node:node /config
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
COPY packages/shared packages/shared
COPY --from=build /app/apps/web/dist apps/web/dist
# Lets Unraid users take the template straight from the image.
COPY unraid unraid
USER node
VOLUME /config
EXPOSE 5056
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:5056/api/health || exit 1
CMD ["node", "apps/server/src/index.ts"]
