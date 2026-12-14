#!/usr/bin/env bash
# Build an isolated, credential-free copy using the existing local dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p scratch
smoke=$(mktemp -d "$PWD/scratch/poker-build.XXXXXXXX")
trap 'rm -rf "$smoke"' EXIT
git ls-files -z -- app components lib public scripts package.json pnpm-lock.yaml tsconfig.json next.config.ts proxy.ts postcss.config.mjs |
  tar --null -T - -cf - | tar -xf - -C "$smoke"
(
  cd "$smoke"
  env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" NEXT_TELEMETRY_DISABLED=1 TOURNAMENT_GAMES=1 \
    NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54993 NEXT_PUBLIC_SUPABASE_ANON_KEY=local-anon \
    SUPABASE_SERVICE_ROLE_KEY=local-service ADMIN_EMAIL=local@test.invalid SESSION_SECRET=only-test-local-session \
    ../../node_modules/.bin/next build
)
node scripts/test-game-desk.mjs "$smoke"
if [[ "${1:-}" == "--integration" ]]; then
  scripts/test-games-db.sh "$smoke"
fi
