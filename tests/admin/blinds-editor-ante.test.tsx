/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BlindsEditor } from "@/components/admin/blinds-editor";
import type { BlindLevel, BlindTemplate } from "@/lib/timer/types";

const blindLevel: BlindLevel = {
  ante: 200,
  bigBlind: 200,
  breakDurationSeconds: null,
  durationSeconds: 1200,
  id: "level-1",
  isBreak: false,
  levelOrder: 1,
  reentryCloses: false,
  smallBlind: 100,
};

function renderEditor(levels: BlindLevel[], blindTemplates: BlindTemplate[] = []) {
  const { container } = render(
    <BlindsEditor
      blindTemplates={blindTemplates}
      levels={levels}
      saveBlindTemplate={vi.fn()}
      saveLevels={vi.fn()}
    />,
  );

  return () => {
    const input = container.querySelector<HTMLInputElement>('form.be2-form input[name="levels"]');
    return JSON.parse(input!.value) as BlindLevel[];
  };
}

describe("blinds editor ante", () => {
  afterEach(() => {
    cleanup();
  });

  it("puts the big blind the admin types into the ante", () => {
    const savedLevels = renderEditor([blindLevel]);

    fireEvent.change(screen.getByLabelText("Большой блайнд"), { target: { value: "300" } });

    expect(screen.getByLabelText<HTMLInputElement>("Анте").value).toBe("300");
    expect(savedLevels()[0]).toMatchObject({ ante: 300, bigBlind: 300 });
  });

  it("keeps an ante the admin corrected when the big blind changes again", () => {
    const savedLevels = renderEditor([blindLevel]);

    fireEvent.change(screen.getByLabelText("Анте"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Большой блайнд"), { target: { value: "400" } });

    expect(savedLevels()[0]).toMatchObject({ ante: 150, bigBlind: 400 });
  });

  it("gives a template saved before the ante column the big blind as its ante", () => {
    const legacyTemplate: BlindTemplate = {
      id: "old",
      name: "Старый",
      levels: [{ ...blindLevel, ante: 0, bigBlind: 600, smallBlind: 300 }],
    };
    const savedLevels = renderEditor([blindLevel], [legacyTemplate]);

    fireEvent.change(screen.getByLabelText("Выбор шаблона блайндов"), { target: { value: "old" } });

    expect(savedLevels()[0]).toMatchObject({ ante: 600, bigBlind: 600 });
  });

  it("adds a level with the ante as big as its big blind", () => {
    const savedLevels = renderEditor([blindLevel]);

    fireEvent.click(screen.getByText("+ Уровень"));

    expect(savedLevels()[1]).toMatchObject({ ante: 400, bigBlind: 400 });
  });
});
