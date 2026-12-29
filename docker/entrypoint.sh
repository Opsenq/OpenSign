#!/usr/bin/env bash
# eSign by Opsenq - single-container entrypoint for Blink and docker compose.
#
# Starts bundled MongoDB (data in /data/db), the Parse/Express server on
# 127.0.0.1:8080 (working directory /data/server, so uploads, exports and
# cwd-relative assets persist), and Caddy on ${PORT:-3000}.
set -euo pipefail

DATA_DIR=/data
APP_SERVER_DIR=/app/server
APP_CLIENT_BUILD=/app/client/build
SERVER_CWD="$DATA_DIR/server"

# Blink mounts /data and starts the image as root. Prepare the volume, then run
# every application process as the unprivileged node user (uid 1000).
if [ "$(id -u)" = "0" ]; then
	mkdir -p "$DATA_DIR/db" "$DATA_DIR/files" "$SERVER_CWD"
	if [ "$(stat -c %u "$DATA_DIR")" != "$(id -u node)" ]; then
		chown -R node:node "$DATA_DIR"
	fi
	exec setpriv --reuid=node --regid=node --init-groups -- "$0" "$@"
fi

export HOME=/tmp
mkdir -p "$DATA_DIR/db" "$DATA_DIR/files" "$SERVER_CWD" "$SERVER_CWD/exports"

# ---------------------------------------------------------------------------
# Required settings. Everything else has a safe default (see entrypoint below).
# ---------------------------------------------------------------------------
if [ -z "${MASTER_KEY:-}" ]; then
	echo "MASTER_KEY is required. Generate one with: openssl rand -hex 32" >&2
	exit 1
fi
if [ "${EXTERNAL_AUTH_MODE:-}" = "true" ]; then
	case "${EXTERNAL_JWT_ALGORITHM:-HS256}" in
		RS*|ES*)
			if [ -z "${EXTERNAL_JWT_PUBLIC_KEY:-}" ]; then
				echo "EXTERNAL_JWT_PUBLIC_KEY is required for ${EXTERNAL_JWT_ALGORITHM:-} tokens." >&2
				exit 1
			fi
			;;
		*)
			if [ -z "${EXTERNAL_JWT_SECRET:-}" ]; then
				echo "EXTERNAL_JWT_SECRET is required when EXTERNAL_AUTH_MODE=true. It must match Utility's OPENSIGN_JWT_SECRET." >&2
				exit 1
			fi
			;;
	esac
fi

# ---------------------------------------------------------------------------
# Public URLs. Blink passes BLINK_PUBLIC_ADDRESS (domain or IP, no scheme) and
# its own Caddy terminates TLS. A domain is https, an IP is http. HOST_URL
# (optionally with a scheme), PUBLIC_URL or SERVER_URL from the deploy form
# always win, which is also what docker compose on localhost uses.
# ---------------------------------------------------------------------------
trim_slash() {
	local value="$1"
	while [ -n "$value" ] && [ "${value%/}" != "$value" ]; do value="${value%/}"; done
	printf '%s' "$value"
}

public_base() {
	local raw="${PUBLIC_URL:-}"
	if [ -z "$raw" ]; then raw="${HOST_URL:-${BLINK_PUBLIC_ADDRESS:-}}"; fi
	if [ -z "$raw" ]; then
		printf 'http://localhost:%s' "${PORT:-3000}"
		return
	fi
	case "$raw" in
		http://*|https://*) printf '%s' "$raw"; return ;;
	esac
	# A value without a scheme may be "host", "host:port", "host/path" or an IP.
	local host="${raw%%/*}"
	local scheme=https
	if printf '%s' "$host" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]+)?$' \
		|| [ "${host%%:*}" = "localhost" ] || [ "${host%%:*}" = "127.0.0.1" ]; then
		scheme=http
	fi
	printf '%s://%s' "$scheme" "$host"
}

PUBLIC_URL="$(trim_slash "$(public_base)")"
HOST_URL="$(trim_slash "${HOST_URL:-$PUBLIC_URL}")"
case "$HOST_URL" in
	http://*|https://*) ;;
	*) HOST_URL="$PUBLIC_URL" ;;
