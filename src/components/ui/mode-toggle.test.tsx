// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "next-themes";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ModeToggle } from "./mode-toggle";

// jsdom does not implement matchMedia; next-themes reads it for System mode.
beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.className = "";
});

function renderToggle() {
  return render(
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem storageKey="campusflow.theme">
      <ModeToggle />
    </ThemeProvider>,
  );
}

async function waitMount() {
  // next-themes populates the state in an effect, so wait a microtask tick.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("ModeToggle", () => {
  it("offers Light, Dark and System and switches between them", async () => {
    renderToggle();
    await waitMount();

    // Starts on Light: the trigger is labelled (Light).
    const trigger = screen.getByRole("button", { name: /change theme/i });
    expect(trigger).toHaveAccessibleName("Change theme (Light)");

    fireEvent.click(trigger);
    const darkItem = screen.getByRole("menuitem", { name: /dark/i });
    fireEvent.click(darkItem);
    await waitMount();

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(screen.getByRole("button", { name: /change theme/i })).toHaveAccessibleName("Change theme (Dark)");

    fireEvent.click(screen.getByRole("button", { name: /change theme/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /system/i }));
    await waitMount();
    expect(screen.getByRole("button", { name: /change theme/i })).toHaveAccessibleName(/\(System\)/);
  });

  it("persists the choice in localStorage under the shared key", async () => {
    renderToggle();
    await waitMount();
    fireEvent.click(screen.getByRole("button", { name: /change theme/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /dark/i }));
    await waitMount();
    expect(window.localStorage.getItem("campusflow.theme")).toBe("dark");
  });
});
