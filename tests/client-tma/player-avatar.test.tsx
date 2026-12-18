/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerAvatar } from "@/app/client/_components/player-avatar";

const STORED = "https://project.supabase.co/storage/v1/object/public/player-avatars/thumbs/42.webp?v=7";
const ANIMATION = STORED.replace("thumbs/", "") + "&animated=1";

describe("PlayerAvatar", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("loads a stored photo from the club's own domain", () => {
    render(<PlayerAvatar name="kabedev" photoUrl={STORED} />);

    const photo = screen.getByRole("presentation", { hidden: true });
    expect(photo.getAttribute("src")).toBe("/media/player-avatars/thumbs/42.webp?v=7");
  });

  it("wears the initials when there is no photo", () => {
    render(<PlayerAvatar name="kabedev" />);

    expect(screen.getByText("KA")).toBeTruthy();
  });

  it("plays only on request, respects reduced motion and falls back to the still", () => {
    const { container } = render(<PlayerAvatar name="Player" photoUrl={STORED} animationUrl={ANIMATION} />);
    const source = container.querySelector("source");
    expect(source?.media).toBe("(prefers-reduced-motion: no-preference)");
    expect(source?.srcset).toBe("/media/player-avatars/42.webp?v=7&animated=1");
    fireEvent.error(screen.getByRole("presentation", { hidden: true }));
    expect(container.querySelector("source")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/thumbs/42.webp");
  });

  it("retries a failed animation twice, keeping the still between attempts and afterwards", () => {
    vi.useFakeTimers();
    const { container } = render(<PlayerAvatar name="Player" photoUrl={STORED} animationUrl={ANIMATION} />);
    const tried = new Set<string>();
    for (const delay of [1000, 3000, 60000]) {
      const source = container.querySelector("source")!;
      expect(source.media).toBe("(prefers-reduced-motion: no-preference)");
      expect(source.srcset).toContain("/media/player-avatars/42.webp?v=7&animated=1");
      tried.add(source.srcset);
      fireEvent.error(container.querySelector("img")!);
      act(() => vi.advanceTimersByTime(delay - 1));
      expect(container.querySelector("source")).toBeNull();
      expect(container.querySelector("img")?.getAttribute("src")).toContain("/thumbs/42.webp");
      act(() => vi.advanceTimersByTime(1));
    }
    expect(tried.size).toBe(3);
    expect(container.querySelector("source")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("recovers even when the still also fails, and cancels retries on a new upload", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<PlayerAvatar name="Player" photoUrl={STORED} animationUrl={ANIMATION} />);
    fireEvent.error(container.querySelector("img")!);
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("PL")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(container.querySelector("source")).toBeTruthy();
    fireEvent.error(container.querySelector("img")!);
    rerender(<PlayerAvatar name="Player" photoUrl={STORED} animationUrl={ANIMATION.replace("v=7", "v=8")} />);
    expect(vi.getTimerCount()).toBe(0);
    expect(container.querySelector("source")?.srcset).toBe("/media/player-avatars/42.webp?v=8&animated=1");
  });

  it("wears the initials when the photo will not load", () => {
    render(<PlayerAvatar name="kabedev" photoUrl={STORED} />);

    fireEvent.error(screen.getByRole("presentation", { hidden: true }));

    expect(screen.queryByRole("presentation", { hidden: true })).toBeNull();
    expect(screen.getByText("KA")).toBeTruthy();
  });

  // A player who uploads a new photo gets a new address; it deserves its own try.
  it("tries a new photo even after the old one failed", () => {
    const { rerender } = render(<PlayerAvatar name="kabedev" photoUrl={STORED} />);
    fireEvent.error(screen.getByRole("presentation", { hidden: true }));

    rerender(<PlayerAvatar name="kabedev" photoUrl={STORED.replace("v=7", "v=8")} />);

    expect(screen.getByRole("presentation", { hidden: true }).getAttribute("src")).toBe(
      "/media/player-avatars/thumbs/42.webp?v=8",
    );
  });
});