esac
if [ -z "${SERVER_URL:-}" ]; then SERVER_URL="$PUBLIC_URL/api/app"; fi
SERVER_URL="$(trim_slash "$SERVER_URL")"
export PUBLIC_URL HOST_URL SERVER_URL
# The client falls back to location.origin + /api/app when this is empty.
export REACT_APP_SERVERURL="${REACT_APP_SERVERURL:-$SERVER_URL}"

# The client reads these at start-up from window.RUNTIME_ENV.
export EXTERNAL_AUTH_MODE="${EXTERNAL_AUTH_MODE:-false}"
export VITE_EXTERNAL_AUTH_MODE="${VITE_EXTERNAL_AUTH_MODE:-$EXTERNAL_AUTH_MODE}"
export VITE_PARENT_APP_URL="${VITE_PARENT_APP_URL:-https://utility.opsenq.com}"
export VITE_SUPPORT_URL="${VITE_SUPPORT_URL:-https://opsenq.com/support}"
export APP_ID="${APP_ID:-esign}"
export NODE_ENV="${NODE_ENV:-production}"
export USE_LOCAL="${USE_LOCAL:-true}"
export PARSE_MOUNT="${PARSE_MOUNT:-/app}"
export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27017/esign}"

# ---------------------------------------------------------------------------
# Runtime window.RUNTIME_ENV, the same pattern apps/OpenSign/entrypoint.sh
# used. Written before Caddy starts so /env.js is never missing.
# ---------------------------------------------------------------------------
node <<'NODE'
const fs = require("node:fs");
const keys = [
	"REACT_APP_SERVERURL",
	"EXTERNAL_AUTH_MODE",
	"VITE_EXTERNAL_AUTH_MODE",
	"VITE_PARENT_APP_URL",
	"VITE_SUPPORT_URL",
];
const runtime = Object.fromEntries(keys.map((key) => [key, process.env[key] ?? ""]));
fs.writeFileSync(
	"/app/client/build/env.js",
	`window.RUNTIME_ENV = ${JSON.stringify(runtime, null, 2)};\n`,
);
NODE

# ---------------------------------------------------------------------------
# The server reads a few files relative to its working directory (./font,
# ./logo.png, ./files/*.html, ./exports). Run it from /data/server and seed
# those from the image once; uploads then land in /data/files and survive
# redeploys. Older uploads in /data/server/files are merged before the link.
# ---------------------------------------------------------------------------
for item in font logo.png public; do
	if [ -e "$APP_SERVER_DIR/$item" ] && [ ! -e "$SERVER_CWD/$item" ]; then
		cp -R "$APP_SERVER_DIR/$item" "$SERVER_CWD/$item"
	fi
done
if [ -d "$APP_SERVER_DIR/files" ]; then
	cp -Rn "$APP_SERVER_DIR/files/." "$DATA_DIR/files/" 2>/dev/null || true
fi
if [ -d "$SERVER_CWD/files" ] && [ ! -L "$SERVER_CWD/files" ]; then
	cp -Rn "$SERVER_CWD/files/." "$DATA_DIR/files/" 2>/dev/null || true
	rm -rf "$SERVER_CWD/files"
fi
ln -sfn "$DATA_DIR/files" "$SERVER_CWD/files"

# ---------------------------------------------------------------------------
# The edge and the signal handler. The edge usually starts after the API, but
# during a redeploy it has to start first (see the MongoDB part below).
# ---------------------------------------------------------------------------
MONGO_PID=
SERVER_PID=
CADDY_PID=
export PORT="${PORT:-3000}"

start_caddy() {
	if [ -n "$CADDY_PID" ]; then return; fi
	mkdir -p /tmp/caddy/data /tmp/caddy/config
	XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config \
		caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
	CADDY_PID=$!
}

shutdown() {
	trap - TERM INT
	echo "Stopping eSign..." >&2
	kill -TERM ${CADDY_PID:-} ${SERVER_PID:-} ${MONGO_PID:-} 2>/dev/null || true
	wait 2>/dev/null || true
	exit "${1:-0}"
}
trap 'shutdown 0' TERM INT

