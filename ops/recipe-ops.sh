#!/bin/bash
# Restricted maintenance commands for the recipe-app container on Unraid.
#
# Install at /boot/config/scripts/recipe-ops.sh and tie an SSH key to it in
# root's authorized_keys:
#
#   command="bash /boot/config/scripts/recipe-ops.sh",restrict ssh-ed25519 AAAA... claude-unraid
#
# A key set up that way can only run the actions listed at the bottom.
# Nothing sent by the client is ever evaluated or passed on to another command.
# Never print the container's environment: it holds API keys.

set -euo pipefail

CONTAINER="recipe-app"
UPDATE_SCRIPT="/usr/local/emhttp/plugins/dynamix.docker.manager/scripts/update_container"

die() {
  echo "ERROR: $*" >&2
  exit 1
}

# Host directory mounted at /data in the container.
data_dir() {
  local dir
  dir=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$CONTAINER") \
    || die "container $CONTAINER not found"
  [ -n "$dir" ] || die "$CONTAINER has nothing mounted at /data"
  echo "$dir"
}

status() {
  docker inspect --format 'image:    {{.Config.Image}}
image id: {{.Image}}
created:  {{.Created}}
state:    {{.State.Status}}
health:   {{if .State.Health}}{{.State.Health.Status}}{{else}}no health check{{end}}
mounts:   {{range .Mounts}}{{.Source}} -> {{.Destination}}; {{end}}' "$CONTAINER"
  if [ -f "$UPDATE_SCRIPT" ]; then
    echo "update script: found"
  else
    echo "update script: NOT FOUND (use Force Update in the web UI)"
  fi
}

logs() {
  docker logs --tail 200 "$CONTAINER" 2>&1
}

backup() {
  local host_data stamp dest
  host_data=$(data_dir)
  stamp=$(date +%Y%m%d-%H%M%S)
  dest="$host_data/backups/$stamp"
  mkdir -p "$dest"

  # Online backup, so the app can keep running while the database is copied.
  docker exec -w /app "$CONTAINER" node -e '
    const Database = require("better-sqlite3");
    const path = require("path");
    if (process.env.DATA_DIR !== "/data") {
      console.error("DATA_DIR is not /data, so the live database is not on the mounted volume");
      process.exit(1);
    }
    const target = path.join("/data/backups", process.argv[1], "recipes.db");
    const db = new Database("/data/recipes.db", { fileMustExist: true });
    db.backup(target).then(() => {
      const copy = new Database(target, { readonly: true });
      const check = copy.pragma("integrity_check", { simple: true });
      if (check !== "ok") throw new Error("integrity check failed: " + check);
      console.log("database: " + copy.prepare("SELECT COUNT(*) AS n FROM recipes").get().n + " recipes, integrity ok");
    }).catch(err => { console.error(err.message); process.exit(1); });
  ' "$stamp" || die "database backup failed"

  # Uploads written inside the container by older versions of the app.
  if docker exec "$CONTAINER" test -d /app/public/uploads; then
    docker cp "$CONTAINER:/app/public/uploads" "$dest/app-uploads" || die "copying container uploads failed"
    echo "container uploads: $(find "$dest/app-uploads" -type f | wc -l) file(s)"
  else
    echo "container uploads: none"
  fi

  # Uploads already on the mounted volume.
  if [ -d "$host_data/uploads" ]; then
    cp -r "$host_data/uploads" "$dest/data-uploads" || die "copying volume uploads failed"
    echo "volume uploads: $(find "$dest/data-uploads" -type f | wc -l) file(s)"
  else
    echo "volume uploads: none"
  fi

  echo "backup complete: $dest"
}

# Copies photos saved from any backup onto the volume. Existing files are kept.
restore_uploads() {
  local host_data target file name count=0
  host_data=$(data_dir)
  target="$host_data/uploads"
  mkdir -p "$target"

  for file in "$host_data"/backups/*/app-uploads/*; do
    [ -f "$file" ] || continue
    name=$(basename "$file")
    [ -e "$target/$name" ] && continue
    cp "$file" "$target/$name"
    count=$((count + 1))
  done

  echo "restored $count file(s) to $target"
}

update() {
  [ -f "$UPDATE_SCRIPT" ] || die "update script not found; use Force Update in the web UI"
  /usr/bin/php -q "$UPDATE_SCRIPT" "$CONTAINER"
  echo
  status
}

# Over SSH the requested command arrives in SSH_ORIGINAL_COMMAND. The first
# argument is only used when running the script by hand on the server.
case "${SSH_ORIGINAL_COMMAND:-${1:-}}" in
  status)          status ;;
  logs)            logs ;;
  backup)          backup ;;
  restore-uploads) restore_uploads ;;
  update)          update ;;
  *)
    echo "Refused. Allowed actions: status, logs, backup, restore-uploads, update" >&2
    exit 1
    ;;
esac
