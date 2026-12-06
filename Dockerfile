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

# The seal key and the database live on a disk mounted at /data. A fresh
# disk belongs to root, so the start script hands it to the node user and
# then drops to that user.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/app/apps/demo/start.sh"]
