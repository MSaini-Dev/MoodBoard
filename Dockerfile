FROM node:24-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --include=dev
COPY frontend/ ./
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/*.mjs backend/supabase-ca.crt ./
WORKDIR /app
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
COPY frontend/server.mjs ./frontend/server.mjs
COPY hosted.mjs ./
ENV NODE_ENV=production
ENV DATA_DIR=/tmp/moodboard
USER node
EXPOSE 10000
CMD ["node", "hosted.mjs"]
