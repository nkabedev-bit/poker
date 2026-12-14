import type { sheets_v4 } from "googleapis";

export type SheetGame = { id: string; title: string; starts_at: string };
export type GameDay = { date: string; id: string; games: SheetGame[] };
const key = "club.tournamentId";
const clock = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit",
});

export function tabOwner(sheet: sheets_v4.Schema$Sheet) {
  return sheet.developerMetadata?.find(m => m.metadataKey === key)?.metadataValue;
}

function cleanTitle(title: string) {
  return title.normalize("NFC").replace(/[\\/:?*\[\]\u0000-\u001f]/g, " ")
    .replaceAll("'", "’").replace(/\s+/g, " ").trim() || "Турнир";
}

function withSuffix(base: string, suffix: string) {
  return base.slice(0, 100 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + suffix;
}

const fold = (s: string) => s.toLocaleLowerCase("ru-RU");

export function gameTabNames(day: GameDay, occupied: string[] = []) {
  const games = [...day.games].sort((a,b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
  const bases = games.map(g => withSuffix(day.date + " · " + cleanTitle(g.title), ""));
  const taken = new Set(occupied.map(fold));
  const names = new Map<string,string>();
  games.forEach((g,i) => {
    const base = games.length === 1 && !taken.has(day.date) ? day.date : bases[i];
    const duplicate = bases.some((other,j) => i !== j && fold(base) === fold(other));
    const time = duplicate ? " · " + clock.format(new Date(g.starts_at)) : "";
    let name = withSuffix(base, time);
    for (let n = 2; taken.has(fold(name)); n++) name = withSuffix(base, time + " · " + n);
    taken.add(fold(name));
    names.set(g.id, name);
  });
  return names;
}

export function gameTabPlan(day: GameDay, sheets: sheets_v4.Schema$Sheet[]) {
  const existing = new Map<string, number>();
  const occupied: string[] = [];
  for (const sheet of sheets) {
    const title = sheet.properties?.title;
    const id = sheet.properties?.sheetId;
    if (!title || id == null) continue;
    const owner = tabOwner(sheet);
    const game = day.games.find(g => owner ? owner === g.id : title === day.date + " · " + g.id);
    if (game) existing.set(game.id, id);
    else occupied.push(title);
  }
  const names = gameTabNames(day, occupied);
  const title = names.get(day.id);
  if (!title) throw Error("Афиша изменилась во время синхронизации");
  const requests: sheets_v4.Schema$Request[] = [];
  const finish: sheets_v4.Schema$Request[] = [];
  const tag = (sheetId: number, id: string) => ({
    createDeveloperMetadata: { developerMetadata: {
      metadataKey: key, metadataValue: id, visibility: "DOCUMENT", location: { sheetId },
    } },
  });
  const rename = (sheetId: number, title: string) => ({
    updateSheetProperties: { properties: { sheetId, title }, fields: "title" },
  });
  // Release previous names first, so even exchanged poster titles work in one atomic batch.
  for (const [id, sheetId] of existing) {
    const sheet = sheets.find(s => s.properties?.sheetId === sheetId)!;
    if (!tabOwner(sheet)) requests.push(tag(sheetId, id));
    const next = names.get(id)!;
    if (sheet.properties?.title !== next) {
      requests.push(rename(sheetId, "_club_" + id));
      finish.push(rename(sheetId, next));
    }
  }
  requests.push(...finish);
  if (!existing.has(day.id)) {
    // An explicit numeric ID lets the same batch attach metadata to the new tab.
    let sheetId = parseInt(day.id.slice(0, 8), 16) & 0x7fffffff;
    while (sheets.some(s => s.properties?.sheetId === sheetId)) sheetId = (sheetId + 1) & 0x7fffffff;
    requests.push({ addSheet: { properties: { title, sheetId } } }, tag(sheetId, day.id));
  }
  return { title, requests };
}
