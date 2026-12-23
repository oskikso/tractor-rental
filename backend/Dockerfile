FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY backend/server.js backend/manage.js backend/calendar.js backend/telegram.js backend/schema.sql ./backend/
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "backend/server.js"]
