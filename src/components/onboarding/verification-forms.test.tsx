// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axeViolations } from "@/test/axe";
import { StaffVerificationForm, StudentVerificationForm } from "./verification-forms";

function fill(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("StudentVerificationForm", () => {
  it("is accessible", async () => {
    const { container } = render(<StudentVerificationForm onSubmit={vi.fn()} onBack={vi.fn()} />);
    expect(await axeViolations(container)).toEqual([]);
  });

  it("validates before submitting and focuses the first invalid field", async () => {
    const onSubmit = vi.fn();
    render(<StudentVerificationForm onSubmit={onSubmit} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit for verification" }));
    expect(await screen.findByText("Check the highlighted fields.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Full name/)).toHaveFocus();
    expect(screen.getByLabelText(/^Full name/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Please confirm to continue")).toBeInTheDocument();
  });

  it("submits normalised details and shows server field errors", async () => {
    const onSubmit = vi.fn(async () => ({ fields: { institutionalEmail: "Use your institutional email address" } }));
    render(<StudentVerificationForm onSubmit={onSubmit} onBack={vi.fn()} />);
    fill(/^Full name/, "Amara Okafor");
    fill(/^Student number/, "U2023/1234");
    fill(/^Institutional email/, " Amara@Uni.EDU ");
    fill(/^Programme/, "BSc Computer Science");
    fireEvent.change(screen.getByLabelText(/^Year of study/), { target: { value: "3" } });
    fireEvent.click(screen.getByLabelText(/I confirm these details are accurate/));
    fireEvent.click(screen.getByRole("button", { name: "Submit for verification" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: "Amara Okafor", institutionalEmail: "amara@uni.edu", yearOfStudy: "3", consent: true }),
    );
    expect(await screen.findByText("Use your institutional email address")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Institutional email/)).toHaveFocus();
  });
});

describe("StaffVerificationForm", () => {
  it("is accessible and asks for staff details only", async () => {
    const { container } = render(<StaffVerificationForm onSubmit={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getByLabelText(/^Staff number/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Student number/)).not.toBeInTheDocument();
    expect(container.querySelector("[name=role], [name=roles], [name=accessState]")).toBeNull(); // no self-selected privileges
    expect(await axeViolations(container)).toEqual([]);
  });
});
