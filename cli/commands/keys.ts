/**
 * `adjutant keys` — the access keys that your other devices need, through Tailscale.
 *
 *   adjutant keys create [name]   make a key; it is shown this once
 *   adjutant keys list            what the keys are for, never the keys
 *   adjutant keys revoke <id>     the key stops working at once
 *
 * It asks Adjutant on this computer, which needs no key from here.
 */

interface KeyOptions {
  /** Where Adjutant's API is, such as http://127.0.0.1:4201. */
  api?: string;
}

interface KeyInfo {
  id: string;
  label: string | null;
  createdAt: string;
}

interface Answer<T> {
  success: boolean;
  data?: T;
  error?: { message?: string };
}

class NoAnswer extends Error {}

async function ask<T>(api: string, method: string, path: string, body?: unknown): Promise<{ status: number; answer: Answer<T> }> {
  let response: Response;
  try {
    response = await fetch(`${api}/api/keys${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new NoAnswer(`Adjutant doesn't answer at ${api}. Is it running?`);
  }
  // Adjutant answers in this shape. What another program at that port says has no `data`, and
  // every caller checks that before it uses anything.
  const answer = (await response.json().catch(() => ({ success: false }))) as Answer<T>;
  return { status: response.status, answer };
}

async function create(api: string, name: string | undefined): Promise<number> {
  const { answer } = await ask<KeyInfo & { key: string }>(api, "POST", "", name ? { label: name } : {});
  if (!answer.data) {
    console.error(answer.error?.message ?? "Adjutant didn't make a key.");
    return 1;
  }
  console.log(`
New access key${name ? ` for ${name}` : ""}:

  ${answer.data.key}

It is only shown now, so copy it. Enter it
  - in the iPhone app: Settings, Adjutant Servers, Manage, Edit, Access Key
  - in a browser on another device: the page at your Tailscale address asks for it once
To revoke it later: adjutant keys revoke ${answer.data.id}
`);
  return 0;
}

async function list(api: string): Promise<number> {
  const { answer } = await ask<KeyInfo[]>(api, "GET", "");
  if (!answer.data) {
    console.error(answer.error?.message ?? "Adjutant didn't list the keys.");
    return 1;
  }
  if (answer.data.length === 0) {
    console.log("There are no access keys yet, so no other device can reach Adjutant. Make one with: adjutant keys create <name>");
    return 0;
  }
  console.log("ID        NAME                  MADE");
  for (const { id, label, createdAt } of answer.data) {
    console.log(`${id.padEnd(9)} ${(label ?? "").padEnd(21)} ${createdAt.slice(0, 10)}`);
  }
  return 0;
}

async function revoke(api: string, id: string | undefined): Promise<number> {
  if (!id) {
    console.error("Which key? adjutant keys list shows their ids.");
    return 1;
  }
  const { status } = await ask(api, "DELETE", `/${encodeURIComponent(id)}`);
  if (status === 404) {
    console.error(`No access key ${id}. adjutant keys list shows their ids.`);
    return 1;
  }
  if (status !== 200) {
    console.error(`Adjutant didn't revoke the key (${status}).`);
    return 1;
  }
  console.log(`Revoked ${id}. It no longer opens anything.`);
  return 0;
}

export async function runKeys(action: string, argument: string | undefined, options: KeyOptions = {}): Promise<number> {
  const api = options.api ?? `http://127.0.0.1:${process.env["ADJUTANT_API_PORT"] ?? "4201"}`;
  try {
    switch (action) {
      case "create":
        return await create(api, argument);
      case "list":
        return await list(api);
      case "revoke":
        return await revoke(api, argument);
      default:
        console.error("Use: adjutant keys create [name] | list | revoke <id>");
        return 1;
    }
  } catch (error) {
    if (error instanceof NoAnswer) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }
}
