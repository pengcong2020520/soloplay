import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";

const root = process.cwd();
const envPath = resolve(root, ".env");
let env = existsSync(envPath)
  ? readFileSync(envPath, "utf8")
  : readFileSync(resolve(root, ".env.example"), "utf8");

const secret = randomBytes(48).toString("base64url");
if (/^AUTH_SECRET=.*$/m.test(env)) {
  env = env.replace(/^AUTH_SECRET=.*$/m, (line) => line.trim() === "AUTH_SECRET=" ? `AUTH_SECRET=${secret}` : line);
} else {
  env += `\nAUTH_SECRET=${secret}\n`;
}
if (!existsSync(envPath)) writeFileSync(envPath, env, { mode: 0o600 });
else if (readFileSync(envPath, "utf8") !== env) writeFileSync(envPath, env, { mode: 0o600 });

const dbMatch = env.match(/^DATABASE_URL=["']?file:(.+?)["']?$/m);
if (dbMatch) {
  const dbPath = resolve(root, "prisma", dbMatch[1].replace(/^\.\//, ""));
  mkdirSync(dirname(dbPath), { recursive: true });
  if (!existsSync(dbPath)) closeSync(openSync(dbPath, "w", 0o600));
}

for (const [command, args] of [
  ["npx", ["prisma", "generate"]],
  ["npx", ["prisma", "db", "push"]],
  ["npx", ["tsx", "prisma/seed.ts"]],
]) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...parseEnv(env) } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log("SoloPlay setup complete: local database and built-in scripts are ready.");

function parseEnv(source) {
  return Object.fromEntries(
    source.split(/\r?\n/).flatMap((line) => {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!match) return [];
      return [[match[1], match[2].replace(/^["']|["']$/g, "")]];
    })
  );
}
