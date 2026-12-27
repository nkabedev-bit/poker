/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BlindsEditor } from "@/components/admin/blinds-editor";
import { SettingsForm } from "@/components/admin/settings-form";
import { defaultTournamentExtras, mergeTournamentExtras } from "@/lib/tournament-extras-shared";
import type { BlindLevel, Tournament } from "@/lib/timer/types";

const tournament: Tournament = {
  id: "tournament-1",
  logoUrl: null,
  name: "Friday Poker",
  publicToken: "public-token",
  registrationMinutes: 120,
  registrationStatus: "open",
  startingStack: 10000,
};

const blindLevel: BlindLevel = {
  ante: 0,
  bigBlind: 200,
  breakDurationSeconds: null,
  durationSeconds: 1200,
  id: "level-1",
  isBreak: false,
  levelOrder: 1,
  reentryCloses: false,
  smallBlind: 100,
};

describe("re-entry settings UI", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("offers Bounty special only for standard bounty, with manual nicknames, suggestions and a higher price", async () => {
    const fetchNicknames = vi.fn(async () => Response.json(["Ace High"]));
    vi.stubGlobal("fetch", fetchNicknames);
    const { container } = render(<SettingsForm
      action={vi.fn()} tournament={tournament} publicUrl="/screen/demo"
      extras={mergeTournamentExtras({ pts: {
        bountyPoints: 5, bountyTemplates: [{ id: "ten", name: "Обычный", bountyPoints: 10 }],
        presetTemplates: { bounty: { bounty: "Обычный", places: null } },
      } })}
    />);
    const form = container.querySelector("form")!;
    expect(screen.queryByLabelText("Bounty special")).toBeNull();
    fireEvent.change(screen.getByLabelText("Тип турнира"), { target: { value: "bounty" } });
    const toggle = screen.getByLabelText("Bounty special");
    expect(screen.queryByLabelText("Ники игроков")).toBeNull();
    fireEvent.click(toggle);
    const names = screen.getByLabelText<HTMLInputElement>("Ники игроков");
    const points = screen.getByLabelText<HTMLInputElement>(/Награда за выбивание/);
    expect(names.checkValidity()).toBe(false);
    expect(points.checkValidity()).toBe(false);
    fireEvent.change(names, { target: { value: "!!!" } });
    expect(names.checkValidity()).toBe(false);
    fireEvent.change(names, { target: { value: "Новый гость, ace" } });
    fireEvent.click(await screen.findByRole("button", { name: "Ace High" }));
    expect(names.value).toBe("Новый гость, Ace High, ");
    expect(names.checkValidity()).toBe(true);
    fireEvent.change(points, { target: { value: "10" } });
    expect(points.checkValidity()).toBe(false);
    fireEvent.change(points, { target: { value: "50" } });
    expect(points.checkValidity()).toBe(true);
    expect(new FormData(form).get("bountySpecial")).toBe("yes");
    fireEvent.click(toggle);
    expect(new FormData(form).has("bountySpecialPoints")).toBe(false);
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Тип баунти"), { target: { value: "progressive" } });
    expect(screen.queryByLabelText("Bounty special")).toBeNull();
    expect(new FormData(form).has("bountySpecialNicknames")).toBe(false);
  });

  it("keeps the scoring method after an award but lets the desk reprice the next knockout", () => {
    const { container } = render(<SettingsForm
      action={vi.fn()} tournament={tournament} publicUrl="/screen/demo"
      extras={mergeTournamentExtras({
        settings: { isBounty: true, bountyType: "standard", bountySpecial: { nicknames: ["Ace"], points: 50 } },
        players: [{ name: "Winner", bountyCount: 1, mysteryBountyPoints: 50 }],
      })}
    />);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Bounty special/ }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Награда за выбивание/), { target: { value: "75" } });
    const data = new FormData(container.querySelector("form")!);
    expect(data.get("bountySpecial")).toBe("yes");
    expect(data.get("bountySpecialPoints")).toBe("75");
    expect(data.get("bountySpecialNicknames")).toBe("Ace");
  });

  it("loads the saved fun game setting and allows it to be cleared", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={mergeTournamentExtras({ settings: { funGame: true } })}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: "Фан игра" });
    const form = container.querySelector("form")!;
    expect(checkbox.checked).toBe(true);
    expect(new FormData(form).get("funGame")).toBe("yes");

    fireEvent.click(checkbox);
    expect(new FormData(form).has("funGame")).toBe(false);
  });

  it("shows max re-entry count only when re-entry is enabled", () => {
    render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    expect(screen.getByLabelText<HTMLSelectElement>(/включить ре-энтри/i).value).toBe("no");
    expect(screen.queryByLabelText(/кол-во ре-энтри/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/включить ре-энтри/i), {
      target: { value: "yes" },
    });

    expect(screen.getByLabelText<HTMLInputElement>(/кол-во ре-энтри/i).value).toBe("1");
  });

  it("submits the number of tables, final blind template and final stack for Shotout", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={mergeTournamentExtras({
          blindTemplates: [{ id: "shotout-final", levels: [blindLevel], name: "Финал" }],
        })}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    expect(screen.queryByLabelText("Формат турнира")).toBeNull();
    fireEvent.change(screen.getByLabelText("Тип турнира"), { target: { value: "shotout" } });
    const tables = screen.getByLabelText<HTMLSelectElement>("Количество столов");
    expect(Array.from(tables.options, ({ value }) => value)).toEqual(["3", "4"]);
    fireEvent.change(tables, { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/блайнды финала shotout/i), { target: { value: "shotout-final" } });
    fireEvent.change(screen.getByLabelText("Стек на игрока в финале"), { target: { value: "50000" } });

    const formData = new FormData(container.querySelector("form")!);
    expect(formData.get("tournamentPreset")).toBe("");
    expect(formData.get("tournamentFormat")).toBe("shotout");
    expect(formData.get("tablesCount")).toBe("4");
    expect(formData.get("shotoutFinalTemplate")).toBe("shotout-final");
    expect(formData.get("shotoutFinalStack")).toBe("50000");
  });

  it("recognizes a saved Shotout even when an older tournament preset is still recorded", () => {
    render(
      <SettingsForm
        action={vi.fn()}
        extras={mergeTournamentExtras({
          blindTemplates: [{ id: "shotout-final", levels: [blindLevel], name: "Финал" }],
          settings: {
            tournamentFormat: "shotout",
            tournamentPreset: "bounty",
            shotoutFinal: { levels: [blindLevel], stack: 50000, templateId: "shotout-final" },
          },
        })}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    expect(screen.getByLabelText<HTMLSelectElement>("Тип турнира").value).toBe("shotout");
    expect(screen.getByLabelText<HTMLInputElement>("Стек на игрока в финале").value).toBe("50000");
  });

  it("keeps an older preset and separately chosen rules until the admin picks a new type", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={mergeTournamentExtras({
          settings: { tournamentFormat: "deepstack", tournamentPreset: "bounty" },
        })}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );
    const type = screen.getByLabelText<HTMLSelectElement>("Тип турнира");
    const form = container.querySelector("form")!;

    expect(type.selectedOptions[0].textContent).toBe("Текущие настройки");
    expect(new FormData(form).get("tournamentPreset")).toBe("bounty");
    expect(new FormData(form).get("tournamentFormat")).toBe("deepstack");

    fireEvent.change(type, { target: { value: "regular" } });

    expect(new FormData(form).get("tournamentPreset")).toBe("");
    expect(new FormData(form).get("tournamentFormat")).toBe("regular");
  });

  it("autofills every field when the PHOENIX preset is picked", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    fireEvent.change(screen.getByLabelText(/тип турнира/i), {
      target: { value: "phoenix" },
    });

    const formData = new FormData(container.querySelector("form")!);
    expect(formData.get("tournamentFormat")).toBe("phoenix");
    expect(formData.get("tournamentPreset")).toBe("phoenix");
    expect(screen.getByLabelText<HTMLSelectElement>(/тип баунти/i).value).toBe("off");
    expect(screen.getByLabelText<HTMLSelectElement>(/добавить аддон/i).value).toBe("no");
    expect(screen.getByLabelText<HTMLSelectElement>(/включить ре-энтри/i).value).toBe("yes");
    expect(screen.getByLabelText<HTMLInputElement>(/кол-во ре-энтри/i).value).toBe("1");
    // The picked type is kept: it is what names the tournament (and its winner's medal).
    expect(screen.getByLabelText<HTMLSelectElement>(/тип турнира/i).value).toBe("phoenix");
  });

  it("shows and submits the editable chip amount only when addons are enabled", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={mergeTournamentExtras({ settings: { addonChips: 8500 } })}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );
    const form = container.querySelector("form")!;
    const toggle = screen.getByLabelText("Добавить аддон");

    expect(new FormData(form).has("addonChips")).toBe(false);
    fireEvent.change(toggle, { target: { value: "yes" } });
    const amount = screen.getByLabelText<HTMLInputElement>("Фишек за аддон");
    expect(amount.value).toBe("8500");
    expect(amount.required).toBe(true);

    fireEvent.change(amount, { target: { value: "12000" } });
    expect(new FormData(form).get("addonChips")).toBe("12000");
    fireEvent.change(toggle, { target: { value: "no" } });
    expect(screen.queryByLabelText("Фишек за аддон")).toBeNull();
    expect(new FormData(form).has("addonChips")).toBe(false);
  });

  it("autofills every field when the DEEP STACK preset is picked", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    fireEvent.change(screen.getByLabelText(/тип турнира/i), {
      target: { value: "deepstack" },
    });

    expect(new FormData(container.querySelector("form")!).get("tournamentFormat")).toBe("deepstack");
    expect(screen.getByLabelText<HTMLSelectElement>(/добавить аддон/i).value).toBe("no");
    expect(screen.getByLabelText<HTMLSelectElement>(/включить ре-энтри/i).value).toBe("yes");
    expect(screen.getByLabelText<HTMLInputElement>(/кол-во ре-энтри/i).value).toBe("3");
  });

  it("keeps manual edits after a preset was applied", () => {
    render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    fireEvent.change(screen.getByLabelText(/тип турнира/i), {
      target: { value: "deepstack" },
    });
    fireEvent.change(screen.getByLabelText(/кол-во ре-энтри/i), {
      target: { value: "4" },
    });

    expect(screen.getByLabelText<HTMLInputElement>(/кол-во ре-энтри/i).value).toBe("4");
  });

  it("puts the bounty type and the starting stack of the picked preset into the form", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    fireEvent.change(screen.getByLabelText(/тип турнира/i), {
      target: { value: "progressive" },
    });

    expect(screen.getByLabelText<HTMLSelectElement>(/тип баунти/i).value).toBe("progressive");
    expect(new FormData(container.querySelector("form")!).get("tournamentFormat")).toBe("regular");
    expect(screen.getByLabelText<HTMLSelectElement>(/добавить аддон/i).value).toBe("yes");
    expect(container.querySelector<HTMLInputElement>('input[name="startingStack"]')?.value).toBe("2000");
  });

  it("switches the format to FREEROLL when the freeroll preset is picked", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    fireEvent.change(screen.getByLabelText(/тип турнира/i), {
      target: { value: "freeroll" },
    });

    expect(new FormData(container.querySelector("form")!).get("tournamentFormat")).toBe("freeroll");
    expect(screen.getByLabelText<HTMLSelectElement>(/тип баунти/i).value).toBe("off");
  });

  it("allows logo files up to 4 MB", async () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    expect(screen.getByText("PNG до 4 MB")).toBeTruthy();

    const input = container.querySelector<HTMLInputElement>('input[name="logo"]');
    expect(input).not.toBeNull();

    const file = new File([new Uint8Array(4 * 1024 * 1024)], "logo.png", {
      type: "image/png",
    });

    fireEvent.change(input!, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("Выбран: logo.png")).toBeTruthy();
    });

    expect(container.querySelector('input[name="logoDataUrl"]')).toBeNull();
  });

  it("rejects logo files larger than 4 MB", () => {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={defaultTournamentExtras}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );

    const input = container.querySelector<HTMLInputElement>('input[name="logo"]');
    expect(input).not.toBeNull();

    const file = new File([new Uint8Array(4 * 1024 * 1024 + 1)], "large-logo.png", {
      type: "image/png",
    });

    fireEvent.change(input!, { target: { files: [file] } });

    expect(screen.getByText("Файл больше 4 MB")).toBeTruthy();
  });

  it("hides re-entry cutoff controls when re-entry is disabled", () => {
    render(
      <BlindsEditor
        blindTemplates={[]}
        levels={[blindLevel]}
        reentryEnabled={false}
        saveBlindTemplate={vi.fn()}
        saveLevels={vi.fn()}
      />,
    );

    expect(screen.queryByText(/конец ре-энтри/i)).toBeNull();
    expect(screen.queryByLabelText(/конец ре-энтри/i)).toBeNull();
  });

  it("reorders blind levels and breaks with drag and drop", () => {
    const breakLevel: BlindLevel = {
      ...blindLevel,
      ante: null,
      bigBlind: null,
      breakDurationSeconds: 600,
      durationSeconds: 600,
      id: "break-1",
      isBreak: true,
      levelOrder: 2,
      smallBlind: null,
    };
    const secondBlindLevel: BlindLevel = {
      ...blindLevel,
      bigBlind: 400,
      id: "level-2",
      levelOrder: 3,
      smallBlind: 200,
    };

    const { container } = render(
      <BlindsEditor
        blindTemplates={[]}
        levels={[blindLevel, breakLevel, secondBlindLevel]}
        saveBlindTemplate={vi.fn()}
        saveLevels={vi.fn()}
      />,
    );

    const handles = screen.getAllByLabelText(/перетащить/i);
    fireEvent.dragStart(handles[1]);
    fireEvent.dragOver(handles[2]);
    fireEvent.drop(handles[2]);

    const serializedLevels = container.querySelector<HTMLInputElement>('input[name="levels"]');
    expect(serializedLevels).not.toBeNull();

    const nextLevels = JSON.parse(serializedLevels!.value) as BlindLevel[];
    expect(nextLevels.map((level) => level.id)).toEqual(["level-1", "level-2", "break-1"]);
    expect(nextLevels.map((level) => level.levelOrder)).toEqual([1, 2, 3]);
  });
});

