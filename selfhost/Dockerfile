# 后端程式（NestJS + Node.js）
FROM node:22-slim AS build
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# 照片文件夹 /data 由 install.sh 设定给 1993 使用者
RUN groupadd -g 1993 app && useradd -u 1993 -g app -M app
USER app
CMD ["node", "dist/main.js"]
