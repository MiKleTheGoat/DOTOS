FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY scripts/ scripts/
COPY worker/ worker/
COPY art/ art/
COPY drizzle/ drizzle/
RUN npm run build -- --local

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production DOTOS_PORT=4317 DOTOS_DATA_DIR=/data
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist/server/ ./dist/server/
COPY --from=build /app/dist/drizzle/ ./dist/drizzle/
COPY local/ ./local/
RUN mkdir /data && chown node:node /data && chmod 700 /data
USER node
EXPOSE 4317
CMD ["node","local/server.mjs","--docker"]
