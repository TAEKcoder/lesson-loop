FROM node:22-bookworm-slim AS javascript
FROM python:3.13-slim-bookworm
COPY --from=javascript /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg libstdc++6 \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --disable-pip-version-check --no-cache-dir gunicorn==27.0.1 'yt-dlp[default]==2026.12.6' \
    && useradd --uid 10001 --create-home converter
WORKDIR /app/tools/hosted-mp3
COPY tools/hosted-mp3/service.py ./
COPY tools/youtube-mp3/helper.py /app/tools/youtube-mp3/helper.py
USER converter
ENV PORT=10000 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
CMD ["sh", "-c", "exec gunicorn --no-control-socket --bind 0.0.0.0:${PORT} --workers 1 --worker-class gthread --threads 4 --timeout 90 --graceful-timeout 15 'service:create_app()'"]
