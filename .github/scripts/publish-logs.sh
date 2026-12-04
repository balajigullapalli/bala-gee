#!/usr/bin/env bash
# Pushes logs/results to a separate branch so they can be read without a GitHub login.
# usage: publish-logs.sh BRANCH PATH...
set -u
BRANCH=$1; shift
D=$(mktemp -d)
for p in "$@"; do [ -e "$p" ] && cp -r "$p" "$D/" 2>/dev/null; done
echo "run=$GITHUB_RUN_NUMBER sha=$GITHUB_SHA status=${JOB_STATUS:-unknown} time=$(date -u)" > "$D/STATUS.txt"
cd "$D"
git init -q -b "$BRANCH"
git add -A
git -c user.name="ci" -c user.email="ci@users.noreply.github.com" commit -qm "results run $GITHUB_RUN_NUMBER ($JOB_STATUS)"
git push -q -f "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" "$BRANCH" || true
