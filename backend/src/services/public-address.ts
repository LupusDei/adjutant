/**
 * Links to published pages, for others.
 *
 * You reach Adjutant at an address that only works for your own devices. The public address leads
 * to the published pages alone (routes/public-pages.ts), so a link for others can't be made from
 * the address that the web app or the phone uses.
 */

import type { Request } from "express";

import { tunnelAddress } from "./tunnel-service.js";

/** Where the caller reaches Adjutant. Behind Tailscale, Express has it from X-Forwarded-*. */
export function ownAddress(req: Request): string {
  return `${req.protocol}://${req.host}`;
}

/** The public address from the settings. */
function addressFromSettings(): string | null {
  const value = process.env["ADJUTANT_PUBLIC_URL"] || process.env["NGROK_DOMAIN"];
  if (!value) return null;
  return (value.includes("://") ? value : `https://${value}`).replace(/\/+$/, "");
}

/** @param own where links lead if there is no public address: to the pages on this computer */
export async function publicAddress(own = `http://localhost:${process.env["PORT"] || 4201}`): Promise<string> {
  return addressFromSettings() ?? (await tunnelAddress()) ?? own;
}

interface Page {
  isPublic: boolean;
  shareToken?: string | undefined;
}

type WithPublicUrl<T> = T & { publicUrl?: string };

/**
 * Adds the link to each page that is published.
 *
 * @param folder "p" for proposals, "a" for artifacts
 */
export async function withPublicUrls<T extends Page>(pages: T[], folder: "p" | "a", own?: string): Promise<WithPublicUrl<T>[]> {
  const address = await publicAddress(own);
  return pages.map((page) =>
    page.isPublic && page.shareToken ? { ...page, publicUrl: `${address}/${folder}/${page.shareToken}` } : page,
  );
}

export async function withPublicUrl<T extends Page>(page: T, folder: "p" | "a", own?: string): Promise<WithPublicUrl<T>> {
  const [linked = page] = await withPublicUrls([page], folder, own);
  return linked;
}
