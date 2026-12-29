#!/bin/sh
# Prepare the data volume, then run the server as the unprivileged node user.
set -e
: "${DATA_DIR:=/data}"
mkdir -p "$DATA_DIR"
chown -R node:node "$DATA_DIR" 2>/dev/null || true
exec su-exec node "$@"
