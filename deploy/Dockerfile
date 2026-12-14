# GapYar in Docker (Linux container).
#
# What works in the container:
#   - the whole web app, RAG pipeline, users, backups, exports
#   - model access through an OpenAI-compatible provider (Ollama/vLLM/OpenAI/...)
#
# What does NOT work: the bundled local llama.cpp / whisper binaries are
# Windows .exe files. To run models locally on Linux, mount a Linux llama.cpp
# build into the container, or keep running GapYar natively on Windows.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    GAPYAR_HOST=0.0.0.0 \
    GAPYAR_PORT=18080 \
    GAPYAR_DATA_DIR=/app/data \
    GAPYAR_NO_BROWSER=1

COPY --from=deps /app/server/node_modules ./server/node_modules
COPY server ./server
COPY public ./public
COPY config.json ./config.json

RUN mkdir -p /app/data /app/models /app/exports \
    && useradd -m -u 10001 gapyar \
    && chown -R gapyar:gapyar /app/data /app/models /app/exports
USER gapyar

EXPOSE 18080
VOLUME ["/app/data", "/app/models", "/app/exports"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:18080/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
