// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Combo } from "../components/Combo";

const ITEMS = [
  { value: "1", label: "מזון" },
  { value: "2", label: "תחבורה" },
  { value: "3", label: "מסעדות" },
];

function Host({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState("");
  return <Combo items={ITEMS} value={value} onChange={setValue} placeholder="חיפוש…" disabled={disabled} clearable />;
}

afterEach(cleanup);

describe("Combo", () => {
  it("opens its list on focus and narrows it as you type", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…");
    fireEvent.focus(input);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    fireEvent.change(input, { target: { value: "מ" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["מזון", "מסעדות"]);
  });

  it("shows the picked label in the field after a pick, and closes", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.mouseDown(screen.getByRole("option", { name: "תחבורה" }));
    expect(input.value).toBe("תחבורה");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("puts the picked label back when what was typed matches nothing and the list is closed", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.mouseDown(screen.getByRole("option", { name: "מזון" }));
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByText("אין תוצאות")).toBeTruthy();
    fireEvent.click(document.body);
    expect(input.value).toBe("מזון");
  });

  it("types over the picked label even when the tap dropped the select-all", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.mouseDown(screen.getByRole("option", { name: "מזון" }));
    fireEvent.focus(input);
    // Nothing selected: the typed letter lands after the label.
    fireEvent.change(input, { target: { value: "מזוןת" } });
    expect(input.value).toBe("ת");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["תחבורה", "מסעדות"]);
  });

  it("takes the first match on Enter", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "תח" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("תחבורה");
  });

  it("moves through matches with the arrow keys and picks the highlighted one on Enter", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "מ" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("מסעדות");
  });

  it("clears the pick with the X button without opening the list", () => {
    render(<Host />);
    const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.mouseDown(screen.getByRole("option", { name: "מזון" }));
    fireEvent.mouseDown(screen.getByLabelText("נקה בחירה"));
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("never shows its list while disabled", () => {
    const { rerender } = render(<Host />);
    fireEvent.focus(screen.getByPlaceholderText("חיפוש…"));
    expect(screen.getAllByRole("option")).toHaveLength(3);
    rerender(<Host disabled />);
    expect(screen.getByPlaceholderText("חיפוש…").getAttribute("aria-expanded")).toBe("false");
  });

  it("grows the list to fill available room after the dialog scrolls the field up", () => {
    const origInnerHeight = window.innerHeight;
    const origVV = window.visualViewport;
    const vv = new EventTarget() as VisualViewport & { height: number; offsetTop: number };
    Object.defineProperties(vv, {
      height: { value: 874, writable: true, configurable: true },
      offsetTop: { value: 0, writable: true, configurable: true },
    });
    Object.defineProperty(window, "innerHeight", { value: 874, configurable: true });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    try {
      const { container } = render(
        <dialog open>
          <Host />
        </dialog>,
      );
      const dlg = container.querySelector("dialog")!;
      const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
      let inputBottom = 287;
      input.getBoundingClientRect = () => ({ bottom: inputBottom, top: inputBottom - 50, left: 0, right: 300, width: 300, height: 50, x: 0, y: inputBottom - 50, toJSON: () => ({}) });

      fireEvent.focus(input);
      const list = screen.getByRole("listbox");

      // Keyboard slides in before the dialog has scrolled the input to the top.
      vv.height = 490;
      vv.dispatchEvent(new Event("resize"));
      expect(list.style.maxHeight).toBe("187px");

      // revealField scrolls the dialog so the input moves near the top of the screen.
      inputBottom = 112;
      dlg.dispatchEvent(new Event("scroll"));
      expect(list.style.maxHeight).toBe("362px");

      // Visual viewport pans down without firing resize.
      vv.offsetTop = 20;
      vv.dispatchEvent(new Event("scroll"));
      expect(list.style.maxHeight).toBe("382px");
    } finally {
      Object.defineProperty(window, "innerHeight", { value: origInnerHeight, configurable: true });
      Object.defineProperty(window, "visualViewport", { value: origVV, configurable: true });
    }
  });

  it("reserves extra clearance above the iOS keyboard bar and stays within the dialog bottom", () => {
    const origInnerHeight = window.innerHeight;
    const origVV = window.visualViewport;
    const origUA = navigator.userAgent;
    const vv = new EventTarget() as VisualViewport & { height: number; offsetTop: number };
    Object.defineProperties(vv, {
      height: { value: 451, writable: true, configurable: true },
      offsetTop: { value: 0, writable: true, configurable: true },
    });
    Object.defineProperty(window, "innerHeight", { value: 812, configurable: true });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", configurable: true });
    try {
      const { container } = render(
        <dialog open>
          <Host />
        </dialog>,
      );
      const dlg = container.querySelector("dialog")!;
      let dlgBottom = 451;
      dlg.getBoundingClientRect = () => ({ bottom: dlgBottom, top: 0, left: 0, right: 402, width: 402, height: dlgBottom, x: 0, y: 0, toJSON: () => ({}) });
      const input = screen.getByPlaceholderText("חיפוש…") as HTMLInputElement;
      input.getBoundingClientRect = () => ({ bottom: 50, top: 0, left: 0, right: 360, width: 360, height: 50, x: 0, y: 0, toJSON: () => ({}) });

      fireEvent.focus(input);
      const list = screen.getByRole("listbox");

      // With the iOS keyboard up, reserve 52px below the list instead of 16px so the accessory bar cannot clip the last row.
      expect(list.style.maxHeight).toBe("349px");

      // If the dialog's own bottom is higher than visualViewport (e.g. stale offsetTop), clamp to the dialog.
      vv.offsetTop = 30;
      dlgBottom = 420;
      vv.dispatchEvent(new Event("scroll"));
      expect(list.style.maxHeight).toBe("318px");

      // Once the keyboard closes, restore the normal 16px margin.
      vv.offsetTop = 0;
      vv.height = 812;
      dlgBottom = 812;
      vv.dispatchEvent(new Event("resize"));
      expect(list.style.maxHeight).toBe("560px");
    } finally {
      Object.defineProperty(window, "innerHeight", { value: origInnerHeight, configurable: true });
      Object.defineProperty(window, "visualViewport", { value: origVV, configurable: true });
      Object.defineProperty(navigator, "userAgent", { value: origUA, configurable: true });
    }
  });
});
