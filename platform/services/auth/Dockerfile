FROM node:24-alpine AS build
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY apps/api-gateway/package.json apps/api-gateway/package.json
COPY services/auth/package.json services/auth/package.json
COPY services/catalog/package.json services/catalog/package.json
COPY services/inventory/package.json services/inventory/package.json
COPY services/sales/package.json services/sales/package.json
RUN npm ci
COPY tsconfig.base.json ./
COPY services/auth services/auth
RUN npm run build --workspace @smart-business/auth-service && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /workspace/services/auth/package.json ./package.json
COPY --from=build /workspace/services/auth/dist ./dist
COPY --from=build /workspace/services/auth/migrations ./migrations
COPY --from=build /workspace/node_modules ./node_modules
EXPOSE 3004
CMD ["node", "dist/main.js"]
