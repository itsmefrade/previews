FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node lib ./lib
COPY --chown=node:node server.mjs package.json ./
RUN install -d -m 700 -o node -g node /var/lib/previews
ENV PREVIEWS_STATE_DIR=/var/lib/previews
VOLUME ["/var/lib/previews"]
USER node
ENV HOST=0.0.0.0 PORT=48361 IRIS_TILES_HEADLESS=0
EXPOSE 48361
CMD ["node","server.mjs"]
