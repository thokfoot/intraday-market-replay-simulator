# ---------- Build stage ----------
FROM node:20-alpine AS build

WORKDIR /app

# Backend deps + prisma generate
COPY backend/package.json backend/package-lock.json ./backend/
WORKDIR /app/backend
RUN npm ci --no-audit --no-fund
COPY backend/prisma ./prisma
RUN npx prisma generate
COPY backend ./
RUN npm run build

# Frontend build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
RUN npm run build

# ---------- Runtime stage ----------
FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY backend/prisma ./prisma
RUN npx prisma generate
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/frontend/dist ../frontend/dist

EXPOSE 4000
CMD ["sh", "-c", "npx prisma db push --skip-generate && node dist/index.js"]