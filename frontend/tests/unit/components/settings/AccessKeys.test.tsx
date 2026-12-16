import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccessKeys } from "../../../../src/components/settings/AccessKeys";
import { api, ApiError } from "../../../../src/services/api";

vi.mock("../../../../src/services/api", async (original) => ({
  ApiError: (await original<typeof import("../../../../src/services/api")>()).ApiError,
  api: { keys: { list: vi.fn(), create: vi.fn(), revoke: vi.fn() } },
}));

const PHONE = { id: "1a2b3c4d", label: "phone", createdAt: "2026-12-16T10:00:00.000Z" };
const NEW_KEY = `adj_${"7".repeat(64)}`;

const show = () => render(<AccessKeys isActive />);

describe("access keys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.keys.list).mockResolvedValue([PHONE]);
    vi.mocked(api.keys.revoke).mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn() }, configurable: true });
  });

  it("should list what the keys are for, and never the keys", async () => {
    show();

    expect(await screen.findByText("phone")).toBeTruthy();
    expect(screen.getByText(/1a2b3c4d/)).toBeTruthy();
  });

  it("should say that no other device can come in while there is no key", async () => {
    vi.mocked(api.keys.list).mockResolvedValue([]);
    show();

    expect(await screen.findByText(/no other device can reach Adjutant/i)).toBeTruthy();
  });

  it("should show a new key once, with where to enter it", async () => {
    vi.mocked(api.keys.create).mockResolvedValue({ key: NEW_KEY, id: "9f8e7d6c", label: "laptop", createdAt: PHONE.createdAt });
    show();
    await screen.findByText("phone");

    fireEvent.change(screen.getByLabelText(/name of the new key/i), { target: { value: "laptop" } });
    fireEvent.click(screen.getByRole("button", { name: /make key/i }));

    expect(await screen.findByText(NEW_KEY)).toBeTruthy();
    expect(api.keys.create).toHaveBeenCalledWith("laptop");
    expect(screen.getByText(/only shown now/i)).toBeTruthy();
    expect(api.keys.list).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: /done/i }));
    expect(screen.queryByText(NEW_KEY)).toBeNull();
  });

  it("should revoke a key after asking", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    show();
    await screen.findByText("phone");

    fireEvent.click(screen.getByRole("button", { name: /revoke phone/i }));

    await waitFor(() => { expect(api.keys.revoke).toHaveBeenCalledWith("1a2b3c4d"); });
    expect(confirm).toHaveBeenCalled();
  });

  it("should only offer keys on the computer where Adjutant runs", async () => {
    vi.mocked(api.keys.list).mockRejectedValue(new ApiError("FORBIDDEN", "Only there", undefined, 403));
    show();

    expect(await screen.findByText(/made and revoked on the computer where Adjutant runs/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /make key/i })).toBeNull();
  });
});
