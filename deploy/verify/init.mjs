import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const secret = () => randomBytes(32).toString("hex");
mkdirSync("deploy/local/acme/.well-known/acme-challenge", { recursive: true });
mkdirSync("deploy/local/certs", { recursive: true });
writeFileSync(".env.verify", `DOMAIN=localhost
CLIENT_URL=https://localhost:8443
HTTP_PORT=8080
HTTPS_PORT=8443
BIND_IP=127.0.0.1
IMAGE_TAG=verify-15a
EDGE_SUBNET=172.29.62.0/24
TRUST_PROXY_IP=172.29.62.250
CERTS_PATH=./deploy/local/certs
ACME_PATH=./deploy/local/acme
POSTGRES_DB=krikbuzz_verify_test
POSTGRES_USER=verify
POSTGRES_PASSWORD=${secret()}
REDIS_PASSWORD=${secret()}
REDIS_CHANNEL_PREFIX=krikbuzz-verify
JWT_SECRET=${secret()}
AI_OUTBOX_START_AT=${new Date().toISOString()}
AI_COMMENTARY_ENABLED=true
AI_COMMENTARY_MODE=KEY_EVENTS
GEMINI_MODEL=mock
GEMINI_API_KEY=offline-test-only
`, { flag: "wx", mode: 0o600 });
