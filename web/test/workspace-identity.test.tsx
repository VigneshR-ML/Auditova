import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IdentityAvatar, workspaceIdentityFor } from "@/app/_components/workspace-identity";

describe("workspace identity", () => {
  it("uses a verified profile name when one is available", () => {
    expect(
      workspaceIdentityFor({
        email: "researcher@example.com",
        user_metadata: { full_name: "Morgan Lee" },
      }),
    ).toEqual({ name: "Morgan Lee", email: "researcher@example.com", initials: "ML" });
  });

  it("renders an accessible avatar from an email fallback", () => {
    const identity = workspaceIdentityFor({ email: "jordan.chen@example.com" });
    render(<IdentityAvatar identity={identity} />);
    expect(screen.getByLabelText("jordan.chen account")).toHaveTextContent("JC");
  });
});
