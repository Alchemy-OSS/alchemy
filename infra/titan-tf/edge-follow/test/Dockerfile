# Stand-in for alchemy-platform: the same commands, ports, user and folders, with a tiny server inside.
FROM python:3-alpine
ARG TAG
ENV TAG=$TAG
COPY server.py /server.py
RUN printf '#!/bin/sh\nexec python /server.py 3000\n' > /usr/local/bin/bun \
 && mkdir -p /app/apps/server/src /app/apps/web/node_modules/.bin /app/apps/fumadocs/node_modules/.bin /data \
 && echo API_STANDBY > /app/apps/server/src/index.ts \
 && printf '#!/bin/sh\nexec python /server.py "$3"\n' > /app/apps/web/node_modules/.bin/next \
 && cp /app/apps/web/node_modules/.bin/next /app/apps/fumadocs/node_modules/.bin/next \
 && chmod +x /usr/local/bin/bun /app/apps/*/node_modules/.bin/next
