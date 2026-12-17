/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaffleStrip } from "@/components/public/raffle-strip";
import type { Raffle } from "@/lib/raffle/raffle";
import type { ReelKeyframe, ReelMotion } from "@/lib/raffle/reel-motion";

const PHOTO = "https://club.example/faces/1.jpg";

const DRAW: Raffle = {
  faces: [
    { avatarUrl: PHOTO, name: "kabedev", number: 1 },
    { avatarUrl: null, name: "Козочка", number: 2 },
  ],
  id: "draw-1",
  numbers: [1, 2],
  prize: "manual",
  spinSeconds: 10,
  startedAt: "2026-09-09T18:00:00.000Z",
  winnerName: "Козочка",
  winnerNumber: 2,
};

type Arrival = "loads" | "fails" | "hangs";

/**
 * jsdom never fetches pictures, so the reel's preload is told how each one behaves.
 * A hanging picture is what the hall's wifi did to Cloudflare-served photos: it neither
 * arrives nor fails — until `arriveLate` lets it through.
 */
function stubPictures(arrival: Arrival) {
  const late: Array<() => void> = [];

  class FakeImage {
    onerror: (() => void) | null = null;
    onload: (() => void) | null = null;

    set src(_url: string) {
      if (arrival === "hangs") {
        late.push(() => this.onload?.());
        return;
      }
      queueMicrotask(() => (arrival === "loads" ? this.onload?.() : this.onerror?.()));
    }
  }

  vi.stubGlobal("Image", FakeImage);

  return { arriveLate: () => late.forEach((arrive) => arrive()) };
}

const photos = () => screen.queryAllByRole("presentation", { hidden: true });

describe("RaffleStrip", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("runs the club's photo of a player whose photo arrives", async () => {
    stubPictures("loads");

    render(<RaffleStrip raffle={DRAW} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(photos().length).toBeGreaterThan(0);
    expect(photos()[0].getAttribute("src")).toBe(PHOTO);
  });

  it("loads the winner's animation only after the reel stops", async () => {
    stubPictures("loads");
    const { container } = render(<RaffleStrip raffle={{ ...DRAW, winnerAnimationUrl: "/winner.webp" }} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(container.querySelector('img[src="/winner.webp"]')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(container.querySelectorAll('.raffle-result--shown img[src="/winner.webp"]')).toHaveLength(1);
  });

  it("asks the club's own domain for a photo kept in storage", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    stubPictures("loads");
    const stored: Raffle = {
      ...DRAW,
      faces: [
        {
          avatarUrl:
            "https://project.supabase.co/storage/v1/object/public/player-avatars/1.jpg?v=5",
          name: "kabedev",
          number: 1,
        },
      ],
      numbers: [1],
      winnerName: "kabedev",
      winnerNumber: 1,
    };

    render(<RaffleStrip raffle={stored} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(photos()[0].getAttribute("src")).toBe("/media/player-avatars/1.jpg?v=5");
  });

  // Somebody seated by hand has no account to keep a face on, and a closed Telegram
  // profile hands out no picture — the hall knows them by name anyway.
  it("runs the nickname of a player who has no photo", () => {
    stubPictures("loads");

    render(<RaffleStrip raffle={DRAW} />);

    expect(screen.getAllByText("Козочка").length).toBeGreaterThan(1);
  });

  it("runs the nickname of a player whose photo will not load", async () => {
    stubPictures("fails");

    render(<RaffleStrip raffle={DRAW} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(photos()).toHaveLength(0);
    expect(screen.getAllByText("kabedev").length).toBeGreaterThan(1);
  });

  // A picture popping in mid-flight reads as a broken screen.
  it("keeps the nickname of a photo that arrives after the reel has started", async () => {
    const pictures = stubPictures("hangs");

    render(<RaffleStrip raffle={DRAW} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      pictures.arriveLate();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(photos()).toHaveLength(0);
    expect(screen.getAllByText("kabedev").length).toBeGreaterThan(1);
  });

  // The screen refreshes while the reel turns and hands over a fresh copy of the same
  // draw; the room must still be told who won.
  it("shows the winner even when the screen refreshes mid-spin", async () => {
    stubPictures("loads");
    const { container, rerender } = render(<RaffleStrip raffle={DRAW} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    rerender(<RaffleStrip raffle={structuredClone(DRAW)} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DRAW.spinSeconds * 1000);
    });

    expect(container.querySelector(".raffle-result--shown")).not.toBeNull();
    expect(container.querySelector(".raffle-cell--winner")).not.toBeNull();
  });

  it("runs a new draw from the start", async () => {
    stubPictures("loads");
    const { container, rerender } = render(<RaffleStrip raffle={DRAW} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DRAW.spinSeconds * 1000 + 2000);
    });

    rerender(<RaffleStrip raffle={{ ...DRAW, id: "draw-2" }} />);

    expect(container.querySelector(".raffle-result--shown")).toBeNull();
    expect(screen.getByText("Розыгрыш бесплатной проходки")).toBeTruthy();
  });

  // Draws taken before the reel existed carry numbers and nothing else.
  it("falls back to the numbers of an older draw", () => {
    stubPictures("loads");
    const older: Raffle = { ...DRAW, faces: undefined };

    render(<RaffleStrip raffle={older} />);

    expect(screen.getAllByText("1").length).toBeGreaterThan(0);
    expect(photos()).toHaveLength(0);
  });

  it("names the winner once the reel has stopped", async () => {
    stubPictures("loads");
    const { container } = render(<RaffleStrip raffle={DRAW} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DRAW.spinSeconds * 1000 + 2000);
    });

    expect(container.querySelector(".raffle-result--shown")).not.toBeNull();
    expect(screen.getByText("Победил номер")).toBeTruthy();
    expect(screen.getByText("Бесплатная проходка на следующую игру")).toBeTruthy();
  });
});

