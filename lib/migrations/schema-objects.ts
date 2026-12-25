/**
 * XI.25A.01 (pure). The database objects a migration's SQL creates, read from the SQL itself, so the audit can compare
 * every migration with the live schema without a second, hand-written list that could drift. It understands the DDL
 * forms the migrations use: CREATE TABLE / [UNIQUE] INDEX / TRIGGER / FUNCTION and ALTER TABLE … ADD CONSTRAINT /
 * ADD COLUMN. Constraints declared inline without a name are not listed (Postgres names them); 019 onwards names them.
 */
export type SchemaObjects = { tables: string[]; indexes: string[]; constraints: string[]; triggers: string[]; functions: string[]; columns: string[] };

const all = (re: RegExp, s: string, g = 1) => [...s.matchAll(re)].map((m) => m[g].toLowerCase());
const uniq = (xs: string[]) => [...new Set(xs)];

/** Remove comments and the bodies of $$-quoted functions, so text inside them is not read as DDL. */
function strip(sql: string): string {
  return sql.replace(/\$\$[\s\S]*?\$\$/g, "$$$$").replace(/--[^\n]*/g, "");
}

export function expectedObjects(sql: string): SchemaObjects {
  const s = strip(sql);
  const columns: string[] = [];
  for (const stmt of s.split(";")) {
    const t = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(\w+)/i.exec(stmt);
    if (!t) continue;
    for (const c of all(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi, stmt)) columns.push(`${t[1].toLowerCase()}.${c}`);
  }
  return {
    tables: uniq(all(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi, s)),
    indexes: uniq(all(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi, s)),
    constraints: uniq([...all(/ADD\s+CONSTRAINT\s+(\w+)/gi, s), ...all(/^\s*CONSTRAINT\s+(\w+)/gim, s)]),
    triggers: uniq(all(/CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+(\w+)/gi, s)),
    functions: uniq(all(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(\w+)/gi, s)),
    columns: uniq(columns),
  };
}

export type LiveSchema = { tables: Set<string>; indexes: Set<string>; constraints: Set<string>; triggers: Set<string>; functions: Set<string>; columns: Set<string> };

export type ObjectCheck = { kind: keyof SchemaObjects; name: string; present: boolean };

/** Every expected object of one migration with whether it exists. */
export function compareObjects(expected: SchemaObjects, live: LiveSchema): ObjectCheck[] {
  return (Object.keys(expected) as (keyof SchemaObjects)[]).flatMap((kind) => expected[kind].map((name) => ({ kind, name, present: live[kind].has(name) })));
}

export type MigrationAuditState =
  | "applied"            // recorded, checksum matches, every object present
  | "applied-incomplete" // recorded, but objects are missing (dropped by hand?)
  | "checksum-mismatch"  // recorded with a different checksum: the code was edited after it was applied
  | "pending"            // not recorded, none of its objects exist
  | "partial-unrecorded"; // not recorded, but some objects exist (applied outside the migration tool, or a failed run)

export function migrationState(recorded: { checksum: string } | undefined, checksum: string, checks: ObjectCheck[]): MigrationAuditState {
  const present = checks.filter((c) => c.present).length;
  if (recorded) {
    if (recorded.checksum !== checksum) return "checksum-mismatch";
    return present === checks.length ? "applied" : "applied-incomplete";
  }
  // A widening migration (019) re-creates constraints that may already exist under the old definition: only tables
  // and indexes it creates prove it ran. Count those.
  const proof = checks.filter((c) => c.kind === "tables" || c.kind === "indexes");
  return proof.some((c) => c.present) ? "partial-unrecorded" : "pending";
}
