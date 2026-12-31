FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# The install script only fetches GPU libraries. Keep the binaries for this platform alone.
RUN npm ci --ignore-scripts --omit=dev && npm cache clean --force \
 && cd node_modules/onnxruntime-node/bin/napi-v6 && keep="linux/$(node -p process.arch)" && test -d "$keep" \
 && find . -mindepth 2 -maxdepth 2 ! -path "./$keep" -exec rm -rf {} +
COPY --chown=node:node lib ./lib
COPY --chown=node:node models ./models
COPY --chown=node:node server.mjs ./
RUN install -d -m 700 -o node -g node /var/lib/previews
ENV PREVIEWS_STATE_DIR=/var/lib/previews
VOLUME ["/var/lib/previews"]
USER node
ENV HOST=0.0.0.0 PORT=48361 IRIS_TILES_HEADLESS=0
EXPOSE 48361
CMD ["node","server.mjs"]
