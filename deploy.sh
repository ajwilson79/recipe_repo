#!/bin/bash
set -e

IMAGE="awilson79/recipe-app:latest"

echo ""
echo "Building $IMAGE..."
docker build -t $IMAGE .

echo ""
echo "Pushing to Docker Hub..."
docker push $IMAGE

echo ""
echo "Done! In Unraid: Docker tab → recipe-app icon → Force Update"
echo ""
