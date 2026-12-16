import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publicAddress, withPublicUrl, withPublicUrls } from "../../src/services/public-address.js";

const tunnel = vi.hoisted(() => ({ address: null as string | null }));
vi.mock("../../src/services/tunnel-service.js", () => ({ tunnelAddress: () => Promise.resolve(tunnel.address) }));

/** Where the user reaches Adjutant, which nobody else can. */
const OWN = "https://my-mac.tail1234.ts.net:8443";

describe("the public address", () => {
  beforeEach(() => {
    tunnel.address = null;
    vi.stubEnv("ADJUTANT_PUBLIC_URL", undefined);
    vi.stubEnv("NGROK_DOMAIN", undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("should be the one from the settings", async () => {
    tunnel.address = "https://random.ngrok.app";
    vi.stubEnv("NGROK_DOMAIN", "shop.ngrok.app");
    expect(await publicAddress(OWN)).toBe("https://shop.ngrok.app");

    vi.stubEnv("ADJUTANT_PUBLIC_URL", "https://pages.example.org/");
    expect(await publicAddress(OWN)).toBe("https://pages.example.org");
  });

  it("should be the one that the tunnel got, if none is set", async () => {
    tunnel.address = "https://random.ngrok.app";

    expect(await publicAddress(OWN)).toBe("https://random.ngrok.app");
  });

  it("should be the user's own without any", async () => {
    expect(await publicAddress(OWN)).toBe(OWN);
  });

  it("should be this computer for an agent, which doesn't have an address", async () => {
    vi.stubEnv("PORT", "5001");

    expect(await publicAddress()).toBe("http://localhost:5001");
  });

  it("should be added to published pages only", async () => {
    vi.stubEnv("ADJUTANT_PUBLIC_URL", "https://pages.example.org");
    const pages = [
      { id: "1", isPublic: true, shareToken: "abc" },
      { id: "2", isPublic: false, shareToken: "was-published" },
      { id: "3", isPublic: false },
    ];

    expect(await withPublicUrls(pages, "p", OWN)).toEqual([
      { id: "1", isPublic: true, shareToken: "abc", publicUrl: "https://pages.example.org/p/abc" },
      { id: "2", isPublic: false, shareToken: "was-published" },
      { id: "3", isPublic: false },
    ]);
    expect(await withPublicUrl({ isPublic: true, shareToken: "abc" }, "a", OWN)).toEqual({
      isPublic: true, shareToken: "abc", publicUrl: "https://pages.example.org/a/abc",
    });
  });
});
