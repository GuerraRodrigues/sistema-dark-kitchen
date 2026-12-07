FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3333

COPY package.json ./
COPY server.mjs ./
COPY src ./src

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 3333
CMD ["node", "server.mjs"]
