import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RemoteAccess } from "../../../../src/components/settings/RemoteAccess";
import { api } from "../../../../src/services/api";

vi.mock("../../../../src/services/api", () => ({
  api: { tunnel: { status: vi.fn(), open: vi.fn(), close: vi.fn() } },
}));

const DEVICES = "https://my-mac.tail1234.ts.net:8443";
const PUBLIC = "https://shop.ngrok.app";
const closed = { state: "stopped" as const, startedHere: false, gatePort: 4203 };
const open = { state: "running" as const, publicUrl: PUBLIC, startedHere: true, gatePort: 4203 };

const show = () => render(<RemoteAccess isDark isActive />);
const button = (name: RegExp) => screen.queryByRole("button", { name });

describe("remote access", () => {
  const writeText = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.mocked(api.tunnel.status).mockResolvedValue(closed);
    vi.mocked(api.tunnel.open).mockResolvedValue();
    vi.mocked(api.tunnel.close).mockResolvedValue();
  });

  it("should have the address for your own devices, to copy or to scan", async () => {
    vi.mocked(api.tunnel.status).mockResolvedValue({ ...closed, devicesUrl: DEVICES, devicesViaGate: true });
    show();

    await screen.findByText(DEVICES);
    expect(screen.queryByText(/without asking for a key/i)).toBeNull();
    fireEvent.click(button(/copy/i)!);
    expect(writeText).toHaveBeenCalledWith(DEVICES);

    fireEvent.click(button(/qr code/i)!);
    expect(screen.getByRole("dialog").textContent).toContain(DEVICES);
  });

  it("should say what to do for that as long as there is none, which leads to the gate", async () => {
    show();

    expect(await screen.findByText("tailscale serve --bg --https=8443 http://127.0.0.1:4203")).toBeTruthy();
  });

  it("should warn while Tailscale still leads straight to the web app, where nobody asks for a key", async () => {
    vi.mocked(api.tunnel.status).mockResolvedValue({ ...closed, devicesUrl: DEVICES, devicesViaGate: false });
    show();

    expect(await screen.findByText(/without asking for a key/i)).toBeTruthy();
    expect(screen.getByText("tailscale serve --bg --https=8443 http://127.0.0.1:4203")).toBeTruthy();
  });

  it("should open the public address, and close it again", async () => {
    show();
    await screen.findByText(/tailscale serve/);
    vi.mocked(api.tunnel.status).mockResolvedValue(open);
    fireEvent.click(button(/^open$/i)!);

    expect(await screen.findByText(PUBLIC)).toBeTruthy();
    expect(api.tunnel.open).toHaveBeenCalled();

    vi.mocked(api.tunnel.status).mockResolvedValue(closed);
    fireEvent.click(button(/^close$/i)!);

    expect(await screen.findByRole("button", { name: /^open$/i })).toBeTruthy();
    expect(api.tunnel.close).toHaveBeenCalled();
    expect(screen.queryByText(PUBLIC)).toBeNull();
  });

  it("should not offer to close an address that something else has opened", async () => {
    vi.mocked(api.tunnel.status).mockResolvedValue({ ...open, startedHere: false });
    show();

    expect(await screen.findByText(PUBLIC)).toBeTruthy();
    expect(button(/^(open|close)$/i)).toBeNull();
  });

  it("should say why the public address didn't open", async () => {
    vi.mocked(api.tunnel.open).mockRejectedValue(new Error("ngrok is not installed"));
    show();
    await screen.findByText(/tailscale serve/);
    fireEvent.click(button(/^open$/i)!);

    expect((await screen.findByRole("alert")).textContent).toContain("ngrok is not installed");
  });
});