describe("RaffleStrip — how the reel runs", () => {
  const CLICKS: ReelMotion = {
    direction: "left",
    firstStopCells: 3,
    landingShift: 0.1,
    style: "clicks",
    travelCells: 40,
  };

  let animate: ReturnType<typeof vi.fn>;

  /** Lets the faces load and the reel start. */
  const startReel = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

  const animation = () =>
    animate.mock.calls[0] as unknown as [ReelKeyframe[], { duration: number; fill: string }];

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    // jsdom has no animation engine; the browser on the hall's laptop does.
    animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: animate,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });

  it("runs the draw's own motion for as long as the draw says", async () => {
    stubPictures("loads");

    render(<RaffleStrip raffle={{ ...DRAW, motion: CLICKS, spinSeconds: 12 }} />);
    await startReel();

    expect(animate).toHaveBeenCalledTimes(1);
    const [keyframes, options] = animation();
    // Off at speed, then three clicks, each after a pause on the card before.
    expect(keyframes).toHaveLength(8);
    expect(options).toEqual({ duration: 12_000, fill: "forwards" });
  });

  // Draws taken before there were five carry no motion.
  it("runs an older draw the way the reel always ran", async () => {
    stubPictures("loads");

    render(<RaffleStrip raffle={DRAW} />);
    await startReel();

    const [keyframes, options] = animation();
    expect(keyframes).toHaveLength(2);
    expect(keyframes[0].easing).toBe("cubic-bezier(0.12, 0.72, 0.06, 1)");
    expect(options.duration).toBe(10_000);
  });

  it("mirrors the reel for a draw run the other way", () => {
    stubPictures("loads");

    const { container } = render(
      <RaffleStrip raffle={{ ...DRAW, motion: { ...CLICKS, direction: "right" } }} />,
    );

    expect(container.querySelector(".raffle-strip--reverse")).not.toBeNull();
  });

  it("stops the reel when the draw is taken off the screen", async () => {
    const cancel = vi.fn();
    animate.mockReturnValue({ cancel });
    stubPictures("loads");

    const { unmount } = render(<RaffleStrip raffle={DRAW} />);
    await startReel();
    unmount();

    expect(cancel).toHaveBeenCalled();
  });
});