# ---------------------------------------------------------------------------
# MongoDB: bundle and use /data/db by default. A MONGODB_URI that points
# somewhere else is respected and the local mongod is not started.
#
# A redeploy starts the new container while the old one still has /data/db open,
# and stops the old one only after the new one answers over HTTP. So when the
# database is in use, serve the client straight away and take the database over
# as soon as the old container lets go of it. Never delete mongod.lock: it is
# how the two copies stay off each other, and mongod recovers by itself from a
# lock left by a crash.
# ---------------------------------------------------------------------------
case "$MONGODB_URI" in
	mongodb://127.0.0.1:*|mongodb://localhost:*|mongodb://mongo:*) ;;
	*) MONGODB_URI_EXTERNAL=yes ;;
esac

start_mongod() {
	# The log is shared with an older copy, so only this attempt's part is read
	mongo_log_start=$(stat -c %s "$DATA_DIR/mongod.log" 2>/dev/null || echo 0)
	mongod --dbpath "$DATA_DIR/db" --bind_ip 127.0.0.1 --port 27017 \
		--wiredTigerCacheSizeGB "${MONGO_CACHE_GB:-0.5}" \
		--logpath "$DATA_DIR/mongod.log" --logappend &
	MONGO_PID=$!
}

database_in_use() {
	tail -c "+$((mongo_log_start + 1))" "$DATA_DIR/mongod.log" | grep -q 'DBPathInUse'
}

mongo_listens() {
	node -e 'const s=require("node:net").connect(27017,"127.0.0.1");s.setTimeout(1000);s.on("connect",()=>{s.destroy();process.exit(0)});s.on("timeout",()=>{s.destroy();process.exit(1)});s.on("error",()=>process.exit(1));' >/dev/null 2>&1
}

if [ -z "${MONGODB_URI_EXTERNAL:-}" ]; then
	if ! command -v mongod >/dev/null 2>&1; then
		echo "mongod is not installed in this image, but MONGODB_URI points at localhost." >&2
		exit 1
	fi
	start_mongod
	waited=0
	waiting_for_old=
	until mongo_listens; do
		if ! kill -0 "$MONGO_PID" 2>/dev/null; then
			wait "$MONGO_PID" 2>/dev/null || true
			if ! database_in_use; then
				echo "MongoDB exited during start-up:" >&2
				tail -n 30 "$DATA_DIR/mongod.log" >&2 || true
				exit 1
			fi
			if [ -z "$waiting_for_old" ]; then
				waiting_for_old=yes
				echo "The database is in use by another copy of eSign. Serving the client and waiting for it to stop."
				start_caddy
			fi
			sleep 1
			start_mongod
			waited=0
			continue
		fi
		if [ "$waited" -ge 60 ]; then
			echo "MongoDB did not accept connections on 127.0.0.1:27017 within 60 seconds." >&2
			tail -n 30 "$DATA_DIR/mongod.log" >&2 || true
			exit 1
		fi
		waited=$((waited + 1))
		sleep 1
	done
fi

# ---------------------------------------------------------------------------
# Parse/Express on the internal port. The public PORT belongs to Caddy.
# Server code reads port from PORT, so give the server its own value.
# ---------------------------------------------------------------------------
cd "$SERVER_CWD"
PORT=8080 node "$APP_SERVER_DIR/index.js" &
SERVER_PID=$!

start_caddy

pids=("$SERVER_PID" "$CADDY_PID")
if [ -n "$MONGO_PID" ]; then pids+=("$MONGO_PID"); fi

if [ -n "${MONGODB_URI_EXTERNAL:-}" ]; then
	echo "eSign is starting: public=${PUBLIC_URL}, edge port=${PORT}, API=127.0.0.1:8080, MongoDB=external"
else
	echo "eSign is starting: public=${PUBLIC_URL}, edge port=${PORT}, API=127.0.0.1:8080, MongoDB=/data/db"
fi


# If the app, edge or bundled database exits, stop the container so Docker's
# restart policy (Blink uses --restart unless-stopped) brings everything back.
set +e
wait -n "${pids[@]}"
status=$?
set -e
echo "A required process exited (status ${status}); stopping the container." >&2
shutdown "$status"
