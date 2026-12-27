// The AWS Lightsail setup for the quant engine (docs/operations/QUANT_ENGINE_LIGHTSAIL.md): safe by construction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const sh = readFileSync(join(ROOT, "scripts/quant/lightsail-setup.sh"), "utf8");
const guide = readFileSync(join(ROOT, "docs/operations/QUANT_ENGINE_LIGHTSAIL.md"), "utf8");

test("the setup script stops on errors, validates the domain and needs root", () => {
  assert.match(sh, /^set -euo pipefail$/m);
  assert.match(sh, /\[\[ "\$DOMAIN" =~ \^/);
  assert.match(sh, /id -u\)" -eq 0/);
});

test("the token is created once, kept private and never printed", () => {
  assert.match(sh, /if \[ ! -s "\$CONF\/engine\.env" \]/, "created only when missing (reruns keep it)");
  assert.match(sh, /umask 077/);
  assert.match(sh, /chmod 600 "\$CONF\/engine\.env"/);
  assert.doesNotMatch(sh, /^\s*(cat|less|more|head|tail)\s+"?\$CONF\/engine\.env/m, "not printed by the script");
  const gen = sh.split("\n").filter((l) => /QUANT_ENGINE_TOKEN=\$\(/.test(l));
  assert.equal(gen.length, 1);
  assert.match(gen[0], /> "\$CONF\/engine\.env"$/, "the generated value is only written to the file");
  assert.doesNotMatch(sh, /AWS_SECRET|AWS_ACCESS_KEY|password|DHAN|BREEZE/i, "no other credentials involved");
});

test("only Caddy is exposed; the engine runs in production mode on an internal network", () => {
  const compose = sh.slice(sh.indexOf('cat > "$RUN/compose.yaml"'), sh.indexOf("docker compose -f"));
  const engine = compose.slice(compose.indexOf("  engine:"), compose.indexOf("  caddy:"));
  assert.doesNotMatch(engine, /ports:/, "the engine publishes no port");
  assert.match(engine, /QUANT_ENGINE_ENV: production/);
  assert.match(engine, /build: \$SRC\/services\/quant-engine/, "built from the repository Dockerfile");
  assert.match(compose, /ports: \["80:80", "443:443"\]/);
  assert.match(sh, /reverse_proxy engine:8080/);
  assert.match(sh, /ufw allow 443\/tcp/);
});

test("the guide keeps the owner in control and starts in shadow mode", () => {
  assert.match(guide, /QUANT_ENGINE_MODE` \| `shadow`/);
  assert.match(guide, /QUANT_ENGINE_URL` \| `https:\/\/quant\.tradestxpro\.com`/);
  assert.match(guide, /Don't share AWS keys/);
  assert.match(guide, /Zero spend budget/);
  assert.match(guide, /ap-south-1/);
  assert.match(guide, /To stop all charges/);
});