// Every ticket is priced straight from the settings, so a preset puts its prices in. A
// freeroll's free seat must not stay behind for the next game: a bounty once went out at
// 0 ₽ because only the freeroll touched the price.
describe("the ticket prices of a preset", () => {
  afterEach(() => {
    cleanup();
  });

  function renderSettings(settings: Partial<typeof defaultTournamentExtras.settings>) {
    render(
      <SettingsForm
        action={vi.fn()}
        extras={{
          ...defaultTournamentExtras,
          settings: { ...defaultTournamentExtras.settings, ...settings },
        }}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );
  }

  function prices() {
    return {
      buyIn: (screen.getByLabelText("Цена билета") as HTMLInputElement).value,
      duoBuyIn: (screen.getByLabelText("Цена билета 1+1") as HTMLInputElement).value,
    };
  }

  it("prices a freeroll: a free seat and no pair", () => {
    renderSettings({ buyIn: 1250, duoBuyIn: 2000 });

    fireEvent.change(screen.getByLabelText(/тип турнира/i), { target: { value: "freeroll" } });

    expect(prices()).toEqual({ buyIn: "0", duoBuyIn: "0" });
  });

  it.each(["regular", "phoenix", "deepstack", "bounty", "progressive", "mystery", "lastchance", "shotout"])(
    "puts the club's prices back when %s is picked after a freeroll",
    (preset) => {
      renderSettings({ buyIn: 0, duoBuyIn: 0, tournamentFormat: "freeroll", tournamentPreset: "freeroll" });

      fireEvent.change(screen.getByLabelText(/тип турнира/i), { target: { value: preset } });

      expect(prices()).toEqual({ buyIn: "1250", duoBuyIn: "2000" });
    },
  );

  it("still lets the admin type a price over the preset", () => {
    renderSettings({ buyIn: 1250, duoBuyIn: 2000 });

    fireEvent.change(screen.getByLabelText(/тип турнира/i), { target: { value: "freeroll" } });
    fireEvent.change(screen.getByLabelText("Цена билета"), { target: { value: "500" } });

    expect(prices()).toEqual({ buyIn: "500", duoBuyIn: "0" });
  });

  it("keeps the saved prices until a preset is picked", () => {
    renderSettings({ buyIn: 1500, duoBuyIn: 2400 });

    expect(prices()).toEqual({ buyIn: "1500", duoBuyIn: "2400" });
  });
});

