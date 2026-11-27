#!/bin/bash
set -e

REPO="awilson79/recipe-app"
IMAGE="$REPO:latest"

# A second tag per commit, so an earlier build can be restored
VERSION=$(git rev-parse --short HEAD)
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  VERSION="$VERSION-dirty"
fi

echo ""
echo "Building $IMAGE ($VERSION)..."
docker build -t "$IMAGE" -t "$REPO:$VERSION" \
  --build-arg APP_COMMIT="$VERSION" \
  --build-arg BUILD_DATE="$(date '+%Y-%m-%d %H:%M')" .

echo ""
echo "Pushing to Docker Hub..."
docker push "$IMAGE"
docker push "$REPO:$VERSION"

echo ""
echo "Done! In Unraid: Docker tab → recipe-app icon → Force Update"
echo ""
