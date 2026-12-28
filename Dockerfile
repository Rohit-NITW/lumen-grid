FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY backend/package.json backend/package.json
RUN npm ci
COPY stage2/Backend/package.json stage2/Backend/package-lock.json ./stage2/Backend/
RUN npm ci --omit=dev --prefix stage2/Backend
COPY stage2/Backend ./stage2/Backend
COPY frontend ./frontend
COPY backend ./backend
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package*.json ./
COPY --from=build --chown=node:node /app/backend ./backend
COPY --from=build --chown=node:node /app/frontend ./frontend
COPY --from=build --chown=node:node /app/scripts/start.mjs ./scripts/start.mjs
COPY --from=build --chown=node:node /app/stage2/Backend ./stage2/Backend
RUN mkdir -p /var/data && chown node:node /var/data
USER node
EXPOSE 4000
CMD ["node", "scripts/start.mjs"]
