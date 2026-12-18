// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Alert, OverdueBadge } from "./ui";

describe("ui components", () => {
  it("announces an error alert assertively", () => {
    render(<Alert kind="error">Something broke</Alert>);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Something broke");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
  });

  it("renders the overdue badge", () => {
    render(<OverdueBadge />);
    expect(screen.getByText("Overdue")).toBeTruthy();
  });
});
