#!/bin/sh
set -e

echo "Generating Prisma client..."
npx prisma generate

echo "Applying database migrations..."
if ! node prisma/migrate.js; then
  echo "Database migration failed, so the server was not started. Nothing was dropped. See the error above." >&2
  exit 1
fi

echo "Ensuring default tribe channels (no Render Shell / seed required)..."
node -e "
require('dotenv').config();
const { ensureTribeChannelsIfNeeded } = require('./src/utils/ensureTribeChannels');
ensureTribeChannelsIfNeeded()
  .then((n) => { console.log('Tribe channels ready:', n); })
  .catch((e) => { console.warn('Tribe channel ensure skipped:', e.message); });
"

echo "Starting server..."
exec node server.js
