# Base image
FROM node:24.22.3-alpine AS base
RUN apk add --no-cache libc6-compat openssl

# Install dependencies only when needed
FROM base AS deps
WORKDIR /app

# Install dependencies
COPY package.json package-lock.json* ./
# Copy prisma schema so we can generate the client during install
COPY prisma ./prisma/
RUN npm ci

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Generate Prisma Client and build the app
RUN npx prisma generate
RUN npm run build

# Production image, copy all the files and run nest
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

# Prisma is needed in the runtime image for migrations. Fixture generation and
# verification are development/CI tools and run from the full toolchain.
COPY package.json package-lock.json* ./
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/scripts/preflight-migrate.cjs ./scripts/preflight-migrate.cjs
RUN npm ci --omit=dev && npx prisma generate
COPY --from=builder /app/dist ./dist
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node

EXPOSE 3001

CMD ["npm", "run", "start:prod"]