describe("RaffleStrip — the scenes", () => {
  const ROOM: Raffle = {
    faces: [1, 2, 3, 4, 5].map((number) => ({
      avatarUrl: null,
      name: `Игрок ${number}`,
      number,
    })),
    id: "scene-1",
    numbers: [1, 2, 3, 4, 5],
    prize: "manual",
    spinSeconds: 11,
    startedAt: "2026-09-25T19:30:00.000Z",
    winnerName: "Игрок 3",
    winnerNumber: 3,
  };

  const run = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  const face = (container: HTMLElement, number: number) =>
    container.querySelector(`[data-number="${number}"]`)?.className ?? "";

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    stubPictures("loads");
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("knocks the room out in the draw's own order and leaves the winner standing", async () => {
    const { container } = render(
      <RaffleStrip raffle={{ ...ROOM, motion: { order: [5, 1, 4, 2], style: "finalTable" } }} />,
    );
    await run(0);
    expect(screen.getByText("Осталось 5")).toBeTruthy();

    await run(1000);
    expect(face(container, 5)).toContain("raffle-face--out");
    expect(face(container, 1)).not.toContain("raffle-face--out");
    expect(screen.getByText("Осталось 4")).toBeTruthy();

    await run(2800);
    // Named in seat order: which name comes first says nothing about who wins.
    expect(screen.getByText("Хедз-ап: Игрок 2 против Игрок 3")).toBeTruthy();
    expect(face(container, 2)).toContain("raffle-face--hu");
    expect(face(container, 3)).toContain("raffle-face--hu");

    await run(2000);
    expect(face(container, 2)).toContain("raffle-face--out");
    expect(face(container, 3)).toContain("raffle-face--win");
    expect(container.querySelector(".raffle-result--shown")).toBeNull();

    await run(800);
    expect(container.querySelector(".raffle-result--shown")).not.toBeNull();
  });

  it("stops the tens first, then picks the number out of that decade", async () => {
    const decadeRoom: Raffle = {
      ...ROOM,
      faces: [3, 12, 21, 22, 27, 35].map((number) => ({
        avatarUrl: null,
        name: `Игрок ${number}`,
        number,
      })),
      motion: { from: [0, 0], style: "slotMachine" },
      numbers: [3, 12, 21, 22, 27, 35],
      winnerName: "Игрок 27",
      winnerNumber: 27,
    };
    const { container } = render(<RaffleStrip raffle={decadeRoom} />);

    expect(screen.getByText("В барабане 6 номеров")).toBeTruthy();
    // No animation engine here, so the drums are simply shown where they stop: the
    // tens on 2, a round before the end of their strip.
    const [tens] = container.querySelectorAll<HTMLElement>(".raffle-slot__strip");
    expect(tens.style.transform).toBe(`translateY(${(-41 * 100) / 60}%)`);

    await run(5000);
    expect(screen.getByText("Десяток 2: номера 21–27")).toBeTruthy();
    expect(screen.queryByText("Игрок 35")).toBeNull();

    await run(5600);
    expect(screen.getByText("Номер 27")).toBeTruthy();
    const rows = within(container.querySelector<HTMLElement>(".raffle-slot__rows")!);
    expect(rows.getByText("Игрок 27").parentElement?.className).toContain("raffle-slot__row--win");
    expect(rows.getByText("Игрок 21").parentElement?.className).toContain("raffle-slot__row--out");

    await run(500);
    expect(container.querySelector(".raffle-result--shown")).not.toBeNull();
  });

  it("hops the light over the draw's faces and rests it on the winner", async () => {
    const { container } = render(
      <RaffleStrip raffle={{ ...ROOM, motion: { hops: [1, 4, 2, 5, 3], style: "spotlight" } }} />,
    );
    await run(0);
    await run(0);
    expect(container.querySelector(".raffle-grid--dark")).not.toBeNull();

    await run(700);
    expect(face(container, 1)).toContain("raffle-face--lit");

    await run(80);
    expect(face(container, 4)).toContain("raffle-face--lit");
    expect(face(container, 1)).not.toContain("raffle-face--lit");

    await run(320);
    expect(face(container, 3)).toContain("raffle-face--lit");

    await run(650);
    expect(container.querySelector(".raffle-grid--dark")).toBeNull();
    expect(face(container, 3)).toContain("raffle-face--win");

    await run(700);
    expect(container.querySelector(".raffle-result--shown")).not.toBeNull();
  });

  it("plays a scene to the end when the screen refreshes mid-run", async () => {
    const draw: Raffle = { ...ROOM, motion: { order: [5, 1, 4, 2], style: "finalTable" } };
    const { container, rerender } = render(<RaffleStrip raffle={draw} />);
    await run(0);
    await run(3000);

    rerender(<RaffleStrip raffle={structuredClone(draw)} />);
    await run(4000);

    expect(container.querySelector(".raffle-result--shown")).not.toBeNull();
  });

  // A screen that has not been reloaded since the scenes arrived keeps the reel it knows;
  // this one meets a scene from some later version.
  it("runs the reel for a scene it does not know", () => {
    const { container } = render(
      <RaffleStrip raffle={{ ...ROOM, motion: { style: "roulette" } as unknown as Raffle["motion"] }} />,
    );

    expect(container.querySelector(".raffle-strip")).not.toBeNull();
  });
});
