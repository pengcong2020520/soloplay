import { readFileSync } from "node:fs";

function models(path) {
  const source = readFileSync(path, "utf8");
  const start = source.indexOf("model User");
  if (start < 0) throw new Error(`${path} does not contain model User`);
  return source.slice(start).trim();
}

const sqlite = models("prisma/schema.prisma");
const postgres = models("prisma/schema.postgres.prisma");
if (sqlite !== postgres) {
  console.error("Prisma schema parity check failed: SQLite and Postgres business models differ.");
  process.exit(1);
}
console.log("Prisma schema parity check passed.");
