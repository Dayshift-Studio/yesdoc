#!/bin/sh
# Container start: make sure the data disk belongs to the node user, then
# run the server as that user.
set -e
home="${YESDOC_HOME:-/data}"
mkdir -p "$home"
if [ "$(id -u)" = "0" ]; then
  chown node:node "$home"
  chmod 700 "$home"
  exec setpriv --reuid=node --regid=node --init-groups node --no-warnings /app/apps/demo/server.ts
fi
exec node --no-warnings /app/apps/demo/server.ts
