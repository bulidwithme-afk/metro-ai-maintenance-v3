# v3.0 生产化后端镜像（Node.js 22+，零必需第三方依赖）
FROM node:22-alpine

WORKDIR /app

# 可选依赖 pg 用于连接 PostgreSQL；无网络时可跳过（SQLite 模式仍可运行）
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund || echo "跳过可选依赖安装"

COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
