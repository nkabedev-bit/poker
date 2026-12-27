"use client";

import { useRef, useState } from "react";
import { CopyPublicLinkButton } from "@/components/admin/copy-public-link-button";
import { BountySpecialFields } from "@/components/admin/bounty-special-fields";
import { getBountySpecial, hasBountyAwards } from "@/lib/timer/bounty-special";
import { findPresetPtsTemplates } from "@/lib/pts-rating";
import { TABLE_FORMATS } from "@/lib/tables/seating";
import { MAX_ADDON_CHIPS } from "@/lib/timer/addons";
import { blindAlertSounds } from "@/lib/timer/blind-alert";
import { isTournamentPresetName, TOURNAMENT_PRESET_LABELS, TOURNAMENT_PRESET_NAMES } from "@/lib/timer/tournament-presets";
import type {
  BlindAlertSound,
  BountyType,
  Tournament,
  TournamentExtras,
  TournamentFormat,
  TournamentPresetName,
} from "@/lib/timer/types";

const blindAlertSoundLabels: Record<BlindAlertSound, string> = {
  standard: "Стандартный сигнал",
  double: "Двойной сигнал",
  chime: "Мягкий звонок",
  custom: "Свой сигнал",
  off: "Без звука",
};

type SettingsFormProps = {
  tournament: Tournament;
  extras: TournamentExtras;
  linked?: boolean;
  showScreen?: boolean;
  publicUrl: string;
  action: (formData: FormData) => void | Promise<void>;
};

const maxLogoSize = 4 * 1024 * 1024;
const maxSoundSize = 1024 * 1024;

type BountyMode = "off" | BountyType;
type TournamentType = TournamentPresetName | "regular" | "shotout";

type PresetPrices = {
  /** The ordinary ticket. */
  buyIn: number;
  /** A "1+1": what the pair pays together, half of it each. */
  duoBuyIn: number;
};

/** What the tickets cost at every game the club runs but a freeroll. A "1+1" is 1000 each. */
const CLUB_PRICES: PresetPrices = { buyIn: 1250, duoBuyIn: 2000 };

/** A freeroll: the seat is free and no pair is sold. */
const FREEROLL_PRICES: PresetPrices = { buyIn: 0, duoBuyIn: 0 };

type TournamentPreset = {
  addonEnabled: boolean;
  bountyMode: BountyMode;
  /**
   * The ticket prices of this kind of game. The sheet and the desk price every ticket
   * straight from the settings, so the preset puts them in: a game picked after a
   * freeroll would otherwise have kept its free ticket.
   */
  prices: PresetPrices;
  maxAddons: number;
  maxReentries: number;
  startingStack: number;
  tournamentFormat: TournamentFormat;
};

// Presets for the tournaments the club actually runs. Picking one only PREFILLS the
// fields below — whatever the admin saves last wins, so every value stays editable.
const tournamentPresets: Record<TournamentPresetName, TournamentPreset> = {
  phoenix: {
    addonEnabled: false,
    bountyMode: "off",
    maxAddons: 1,
    maxReentries: 1,
    prices: CLUB_PRICES,
    startingStack: 2000,
    tournamentFormat: "phoenix",
  },
  deepstack: {
    addonEnabled: false,
    bountyMode: "off",
    maxAddons: 1,
    maxReentries: 3,
    prices: CLUB_PRICES,
    startingStack: 4000,
    tournamentFormat: "deepstack",
  },
  bounty: {
    addonEnabled: true,
    bountyMode: "standard",
    maxAddons: 1,
    maxReentries: 3,
    prices: CLUB_PRICES,
    startingStack: 2000,
    tournamentFormat: "regular",
  },
  progressive: {
    addonEnabled: true,
    bountyMode: "progressive",
    maxAddons: 1,
    maxReentries: 2,
    prices: CLUB_PRICES,
    startingStack: 2000,
    tournamentFormat: "regular",
  },
  mystery: {
    addonEnabled: true,
    bountyMode: "mystery",
    maxAddons: 1,
    maxReentries: 3,
    prices: CLUB_PRICES,
    startingStack: 2000,
    tournamentFormat: "regular",
  },
  freeroll: {
    addonEnabled: true,
    bountyMode: "off",
    maxAddons: 1,
    maxReentries: 3,
    prices: FREEROLL_PRICES,
    startingStack: 2000,
    tournamentFormat: "freeroll",
  },
  lastchance: {
    addonEnabled: true,
    bountyMode: "off",
    maxAddons: 1,
    maxReentries: 3,
    prices: CLUB_PRICES,
    startingStack: 2000,
    tournamentFormat: "regular",
  },
};

