#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

echo "Cleaning CareerPing build artifacts..."

rm -rf .turbo

rm -rf apps/web/.next

rm -rf apps/server/dist

rm -rf apps/workers/dist

for package in \
  database redis queues collectors matching \
  notifications shared logger config
do
  rm -rf "packages/$package/dist"
done

find apps packages \
  -type d -name node_modules -prune -o \
  -type f -name "*.tsbuildinfo" \
  -exec rm -f -- {} +

echo "CareerPing cleanup completed successfully."

