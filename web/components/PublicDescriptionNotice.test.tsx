// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DESCRIPTION_HINT_ID, DESCRIPTION_NOTICE_KEY, PublicDescriptionNotice } from "./PublicDescriptionNotice";

describe("PublicDescriptionNotice", () => {
  beforeEach(() => window.localStorage.clear());

  it("always shows the public-description helper text under the expected id", () => {
    render(<PublicDescriptionNotice />);
    const hint = document.getElementById(DESCRIPTION_HINT_ID);
    expect(hint?.textContent).toContain("readable by anyone");
  });

  it("shows the notice once and stays dismissed afterwards", () => {
    const { unmount } = render(<PublicDescriptionNotice />);
    expect(screen.getByRole("note")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("note")).toBeNull();
    expect(window.localStorage.getItem(DESCRIPTION_NOTICE_KEY)).toBe("1");

    unmount();
    render(<PublicDescriptionNotice />);
    expect(screen.queryByRole("note")).toBeNull();
    expect(document.getElementById(DESCRIPTION_HINT_ID)).toBeTruthy();
  });
});
