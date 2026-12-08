FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3333

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.mjs ./
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts

RUN chown -R node:node /app
USER node

EXPOSE 3333
CMD ["node", "server.mjs"]