type LogoUpload = {
  dataUrl: string;
  name: string;
  type: string;
};

export function SettingsForm({
  action,
  extras,
  linked = false,
  showScreen = true,
  publicUrl,
  tournament,
}: SettingsFormProps) {
  const settings = extras.settings;
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [logoUpload, setLogoUpload] = useState<LogoUpload | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);

  const soundInputRef = useRef<HTMLInputElement>(null);
  const [soundFile, setSoundFile] = useState<File | null>(null);
  const [soundError, setSoundError] = useState<string | null>(null);
  const [reentryEnabled, setReentryEnabled] = useState(settings.reentryEnabled);
  // Backward compatible: a tournament saved before this setting existed had cards.
  const [cardsEnabled, setCardsEnabled] = useState(settings.cardsEnabled !== false);
  const [addonEnabled, setAddonEnabled] = useState(settings.addonEnabled);
  const [addonChips, setAddonChips] = useState(String(settings.addonChips || ""));
  const [maxReentries, setMaxReentries] = useState(settings.maxReentries);
  const [maxAddons, setMaxAddons] = useState(settings.maxAddons);
  const [bountyMode, setBountyMode] = useState<BountyMode>(
    settings.isBounty ? settings.bountyType : "off",
  );
  const [startingStack, setStartingStack] = useState(tournament.startingStack);
  // Controlled so that a preset can put its prices in: the price is what makes an entry
  // free now, and a price left over from the last game would bill this one wrong.
  const [buyIn, setBuyIn] = useState(settings.buyIn);
  const [duoBuyIn, setDuoBuyIn] = useState(settings.duoBuyIn);
  const [selectedType, setSelectedType] = useState<TournamentType | null>(null);
  const savedFormat = settings.tournamentFormat ?? "regular";
  const savedPreset = isTournamentPresetName(settings.tournamentPreset) ? settings.tournamentPreset : null;
  // Earlier versions let the desk pick a preset and then override the playing rules.
  const hasSavedOverride = savedFormat !== "shotout" && savedPreset !== null &&
    tournamentPresets[savedPreset].tournamentFormat !== savedFormat;
  const savedType = savedFormat === "shotout" ? savedFormat : savedPreset ?? savedFormat;
  const currentType = selectedType ?? (hasSavedOverride ? "saved" : savedType);
  const presetName = selectedType === null ? savedPreset : isTournamentPresetName(selectedType) ? selectedType : null;
  const tournamentFormat = isTournamentPresetName(selectedType)
    ? tournamentPresets[selectedType].tournamentFormat
    : selectedType ?? savedFormat;
  const isShotout = tournamentFormat === "shotout";
  const presetBounty = isTournamentPresetName(selectedType) && bountyMode === "standard"
    ? findPresetPtsTemplates(extras.pts, selectedType).bounty
    : null;

  function applyTournamentType(name: string) {
    if (name === "regular" || name === "shotout") {
      setSelectedType(name);
      if (!linked) {
        setBuyIn(CLUB_PRICES.buyIn);
        setDuoBuyIn(CLUB_PRICES.duoBuyIn);
      }
      setBountyMode("off");
      return;
    }
    if (!isTournamentPresetName(name)) return;

    setSelectedType(name);
    const preset = tournamentPresets[name];
    setAddonEnabled(preset.addonEnabled);
    setBountyMode(preset.bountyMode);
    setMaxAddons(preset.maxAddons);
    setMaxReentries(preset.maxReentries);
    setReentryEnabled(true);
    if (linked) return;
    setStartingStack(preset.startingStack);
    setBuyIn(preset.prices.buyIn);
    setDuoBuyIn(preset.prices.duoBuyIn);
  }

  function updateLogoUpload(file: File | undefined) {
    setLogoUpload(null);
    setLogoError(null);

    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setLogoError("Выберите изображение PNG");
      return;
    }
    if (file.size > maxLogoSize) {
      setLogoError("Файл больше 4 MB");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        setLogoError("Не удалось прочитать файл");
        return;
      }

      setLogoUpload({
        dataUrl: reader.result,
        name: file.name,
        type: file.type || "image/png",
      });
    };
    reader.onerror = () => setLogoError("Не удалось прочитать файл");
    reader.readAsDataURL(file);
  }

  function updateSoundUpload(file: File | undefined) {
    setSoundFile(null);
    setSoundError(null);

    if (!file) return;
    if (file.size > maxSoundSize) {
      setSoundError("Файл больше 1 MB");
      return;
    }
    setSoundFile(file);
  }

  const previewUrl = logoUpload?.dataUrl ?? tournament.logoUrl;

  return (
    <form action={action} className="poker-panel settings-form">
      <input name="addonMinutes" type="hidden" value={settings.addonMinutes} />
      <input name="registrationMinutes" type="hidden" value={tournament.registrationMinutes} />
      <div className="panel-heading">
        <h2>Настройки турнира</h2>
      </div>
      {linked && <p className="field-help">Название, стек и цены билетов берутся из афиши. Их можно изменить в разделе «Афиши» до посадки игроков.</p>}
      <div className="form-grid">
        <label>
          Название турнира
          <input readOnly={linked} name="name" defaultValue={tournament.name} required />
        </label>
        <label>
          Стартовый стек
          <input
            readOnly={linked}
            name="startingStack"
            type="number"
            min={1}
            value={startingStack}
            onChange={(event) => setStartingStack(Number(event.target.value) || 0)}
            required
          />
        </label>
        <label>
          Гарантия очков
          <input
            name="pointsGuarantee"
            type="number"
            min={0}
            step={1}
            defaultValue={settings.pointsGuarantee}
            required
          />
          <span className="field-help">
            {isShotout
              ? "Минимальный фонд ITP. Каждый уникальный игрок сверх 40 добавляет 100 очков."
              : "Минимальный фонд ITP. После 40 игроков фонд растёт пропорционально числу уникальных участников."}
          </span>
        </label>
        <label>
          ⚡ Тип турнира
          <select
            aria-label="Тип турнира"
            value={currentType}
            onChange={(event) => applyTournamentType(event.target.value)}
          >
            {hasSavedOverride && <option value="saved" disabled>Текущие настройки</option>}
            <option value="regular">Обычный</option>
            {TOURNAMENT_PRESET_NAMES.map((name) => (
              <option key={name} value={name}>{TOURNAMENT_PRESET_LABELS[name]}</option>
            ))}
            <option value="shotout">Shotout</option>
          </select>
          <input type="hidden" name="tournamentPreset" value={presetName ?? ""} />
          <input type="hidden" name="tournamentFormat" value={tournamentFormat} />
          {presetBounty ? (
            <>
              <input name="applyPresetPts" type="hidden" value="yes" />
              <span className="field-help">Шаблон обычного баунти — «{presetBounty.name}»</span>
            </>
          ) : null}
        </label>
        {isShotout && (
          <>
            <label>
              Блайнды финала Shotout
              <select name="shotoutFinalTemplate" defaultValue={settings.shotoutFinal?.templateId ?? ""} required>
                <option value="" disabled>Выберите шаблон</option>
                {extras.blindTemplates.map((template) => (
                  <option key={template.id} value={template.id}>{template.name}</option>
                ))}
              </select>
              {extras.blindTemplates.length === 0 && (
                <span className="field-help">Сохраните шаблон на странице «Блайнды».</span>
              )}
            </label>
            <label>
              Стек на игрока в финале
              <input name="shotoutFinalStack" type="number" min={1} max={2147483647} defaultValue={settings.shotoutFinal?.stack} required />
            </label>
          </>
        )}
        <label>
          🎯 Баунти
          <select
            aria-label="Тип баунти"
            name="bountyMode"
            value={bountyMode}
            onChange={(event) => setBountyMode(event.target.value as BountyMode)}
          >
            <option value="off">Нет</option>
            <option value="standard">Обычный баунти</option>
            <option value="progressive">Progressive Bounty</option>
            <option value="mystery">Mystery Bounty</option>
            <option value="dealer">Dealer Revenge</option>
            <option value="wanted">Wanted Bounty</option>
          </select>
        </label>
        {bountyMode === "standard" && (
          <BountySpecialFields
            basePoints={presetBounty?.bountyPoints ?? extras.pts.bountyPoints}
            initial={getBountySpecial(settings)}
            locked={hasBountyAwards(extras.players)}
            players={extras.players}
          />
        )}
        <label>
          Количество столов
          {isShotout ? (
            <select name="tablesCount" defaultValue={settings.tablesCount === 3 ? 3 : 4}>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          ) : <input name="tablesCount" type="number" min={1} defaultValue={settings.tablesCount} />}
        </label>
        <label>
          Формат стола
          <select name="maxPlayersPerTable" defaultValue={String(settings.maxPlayersPerTable)}>
            {/* A count saved before the formats existed stays selectable until it is changed. */}
            {TABLE_FORMATS.some((format) => format === settings.maxPlayersPerTable) ? null : (
              <option value={settings.maxPlayersPerTable}>
                {settings.maxPlayersPerTable} мест
              </option>
            )}
            {TABLE_FORMATS.map((format) => (
              <option key={format} value={format}>
                {format} макс
              </option>
            ))}
          </select>
          <span className="field-help">
            6 макс — места 1, 2/3, 4, 6, 7/8, 9; 7 макс — плюс 5. В мини-приложении за каждым
            столом можно добавить или убрать место.
          </span>
        </label>
        <label>
          QR-карты на входе?
          <select
            aria-label="QR-карты на входе?"
            name="cardsEnabled"
            value={cardsEnabled ? "yes" : "no"}
            onChange={(event) => setCardsEnabled(event.target.value === "yes")}
          >
            <option value="yes">Да</option>
            <option value="no">Нет — расчёт по нику</option>
          </select>
        </label>
        <label>
          Включить ре-энтри?
          <select
            aria-label="Включить ре-энтри?"
            name="reentryEnabled"
            value={reentryEnabled ? "yes" : "no"}
            onChange={(event) => setReentryEnabled(event.target.value === "yes")}
          >
            <option value="no">Нет</option>
            <option value="yes">Да</option>
          </select>
        </label>
        {reentryEnabled ? (
          <label>
            Кол-во ре-энтри
            <input
              aria-label="Кол-во ре-энтри"
              inputMode="numeric"
              min={1}
              name="maxReentries"
              pattern="[0-9]*"
              type="number"
              value={maxReentries}
              onChange={(event) => setMaxReentries(Number(event.target.value) || 1)}
            />
            {bountyMode === "progressive" || bountyMode === "wanted" ? (
              <span className="field-help">
                В этом режиме ре-энтри безлимитные, пока открыто окно — лимит не действует
              </span>
            ) : (
              <span className="field-help">99 и больше — без лимита, на экране правил будет ∞</span>
            )}
          </label>
        ) : null}
        <label>
          Добавить аддон
          <select
            aria-label="Добавить аддон"
            name="addonEnabled"
            value={addonEnabled ? "yes" : "no"}
            onChange={(event) => setAddonEnabled(event.target.value === "yes")}
          >
            <option value="no">Нет</option>
            <option value="yes">Да</option>
          </select>
        </label>
        {addonEnabled ? (
          <>
            <label>
              Кол-во аддонов
              <input
                aria-label="Кол-во аддонов"
                inputMode="numeric"
                min={1}
                name="maxAddons"
                pattern="[0-9]*"
                type="number"
                value={maxAddons}
                onChange={(event) => setMaxAddons(Number(event.target.value) || 1)}
              />
            </label>
            <label>
              Фишек за аддон
              <input
                inputMode="numeric"
                max={MAX_ADDON_CHIPS}
                min={1}
                name="addonChips"
                required
                step={1}
                type="number"
                value={addonChips}
                onChange={(event) => setAddonChips(event.target.value)}
              />
            </label>
          </>
        ) : null}
      </div>
      <label className="checkbox-field">
        <input
          aria-describedby="fun-game-help"
          defaultChecked={settings.funGame}
          name="funGame"
          type="checkbox"
          value="yes"
        />
        Фан игра
      </label>
      <p className="field-help" id="fun-game-help">
        Если галочка стоит, игра не учитывается в таблице рейтинга.
      </p>
      <div className="panel-heading">
        <h2>💰 Цены</h2>
      </div>
      <div className="form-grid">
        <label>
          Билет, ₽
          <input
            aria-label="Цена билета"
            inputMode="numeric"
            min={0}
            readOnly={linked}
            name="buyIn"
            type="number"
            value={buyIn}
            onChange={(event) => setBuyIn(Number(event.target.value) || 0)}
          />
        </label>
        <label>
          Билет 1+1, ₽ за двоих
          <input
            aria-label="Цена билета 1+1"
            inputMode="numeric"
            min={0}
            readOnly={linked}
            name="duoBuyIn"
            type="number"
            value={duoBuyIn}
            onChange={(event) => setDuoBuyIn(Number(event.target.value) || 0)}
          />
        </label>
        <label>
          Ре-энтри, ₽
          <input
            aria-label="Цена ре-энтри"
            defaultValue={settings.rebuyPrice}
            inputMode="numeric"
            min={0}
            name="rebuyPrice"
            type="number"
          />
        </label>
        <label>
          Двойной ре-энтри, ₽
          <input
            aria-label="Цена двойного ре-энтри"
            defaultValue={settings.doubleRebuyPrice}
            inputMode="numeric"
            min={0}
            name="doubleRebuyPrice"
            type="number"
          />
        </label>
        <label>
          Аддон, ₽
          <input
            aria-label="Цена аддона"
            defaultValue={settings.addonPrice}
            inputMode="numeric"
            min={0}
            name="addonPrice"
            type="number"
          />
        </label>
      </div>
      <p className="field-help">
        По этим ценам считается финансовая таблица. Во FREEROLL билет не начисляется.
      </p>

      <div className="logo-upload-section">
        <div className="panel-heading logo-upload-heading">
          <h2>🖼️ Загрузить ваш логотип</h2>
        </div>
        <div className="logo-upload">
          <div className="logo-preview">
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt="Логотип турнира" src={previewUrl} />
            ) : (
              <span>здесь будет ваш логотип</span>
            )}
          </div>
          <div className="logo-upload-controls">
            <input
              accept="image/png"
              className="logo-file-input"
              name="logo"
              ref={logoInputRef}
              type="file"
              onChange={(event) => updateLogoUpload(event.target.files?.[0])}
            />
            <button
              className="logo-upload-button"
              type="button"
              onClick={() => logoInputRef.current?.click()}
            >
              🖼️ Загрузить логотип
            </button>
            <span className={logoError ? "logo-upload-status form-error" : "logo-upload-status"}>
              {logoError
                ? logoError
                : logoUpload
                  ? `Выбран: ${logoUpload.name}`
                  : "PNG до 4 MB"}
            </span>
            <label className="logo-url-field">
              Или ссылка на логотип
              <input
                name="logoUrl"
                defaultValue={tournament.logoUrl ?? ""}
                placeholder="https://..."
                type="url"
              />
            </label>
          </div>
        </div>
        <p className="field-help">Поддерживается формат PNG. Логотип отобразится на турнирном экране.</p>
      </div>

      <div className="sound-upload-section">
        <div className="panel-heading logo-upload-heading">
          <h2>🔊 Звук перед сменой блайндов</h2>
        </div>
        <div className="form-grid">
          <label>
            Звук перед сменой
            <select
              aria-label="Звук перед сменой блайндов"
              name="blindAlertSound"
              defaultValue={settings.blindAlertSound}
            >
              {blindAlertSounds.map((sound) => (
                <option key={sound} value={sound}>
                  {blindAlertSoundLabels[sound]}
                </option>
              ))}
            </select>
          </label>
          <label>
            За сколько секунд
            <input
              aria-label="За сколько секунд до смены блайндов играть звук"
              inputMode="numeric"
              max={300}
              min={1}
              name="blindAlertSeconds"
              pattern="[0-9]*"
              type="number"
              defaultValue={settings.blindAlertSeconds}
            />
          </label>
        </div>
        <div className="logo-upload">
          <div className="logo-upload-controls" style={{ marginLeft: 0 }}>
            <span style={{ fontWeight: 'bold', display: 'block', marginBottom: '8px' }}>Загрузить свой сигнал</span>
            <input
              accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/x-m4a,.mp3,.wav,.ogg,.m4a"
              className="logo-file-input"
              name="blindAlertFile"
              ref={soundInputRef}
              type="file"
              onChange={(event) => updateSoundUpload(event.target.files?.[0])}
            />
            <button
              className="logo-upload-button"
              type="button"
              onClick={() => soundInputRef.current?.click()}
            >
              🔊 Выбрать файл
            </button>
            <span className={soundError ? "logo-upload-status form-error" : "logo-upload-status"}>
              {soundError
                ? soundError
                : soundFile
                  ? `Выбран: ${soundFile.name}`
                  : settings.blindAlertCustomSoundName
                    ? `Загружен: ${settings.blindAlertCustomSoundName}`
                    : "MP3, WAV, OGG, M4A до 1 MB"}
            </span>
          </div>
        </div>
      </div>

      {showScreen && <div className="public-link-box">
        <span>{publicUrl}</span>
      </div>}
      <div className="button-row">
        <button className="gold-button" type="submit">
          Сохранить
        </button>
        {showScreen && <CopyPublicLinkButton value={publicUrl} />}
      </div>
    </form>
  );
}
