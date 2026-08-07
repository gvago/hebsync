FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
RUN mkdir -p /app/.cache && chown -R node:node /app
USER node
ENV PORT=7000 CACHE_DIR=/app/.cache
EXPOSE 7000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:7000/health || exit 1
CMD ["node", "src/server.js"]
