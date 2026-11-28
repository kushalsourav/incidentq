# IncidentIQ frontend (Next.js). Prepared for a demo deployment; NOT deployed.
FROM node:24-slim AS deps
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY frontend/ ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:24-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
RUN useradd --create-home --uid 10002 web
COPY --from=build --chown=web /app/.next ./.next
COPY --from=build --chown=web /app/node_modules ./node_modules
COPY --from=build --chown=web /app/package.json /app/next.config.ts ./
USER web
EXPOSE 3000
# INCIDENTIQ_API_URL (server-side only) points at the backend on the internal network.
CMD ["npx", "next", "start", "--port", "3000", "--hostname", "0.0.0.0"]
