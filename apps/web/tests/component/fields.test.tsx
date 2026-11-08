/** T077a — text inputs reject unpaired surrogates (rule 11, FR-084). */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OptionalTextField, TextField } from "@/components/properties/fields";

const LONE = "\uD800";

describe("text fields and well-formed Unicode", () => {
  it("TextField shows an error and does not commit text with an unpaired surrogate", () => {
    const onCommit = vi.fn(() => null);
    render(<TextField label="Table name" value="orders" onCommit={onCommit} />);
    const input = screen.getByRole("textbox", { name: "Table name" });
    fireEvent.change(input, { target: { value: `ord${LONE}ers` } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/invalid Unicode/i);
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("OptionalTextField (defaults, optional names) rejects it too, but accepts emoji", () => {
    const onCommit = vi.fn(() => null);
    render(<OptionalTextField label="Default" value={null} onCommit={onCommit} />);
    const input = screen.getByRole("textbox", { name: "Default" });
    fireEvent.change(input, { target: { value: `'${LONE}'` } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "'😀'" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith("'😀'");
  });
});
