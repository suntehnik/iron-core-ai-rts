# syntax=docker/dockerfile:1
# The whole game in one container: the server and the client it serves (README, «Docker и облако»).

# The output is plain JavaScript, so it is built once on the builder's own CPU for any target platform
FROM --platform=$BUILDPLATFORM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    DATABASE=/data/ironcore.db
# package.json says that main.js is an ES module; the server bundle needs no node_modules
COPY --from=build /src/package.json ./
COPY --from=build /src/dist ./dist
COPY --from=build /src/dist-server ./dist-server
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/api/health" || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "dist-server/main.js"]
