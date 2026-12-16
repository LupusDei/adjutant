import { readdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

const TOOLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "services", "mcp-tools");

type RegisterTools = (server: McpServer, ...dependencies: unknown[]) => void;

/** Every tool the MCP server offers, the way a client sees them. Calling one won't work. */
export async function listAllTools(): Promise<Tool[]> {
  const server = new McpServer({ name: "test", version: "0" });
  for (const file of readdirSync(TOOLS_DIR)) {
    const module = (await import(join(TOOLS_DIR, file))) as Record<string, unknown>;
    for (const [name, register] of Object.entries(module)) {
      // Safe: every function with such a name takes the server and then what its tools work on.
      if (/^register\w+Tools$/.test(name)) (register as RegisterTools)(server, {}, {}, {}, {}, {}, {}, {});
    }
  }

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}
