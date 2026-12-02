import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { lookupCatalogCode } from "../src/catalogs/index.js";
import { CATALOG_DATA } from "../src/catalogs/catalogData.generated.js";

const catalogCases = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/catalog-cases.json", import.meta.url), "utf8"),
) as Array<{
  id: string;
  catalog: string;
  code: string;
  found: boolean;
  expectedName: string | null;
  expectedVersion: string | null;
  errorCode: string | null;
}>;

test.each(catalogCases)("Catalog lookup: $id", (entry) => {
  const actual = lookupCatalogCode(entry.catalog, entry.code);
  expect(actual.found).toBe(entry.found);
  expect(actual.name).toBe(entry.expectedName);
  expect(actual.catalogVersion).toBe(entry.expectedVersion);
  expect(actual.errorCode).toBe(entry.errorCode);
});

test("embedded catalog data is in sync with spec/catalogs/*.json", () => {
  const dir = path.resolve(process.cwd(), "../../spec/catalogs");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  expect(Object.keys(CATALOG_DATA).length).toBe(files.length);
  for (const file of files) {
    const raw = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    expect(CATALOG_DATA[raw.catalog]).toEqual(raw);
  }
});