describe("PTS of the picked tournament type", () => {
  afterEach(() => {
    cleanup();
  });

  const extrasWithBindings = mergeTournamentExtras({
    pts: {
      bountyTemplates: [{ bountyPoints: 30, id: "b1", name: "30pts" }],
      placeTemplates: [{ id: "p1", name: "mystery summer 27", placePoints: [550, 440] }],
      presetTemplates: {
        bounty: { bounty: "30pts" },
        mystery: { bounty: "30pts", places: "mystery summer 27" },
      },
    },
    settings: { pointsGuarantee: 3750, tournamentPreset: "bounty" },
  });

  function renderForm() {
    const { container } = render(
      <SettingsForm
        action={vi.fn()}
        extras={extrasWithBindings}
        publicUrl="/screen/demo"
        tournament={tournament}
      />,
    );
    return () => container.querySelector('input[name="applyPresetPts"]');
  }

  it("does not touch the rating when the settings are saved without picking a type", () => {
    const applyFlag = renderForm();

    expect(applyFlag()).toBeNull();
    expect(screen.queryByText(/рейтинг PTS/i)).toBeNull();
  });

  it("applies the standard bounty template when its type is picked", () => {
    const applyFlag = renderForm();
    const guarantee = screen.getByRole("spinbutton", { name: /гарантия очков/i }) as HTMLInputElement;
    expect(guarantee.value).toBe("3750");
    fireEvent.change(guarantee, { target: { value: "5000" } });

    fireEvent.change(screen.getByLabelText(/тип турнира/i), { target: { value: "bounty" } });

    expect(applyFlag()).not.toBeNull();
    expect(guarantee.value).toBe("5000");
    expect(screen.getByText(/Шаблон обычного баунти — «30pts»/)).toBeTruthy();
  });

  it("does not apply PTS templates for Mystery even though they are saved", () => {
    const applyFlag = renderForm();

    fireEvent.change(screen.getByLabelText(/тип турнира/i), { target: { value: "mystery" } });

    expect(applyFlag()).toBeNull();
    expect(screen.queryByText(/Шаблон обычного баунти/)).toBeNull();
  });

  it("sends no flag when the ordinary type is picked", () => {
    const applyFlag = renderForm();

    fireEvent.change(screen.getByLabelText(/тип турнира/i), { target: { value: "regular" } });

    expect(applyFlag()).toBeNull();
  });
});
