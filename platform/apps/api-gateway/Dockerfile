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
COPY apps/api-gateway apps/api-gateway
RUN npm run build --workspace @smart-business/api-gateway && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /workspace/apps/api-gateway/package.json ./package.json
COPY --from=build /workspace/apps/api-gateway/dist ./dist
COPY --from=build /workspace/node_modules ./node_modules
EXPOSE 3000
CMD ["node", "dist/main.js"]
