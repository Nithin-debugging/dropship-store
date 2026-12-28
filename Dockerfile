FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/store.db
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
VOLUME /data
EXPOSE 3000
CMD ["node", "src/server.js"]
