import { describe, expect, it } from "vitest";
import { drawPlate, insetPolygon, mixColors } from "@/lib/players/plate-shapes";
import { PLATE_FORMS } from "@/lib/players/plates";

const ROW_HEIGHTS = [14, 24, 36, 56];

describe("drawing a plate", () => {
  it("draws every shape at every row height and leaves the nickname room", () => {
    for (const { id } of PLATE_FORMS) {
      for (const height of ROW_HEIGHTS) {
        const drawing = drawPlate(id, "#D2263F", 410, height);

        expect(drawing.layers.length, `${id} at ${height}px`).toBeGreaterThan(0);
        expect(drawing.padLeft, `${id} at ${height}px`).toBeGreaterThanOrEqual(8);
        expect(drawing.padRight, `${id} at ${height}px`).toBeGreaterThan(0);
        // At least half of the row stays free for the badges and the nickname.
        expect(drawing.padLeft + drawing.padRight, `${id} at ${height}px`).toBeLessThan(205);
      }
    }
  });

  it("keeps ornament off a short row and adds it to a tall one", () => {
    const short = drawPlate("quads", "#3C7BE0", 410, 14);
    const tall = drawPlate("quads", "#3C7BE0", 410, 56);

    expect(tall.layers.length).toBeGreaterThan(short.layers.length);
  });

  it("gives champion shapes and the wheel prize the sheen", () => {
    const sheen = (form: Parameters<typeof drawPlate>[0]) =>
      drawPlate(form, "#9A5BD8", 410, 36).layers.some((layer) => layer.sheen);

    expect(sheen("royal_flush")).toBe(true);
    expect(sheen("jackpot")).toBe(true);
    expect(sheen("gatsby")).toBe(false);
    expect(sheen("ludoplate")).toBe(true);
    // Nothing is drawn moving on a row where nothing else is.
    expect(drawPlate("royal_flush", "#9A5BD8", 410, 14).layers.some((layer) => layer.sheen)).toBe(false);
  });

  it("keeps the wheel medallion within its own end at full-table size", () => {
    const short = drawPlate("ludoplate", "#9A5BD8", 410, 16);
    expect(short.layers.at(-1)?.style).toMatchObject({
      backgroundImage: 'url("/plates/ludoplate-wheel.webp")',
      width: "17px",
    });
    expect(short.padRight).toBe(21);
    expect(short.layers.some(({ sheen }) => sheen)).toBe(false);
  });

  it("sets the APC monogram in letters once there is room for it", () => {
    expect(drawPlate("apc", "#000000", 410, 14).monogram).toBeUndefined();
    expect(drawPlate("apc", "#000000", 410, 36).monogram).toBeDefined();
  });

  it("keeps the second-place laurels in proportion and stretches only the middle", () => {
    const [left, middle, right] = drawPlate("apc_second", "#000000", 410, 33).layers;

    expect(left.style).toMatchObject({ height: "33px", left: "0px", width: "19px" });
    expect(right.style).toMatchObject({ left: "338px", width: "72px" });
    expect(middle.style.width).toBe("321px");
  });

  it("lets the championship's cards stand above the frame and keeps the nickname clear of them", () => {
    const drawing = drawPlate("championship", "#000000", 410, 33);
    const [left, middle, right] = drawing.layers;

    expect(left.style).toMatchObject({ height: "33px", top: "0px" });
    expect(middle.style).toMatchObject({ height: "33px", top: "0px" });
    expect(right.style).toMatchObject({ height: "35.38px", top: "-2.37px", width: "81px" });
    expect(drawing.padRight).toBe(85);
  });

  it("fills the row with the visible part of each Giga Ludo image", () => {
    for (const { id } of PLATE_FORMS.filter(({ id }) => id.startsWith("ludoplate_"))) {
      const { layers } = drawPlate(id, "#000000", 410, 86);
      for (const { style } of layers) {
        const zoom = parseFloat(String(style.backgroundSize).split(" ")[1]) / 100;
        expect(zoom * 432 / 724).toBeCloseTo(1);
      }
    }
  });

  it("keeps image ends apart and leaves space for names on tall rows", () => {
    for (const id of ["championship", "championship_captain", "championship_finalist", "apc_second"] as const) {
      const { layers, padLeft, padRight } = drawPlate(id, "#000000", 451, 173);
      expect(parseFloat(String(layers[1].style.width))).toBeGreaterThan(0);
      expect(padLeft + padRight).toBeLessThan(451 / 2);
    }
  });

  it("blends colours and insets outlines exactly", () => {
    expect(mixColors("#ff0000", "#000000", 0.5)).toBe("#800000");
    expect(insetPolygon([[0, 0], [10, 0], [10, 10], [0, 10]], 2)).toEqual([
      [2, 2],
      [8, 2],
      [8, 8],
      [2, 8],
    ]);
  });
});
