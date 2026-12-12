import "server-only";
import { headers } from "next/headers";
import { GAME_HEADER } from "./scope";
import { gamesEnabled } from "./store";

export async function adminGameId() {
  return gamesEnabled() ? (await headers()).get(GAME_HEADER) : null;
}

export async function gamePath(path: string) {
  const id = await adminGameId();
  return id ? path + (path.includes("?") ? "&" : "?") + "game=" + encodeURIComponent(id) : path;
}
