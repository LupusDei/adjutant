import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

import { closeDatabase, getDatabase } from "../../src/services/database.js";
import { generateApiKey } from "../../src/services/api-key-service.js";

// The real ~/.adjutant belongs to the running server. A suite that can reach it applies
// this checkout's migrations to the live database and locks clients out with test API keys.
describe("test home isolation", () => {
  it("should give tests a home folder other than the real one", () => {
    // userInfo() reads the account record, so it still reports the real home.
    expect(homedir()).not.toBe(userInfo().homedir);
  });

  it("should open the default database inside the test home", () => {
    const db = getDatabase();
    try {
      expect(db.name).toBe(join(homedir(), ".adjutant", "adjutant.db"));
    } finally {
      closeDatabase();
    }
  });

  it("should write API keys inside the test home", () => {
    generateApiKey("isolation-check");

    expect(existsSync(join(homedir(), ".adjutant", "api-keys.json"))).toBe(true);
  });
});
