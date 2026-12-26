FROM node:24.24.0-bookworm-slim
WORKDIR /opt/zhijuan
COPY package.json package-lock.json ./
RUN npm ci --omit=optional --ignore-scripts --no-audit --no-fund && mkdir -p data && chown node:node data
COPY *.mjs ./
COPY public/ public/
COPY scoring/ scoring/
COPY evaluation/ evaluation/
COPY tools/admin.mjs tools/
USER node
CMD ["node","server.mjs"]
