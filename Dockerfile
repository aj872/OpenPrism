FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl fontconfig && rm -rf /var/lib/apt/lists/*
# Tectonic: self-contained TeX engine that downloads only the packages a document needs.
RUN curl -fsSL https://drop-sh.fullyjustified.net | sh && mv tectonic /usr/local/bin/
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV HOST=0.0.0.0 PORT=3210 OPENPRISM_DATA=/data
VOLUME /data
EXPOSE 3210
CMD ["npx", "tsx", "server/index.ts"]
