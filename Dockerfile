# The demo host (apps/demo) as one small image. Node runs the TypeScript
# directly, so there is no build step: install the runtime packages and start.
FROM node:22-slim

ENV NODE_ENV=production \
    PORT=8080 \
    YESDOC_HOME=/data

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/schema/package.json packages/schema/
COPY packages/verify/package.json packages/verify/
COPY packages/yesdoc/package.json packages/yesdoc/
COPY apps/demo/package.json apps/demo/
COPY apps/cloud/package.json apps/cloud/
RUN npm ci --omit=dev && npm cache clean --force

COPY packages packages
COPY apps apps

# COPY preserves a private checkout's file modes. Keep the code owned by
# root, but let the node user read it after the start script drops privileges.
# A fresh data mount also needs to be writable by node.
RUN chgrp -R node package.json packages apps \
    && chmod -R g=rX package.json packages apps \
    && chmod ug+x apps/demo/start.sh \
    && mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/app/apps/demo/start.sh"]
