export type YandexTrack = {
  url: string;
  title: string | null;
  artist: string | null;
};

const yandexMusic = "https://music.yandex.ru";
const yandexMusicHosts = new Set(["music.yandex.ru", "next.music.yandex.ru", "music.yandex.com"]);
const trackPath = /^(?:\/album\/(\d{1,20}))?\/track\/(\d{1,20})\/?$/;

export const yandexPlaylistBatchSize = 3;

export type YandexPlaylistReference =
  | { uuid: string }
  | { owner: string; kind: string };

function yandexMusicPath(input: string) {
  try {
    const url = new URL(input.trim());
    if (
      url.protocol !== "https:" || url.port || url.username || url.password ||
      !yandexMusicHosts.has(url.hostname)
    ) return null;

    return decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
}

export function parseYandexTrackUrl(input: string) {
  const path = yandexMusicPath(input);
  const match = path && trackPath.exec(path);
  if (!match) return null;
  const [, albumId, trackId] = match;
  return { albumId, trackId, url: `${yandexMusic}${albumId ? `/album/${albumId}` : ""}/track/${trackId}` };
}

export function parseYandexPlaylistUrl(input: string): YandexPlaylistReference | null {
  const path = yandexMusicPath(input);
  if (!path) return null;
  const personal = /^\/users\/([a-z0-9._-]{1,128})\/playlists\/(\d{1,20})\/?$/i.exec(path);
  if (personal) return { owner: personal[1], kind: personal[2] };
  const shared = /^(?:\/users\/[a-z0-9._-]{1,128})?\/playlists\/((?:[a-z]{2}\.)?[a-z0-9][a-z0-9_-]{0,127})\/?$/i.exec(path);
  return shared ? { uuid: shared[1] } : null;
}
