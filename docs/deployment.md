# Krikbuzz Live deployment

Use a dedicated Ubuntu host. All commands start in the repository root. Development continues to use docker-compose.yml. Never run the verification overlay on production volumes.

## Architecture

Only Nginx publishes ports. The client image serves the Vite build with same-origin /api and /ws. [WebSocket upgrades](https://nginx.org/en/docs/http/websocket.html) preserve the path and query. The HTTP template works without certificates. HTTPS enables WSS, HSTS and redirects. Hashed assets are immutable. HTML, SW and manifest revalidate. The API bypasses proxy caching and buffering.

Nginx replaces incoming forwarding headers. [Express proxy trust](https://expressjs.com/en/guide/behind-proxies.html) is restricted to its fixed edge IPv4 address. This assumes clients reach Nginx directly. Revisit the trust boundary before adding a CDN or load balancer. The API shares an internal data network with PostgreSQL, Redis, simulator, migration job and workers. Only the API and workers join the provider egress network. The local overlay isolates that network and replaces the AI module.

Postgres readiness gates the one-shot migration and demo seed. Successful initialization and Redis readiness gate the four non-root Node services. Nginx waits for API readiness. Compose runs the compiled commands from these npm scripts directly under init so that shutdown signals reach Node. Allow 45 seconds to drain.

| Service | npm script | Entry under dist |
|---|---|---|
| api | npm start | server.js |
| simulator | npm run start:simulator | simulator/simulator.runner.js |
| commentary | npm run start:ai-worker | workers/commentary.worker.js |
| summary | npm run start:summary-worker | workers/summary.worker.js |

One simulator loops demo every two seconds per delivery. A PostgreSQL advisory lock protects ownership. Never scale it. The migration target retains Prisma CLI and tsx. The shared runtime contains the compiled client and production packages. Node 22 Debian slim with OpenSSL was tested with Prisma 7.10.1 ([requirements](https://www.prisma.io/docs/orm/reference/system-requirements)). Each service rotates three 10 MB log files.

## Windows PowerShell local verification

Use Docker Desktop with Linux containers, Compose v2, Node 22.12+ and free localhost ports 8080/8443. Start in a clean shell without exported Compose or application overrides. Keep .env.verify for the life of these volumes. The mock allows ordinary chat, rejects reject-test and deliberately fails generation to exercise retries and fallback. No Gemini key is needed.

```powershell
function Invoke-KrikbuzzVerify {
  docker compose -p krikbuzz-verify --env-file .env.verify -f docker-compose.prod.yml -f docker-compose.verify.yml @args
  if ($LASTEXITCODE -ne 0) { throw "Compose failed" }
}
if (-not (Test-Path .env.verify)) { node deploy/verify/init.mjs }
$env:NGINX_TEMPLATE = 'default.conf'
Invoke-KrikbuzzVerify config -q
Invoke-KrikbuzzVerify build
Invoke-KrikbuzzVerify up -d --wait
Invoke-KrikbuzzVerify ps -a
Invoke-KrikbuzzVerify exec -T nginx nginx -t
node deploy/verify/check.mjs
Invoke-KrikbuzzVerify run --rm --use-aliases smoke
Invoke-KrikbuzzVerify --profile tools stop smoke-proxy
```

The HTTP check uses disposable accounts and exercises the shared Ask quota. Wait for the minute window to reset before repeating. Use HTTPS for interactive testing because production enforces an HTTPS origin. The two existing smoke scripts require a controllable replay barrier. They use their own hub behind a private second Nginx with the same routing rules, test matches and isolated Redis keys. The HTTP and browser checks use the running application itself.

```powershell
Invoke-KrikbuzzVerify run --rm --no-deps cert
$env:NGINX_TEMPLATE = 'https.conf.template'
Invoke-KrikbuzzVerify up -d --no-deps --force-recreate --wait nginx
npm install --prefix deploy/local --no-save --no-audit --no-fund playwright-core@1.58.1
npx --prefix deploy/local playwright-core install chromium
node deploy/verify/browser.mjs
Invoke-KrikbuzzVerify logs --tail 20 simulator commentary summary
Invoke-KrikbuzzVerify stop
```

The offline test pins the local certificate in an isolated Chromium profile. Optionally use installed Edge with $env:BROWSER_CHANNEL = 'msedge' instead of downloading Chromium. Visit https://localhost:8443 directly since the redirect targets standard port 443. Local certificates last seven days. Regenerate and recreate Nginx when expired. To resume, define the function again, set the HTTPS template and run **Invoke-KrikbuzzVerify up -d --wait**. Stop preserves both volumes.

## Ubuntu prerequisites

Use a supported Ubuntu LTS x86-64 host with synchronized UTC clock, stable public address, SSH restricted to operators and inbound TCP 80/443 only for the site. Keep 5000, 5432 and 6379 closed. Place the reviewed release in /opt/krikbuzz. Use a trusted administrator shell (Docker access is root-equivalent). On a fresh host follow the [Docker apt repository instructions](https://docs.docker.com/engine/install/ubuntu/). Check conflicts first on existing hosts.

```bash
sudo -i
apt-get update
apt-get install -y ca-certificates curl openssl certbot
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker compose version
cd /opt/krikbuzz
kb() { docker compose --env-file .env.production -f docker-compose.prod.yml "$@"; }
```

Repeat the directory change and function definition in each new root Bash session.

## Environment

In DuckDNS register a hostname, set its IPv4 to the instance public address and verify resolution from another network. Update after address changes. Remove stale IPv6 records. Keep any DNS token outside the application. Use a clean shell since exported variables override the file.

```bash
umask 077
cp -n .env.production.example .env.production
chmod 600 .env.production
for field in POSTGRES_PASSWORD REDIS_PASSWORD JWT_SECRET; do
  if grep -qx "$field=" .env.production; then
    sed -i "s/^$field=$/$field=$(openssl rand -hex 32)/" .env.production
  fi
done
sed -i "s/^AI_OUTBOX_START_AT=$/AI_OUTBOX_START_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)/" .env.production
nano .env.production
```

Only initialize blanks on first installation. On redeployment **reuse the original protected file**, including the original UTC AI_OUTBOX_START_AT (ISO 8601 ending Z, at or before first delivery). It is the shared historical dispatch boundary. Changing it can skip pending work or replay historical deliveries. Never import development storage, credentials or queue prefixes. Keep an encrypted backup. Avoid printing interpolated Compose config or full container environments.

| Fields in [.env.production.example](../.env.production.example) | Guidance |
|---|---|
| DOMAIN, CLIENT_URL | Enter a bare DNS name. Default interpolation produces the exact HTTPS origin without trailing slash for CORS and WS. |
| HTTP_PORT, HTTPS_PORT, BIND_IP, NGINX_TEMPLATE, CERTS_PATH, ACME_PATH | Keep standard ports and paths below. Switch from default.conf to https.conf.template after issuance. |
| EDGE_SUBNET, TRUST_PROXY_IP | Choose an unused private subnet and a high, unused address within it. Compose uses this address for both Nginx and the trusted peer. |
| IMAGE_TAG | Set a unique release identifier such as the Git SHA. Keep previous release images. |
| NODE_ENV, PORT, DATABASE_URL, REDIS_URL | Compose pins production and 5000 and constructs both URLs with internal hosts postgres and redis. Host connection strings cannot redirect them. |
| POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD, REDIS_PASSWORD | Dedicated database and account with simple identifiers and separate random hex passwords. Changing the file alone does not rotate a persistent Postgres role. |
| REDIS_CHANNEL_PREFIX, JWT_SECRET, JWT_EXPIRES_IN_SECONDS | Dedicated krikbuzz-prod namespace, private signing secret and token lifetime. |
| GEMINI_API_KEY, GEMINI_MODEL, GEMINI_TIMEOUT_MS | Supply authorized provider settings only on the real host. Shared by moderation, assistant and generation. Production startup can cause provider calls. |
| AI_OUTBOX_START_AT, AI_COMMENTARY_ENABLED, AI_COMMENTARY_MODE | Fixed boundary above, true, KEY_EVENTS. |
| AI_COMMENTARY_CONCURRENT_JOBS, AI_COMMENTARY_RETRY_ATTEMPTS, AI_COMMENTARY_QUEUE_MAX_WAITING, AI_COMMENTARY_QUEUE_RATE_LIMIT | Worker concurrency, attempts, backlog and throughput. |
| AI_SUMMARY_ENABLED, AI_SUMMARY_TIMEOUT_MS, AI_SUMMARY_CONCURRENT_JOBS, AI_SUMMARY_RETRY_ATTEMPTS | Summary generation, timeout and retry limits. |
| AI_ASK_CACHE_TTL_SECONDS, AI_ASK_RATE_LIMIT_WINDOW_MS, AI_ASK_RATE_LIMIT_MAX | Assistant caching and client quota. |
| SIMULATION_MATCH_ID, SIMULATION_INTERVAL_MS | demo, 2000. |
| WS_HEARTBEAT_INTERVAL_MS, WS_MAX_BUFFERED_BYTES, WS_REPLAY_BATCH_SIZE, WS_MAX_PENDING_EVENTS, WS_MAX_PENDING_BYTES, WS_BACKPRESSURE_TIMEOUT_MS, WS_RECONCILE_INTERVAL_MS | Heartbeats, replay, buffering limits and reconciliation. |

## Build, initialize and start

Use the same root Bash shell. Keep initial HTTP access restricted to operators until ready for ACME. Do not sign in over HTTP.

```bash
install -d -m 755 /var/www/acme/.well-known/acme-challenge /etc/letsencrypt
kb config -q
kb build
kb up -d --wait postgres redis
kb run --rm --no-deps migrate
kb up -d --wait
kb ps -a
kb logs --tail 30 migrate simulator commentary summary
kb exec -T nginx nginx -t
curl -fsS http://127.0.0.1/api/health
curl -fsS http://127.0.0.1/api/ready
curl -fsS http://127.0.0.1/api/matches/demo
```

The explicit migration command is an optional preflight. Startup runs the same npx --no-install prisma migrate deploy and npm run db:seed. The demo seed upserts missing records without replacing existing state. Expect migrate to exit 0. Stop on any migration failure. Never use migrate dev, db push, reset or volume removal here.

For a separate administrator, use a fresh private email and an 8–72 byte password. Do not store these values in Compose.

```bash
(
  read -rp 'Admin name ' ADMIN_NAME
  read -rp 'Admin email ' ADMIN_EMAIL
  read -rsp 'Admin password ' ADMIN_PASSWORD
  echo
  export ADMIN_NAME ADMIN_EMAIL ADMIN_PASSWORD
  kb run --rm --no-deps -e ADMIN_NAME -e ADMIN_EMAIL -e ADMIN_PASSWORD migrate npm run db:seed:admin
)
```

## HTTPS, WSS and renewal

Open port 80 for the HTTP-01 challenge. Use these commands only on the real host after verifying DNS. Check the certificate directory matches the domain before switching.

```bash
DOMAIN=$(sed -n 's/^DOMAIN=//p' .env.production)
getent ahostsv4 "$DOMAIN"
certbot certonly --webroot -w /var/www/acme --cert-name "$DOMAIN" -d "$DOMAIN"
test -s "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" &&
test -s "/etc/letsencrypt/live/$DOMAIN/privkey.pem" &&
sed -i 's/^NGINX_TEMPLATE=default.conf$/NGINX_TEMPLATE=https.conf.template/' .env.production
kb run --rm --no-deps nginx nginx -t && kb up -d --no-deps --force-recreate --wait nginx
curl -I "http://$DOMAIN/"
curl -fsS "https://$DOMAIN/api/ready"
curl -i --http1.1 --max-time 5 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H "Origin: https://$DOMAIN" -H 'Sec-WebSocket-Version: 13' \
  -H "Sec-WebSocket-Key: $(openssl rand -base64 16)" "https://$DOMAIN/ws?matchId=demo" -o /tmp/krikbuzz-ws.out
head -n 1 /tmp/krikbuzz-ws.out
```

Expect HTTP 308, readiness and 101 Switching Protocols. The WebSocket probe times out by design after five seconds. Verify WSS ball frames in browser Network and check that the UI shows Connected. Keep port 80 open for renewal. Install a [Certbot deploy hook](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates) to reload only after successful validation.

```bash
install -d /etc/letsencrypt/renewal-hooks/deploy
cat >/etc/letsencrypt/renewal-hooks/deploy/krikbuzz <<'EOF'
#!/bin/sh
set -eu
cd /opt/krikbuzz
kb() { /usr/bin/docker compose --env-file .env.production -f docker-compose.prod.yml "$@"; }
kb exec -T nginx nginx -t
kb exec -T nginx nginx -s reload
EOF
chmod 700 /etc/letsencrypt/renewal-hooks/deploy/krikbuzz
systemctl enable --now certbot.timer
certbot renew --dry-run
```

## Backup and restore

Schedule regular encrypted off-host copies. Quiesce writes before a release backup. Store the matching environment, source revision and image tag securely. Redis uses AOF and noeviction. Back up its full data directory with Redis stopped for a consistent queue snapshot.

```bash
umask 077
backup=/var/backups/krikbuzz/$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$backup"
kb stop nginx simulator api commentary summary
kb exec -T postgres sh -ec 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$backup/database.dump" &&
kb exec -T postgres pg_restore -l < "$backup/database.dump" > "$backup/contents.txt"
kb stop redis
kb cp redis:/data "$backup/redis"
kb up -d --wait
```

Check every command before continuing. For a restore drill, create a fresh database alongside the current one. Run this only once for each new target name.

```bash
kb exec -T postgres sh -ec 'createdb -U "$POSTGRES_USER" krikbuzz_restore' &&
kb exec -T postgres sh -ec 'pg_restore --exit-on-error --no-owner -U "$POSTGRES_USER" -d krikbuzz_restore' < "$backup/database.dump"
kb exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d krikbuzz_restore -c "SELECT count(*) FROM _prisma_migrations"'
```

For disaster recovery stop writers, retain original volumes and verify restored data before cutover. Use a clean isolated host with the matching release and original credentials. Start only postgres, restore the dump into its fresh empty POSTGRES_DB using the command above with the configured name, then run **kb create redis** and **kb cp "$backup/redis/." redis:/data** before starting Redis. Check Redis file ownership and AOF loading, preserve the namespace and cutoff, then start the stack. Never pair old queued jobs with a different database snapshot.

## Redeploy and roll back

Build a reviewed release in a separate directory so bind-mounted Nginx files stay unchanged until cutover. Save the old revision, file and images. Give the new release a unique IMAGE_TAG, keep project name krikbuzz-prod and preserve other configuration. In the new directory run **kb config -q && kb build**. In the old directory take the backup above, omitting the last startup command for maintenance. Switch /opt/krikbuzz to the new release and re-enter it.

```bash
cd /opt/krikbuzz
kb up -d --wait postgres redis &&
kb run --rm --no-deps migrate &&
kb up -d --wait &&
kb exec -T nginx nginx -t
kb ps -a
kb logs --tail 50 api simulator commentary summary
curl -fsS "https://$DOMAIN/api/ready"
```

For compatible schemas, stop the application services, restore the previous source directory and protected environment with its previous IMAGE_TAG, then run **kb up -d --no-build --force-recreate --wait** from that directory. Recheck readiness, advancing sequence and WSS. Prisma deploy does not reverse migrations. For incompatible schemas keep writes paused and use a reviewed forward fix or the matched restore above. Restoring a snapshot loses later writes. This single-host procedure incurs downtime.

## Troubleshooting and capacity

- Examine **kb ps -a**, **kb logs --tail 100 migrate api** and **kb logs -f --tail 30 simulator commentary summary**. An exited migration with code zero is expected. A running worker alone cannot prove queue progress.
- For readiness 503 check **kb exec -T redis redis-cli ping** and database health. For stuck scores check simulator ownership, database connectivity and interval. For missing AI work check the original cutoff, prefix, quotas and provider configuration. Never flush Redis.
- For 502 check API readiness and Docker DNS. For 403 compare browser Origin and CLIENT_URL exactly. If subnet allocation fails, choose a free EDGE_SUBNET and corresponding TRUST_PROXY_IP before starting. For certificate errors check DNS, webroot access and certificate paths. Recreate Nginx after template changes. Check HTTPS and /sw.js revalidation for offline issues.
- Monitor **docker stats --no-stream $(kb ps -q)**, **docker system df** and **df -h**. Alert on disk growth, Redis memory pressure and queue backlog. Logs rotate, database history persists.

Local Docker Desktop sample with active two-second simulation and mocked providers, after restarting the Node services at sequence 402. Values are snapshots. Image sizes are Docker inspect bytes and include shared layers.

| Service | Image bytes | MiB in use | CPU % |
|---|---:|---:|---:|
| API | 365534289 | 144.8 | 0.11 |
| Simulator | shared API | 110.4 | 0.00 |
| Commentary | shared API | 103.5 | 2.24 |
| Summary | shared API | 101.4 | 0.01 |
| Nginx | 69350789 | 13.48 | 0.00 |
| PostgreSQL 16 | 294282098 | 40.5 | 0.91 |
| Redis 7 | 39573319 | 7.547 | 3.67 |
| Migration | 752133041 | exited | — |
| Running total | | 521.627 | 6.94 |

Volume usage from du -sk was 65,516 KiB PostgreSQL and 2,524 KiB Redis. An earlier run via npm used 775.708 MiB and 30.28% CPU. Start with 2 vCPU, 4 GiB RAM and at least 30 GiB gp3 for a small demo. Allow extra space for BuildKit, prior releases, backups and data growth. Build peaks and sustained public load were not measured. Build sequentially or off-host if memory is tight.
