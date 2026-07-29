FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY src ./src
COPY public ./public
COPY schema.sql ./schema.sql
ENV PORT=3000
EXPOSE 3000
CMD ["node", "src/server.js"]
