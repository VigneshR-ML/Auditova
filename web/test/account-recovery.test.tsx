import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { auth } = vi.hoisted(() => ({ auth: { getUser: vi.fn(), resetPasswordForEmail: vi.fn(), resend: vi.fn(), updateUser: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({ isSupabaseConfigured: () => true, getSupabaseBrowserClient: () => ({ auth }) }));
import { AccountRecovery } from "@/app/_components/account-recovery";

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  auth.resend.mockResolvedValue({ error: null });
  auth.updateUser.mockResolvedValue({ error: null });
});

it("requests a recovery email with a same-origin callback and prevents repeated sends", async () => {
  render(<AccountRecovery />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "owner@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send recovery email" }));
  await screen.findByRole("status");
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("owner@example.com", { redirectTo: `${window.location.origin}/auth/callback?next=/auth/reset` });
  expect(screen.getByRole("button", { name: /Try again in/ })).toBeDisabled();
});

it("resends account confirmation without claiming the account exists", async () => {
  render(<AccountRecovery />);
  fireEvent.click(screen.getByRole("button", { name: "Need a new account confirmation email?" }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "owner@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Resend confirmation" }));
  expect(await screen.findByRole("status")).toHaveTextContent("If this address is eligible");
  expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email: "owner@example.com", options: { emailRedirectTo: `${window.location.origin}/auth/callback` } });
});

it("blocks an expired recovery session", async () => {
  auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  render(<AccountRecovery reset />);
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Update password" })).toBeDisabled();
  expect(auth.updateUser).not.toHaveBeenCalled();
});

it("validates matching passwords before updating the authenticated account", async () => {
  render(<AccountRecovery reset />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Update password" })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password-123" } });
  fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "different-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Update password" }));
  await screen.findByRole("alert");
  expect(auth.updateUser).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "new-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Update password" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Your password has been updated.");
  expect(auth.updateUser).toHaveBeenCalledWith({ password: "new-password-123" });
});
