import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { publicApiMock, signUpMock } = vi.hoisted(() => ({
  publicApiMock: vi.fn(),
  signUpMock: vi.fn(),
}));

vi.mock("@/lib/public-api", () => ({ publicApi: publicApiMock }));

vi.mock("@/app/_components/auth-provider", () => ({
  useAuth: () => ({
    configured: true,
    signIn: vi.fn(),
    signUp: signUpMock,
  }),
}));

import { AuthPage, PublicHeader } from "@/app/_components/auditova-public";
import { PublicValidationForm } from "@/app/_components/public-validation-form";

const campaign = {
  slug: "weekly-workflow",
  revision: 1,
  problemStatement: "Teams need a dependable workflow.",
  proposedOutcome: "A shared workflow makes the recurring work easier.",
  qualificationQuestion: "Do you own this workflow?",
  responseOptions: ["Yes", "No"],
  allowFeedback: true,
  allowEmail: true,
  allowExplicitCountry: true,
  privacyUrl: "/privacy",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("public validation submission", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", { randomUUID: () => "stable-response-key" });
  });

  it("locks the form in flight and reuses its key for an identical retry", async () => {
    let rejectSubmission: (reason?: unknown) => void = () => undefined;
    const pendingSubmission = new Promise<never>((_, reject) => {
      rejectSubmission = reject;
    });
    publicApiMock
      .mockResolvedValueOnce(campaign)
      .mockImplementation(() => pendingSubmission);

    render(<PublicValidationForm slug={campaign.slug} />);

    const response = await screen.findByLabelText(campaign.qualificationQuestion);
    fireEvent.change(response, { target: { value: "Yes" } });

    const form = response.closest("form")!;
    fireEvent.submit(form);

    await waitFor(() => expect(publicApiMock).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: /submitting response/i })).toBeDisabled();
    expect(response).toBeDisabled();
    expect(screen.getByLabelText("Optional feedback")).toBeDisabled();
    expect(screen.getByPlaceholderText("you@company.com")).toBeDisabled();
    expect(screen.getByPlaceholderText("US")).toBeDisabled();

    fireEvent.submit(form);
    expect(publicApiMock).toHaveBeenCalledTimes(2);

    rejectSubmission(new Error("Temporary failure"));
    await screen.findByRole("alert");

    fireEvent.submit(form);
    await waitFor(() => expect(publicApiMock).toHaveBeenCalledTimes(3));

    const firstSubmission = publicApiMock.mock.calls[1];
    const retry = publicApiMock.mock.calls[2];
    expect(firstSubmission[2]).toBe("stable-response-key");
    expect(retry[2]).toBe(firstSubmission[2]);
    expect(JSON.parse(String(firstSubmission[1].body))).toEqual({
      response: "Yes",
      contactConsent: false,
    });
  });
});

describe("public account and navigation controls", () => {
  it("requires explicit Terms and Privacy acceptance before sign-up", () => {
    render(<AuthPage go={vi.fn()} mode="sign-up" />);

    const acceptance = screen.getByRole("checkbox", { name: /i agree to the terms/i });
    const submit = screen.getByRole("button", { name: /create account/i });
    expect(acceptance).toBeRequired();
    expect(submit).toBeDisabled();
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Privacy Notice" })).toHaveAttribute("href", "/privacy");

    fireEvent.click(acceptance);
    expect(submit).toBeEnabled();
  });

  it("labels the public mobile navigation control with its current state", () => {
    render(<PublicHeader go={vi.fn()} onOpenCommand={vi.fn()} />);

    const menu = screen.getByRole("button", { name: "Open public navigation" });
    expect(menu).toHaveAttribute("aria-controls", "public-navigation");
    expect(menu).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(menu);
    expect(screen.getByRole("button", { name: "Close public navigation" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});
