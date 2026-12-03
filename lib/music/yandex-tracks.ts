export type YandexTrack = {
  url: string;
  title: string | null;
  artist: string | null;
};

const yandexMusic = "https://music.yandex.ru";
const trackPath = /^(?:\/album\/(\d{1,20}))?\/track\/(\d{1,20})\/?$/;

export function parseYandexTrackUrl(input: string) {
  try {
    const url = new URL(input.trim());
    if (
      url.protocol !== "https:" || url.port || url.username || url.password ||
      (url.hostname !== "music.yandex.ru" && url.hostname !== "next.music.yandex.ru")
    ) return null;

    const match = trackPath.exec(url.pathname);
    if (!match) return null;
    const [, albumId, trackId] = match;
    return { albumId, trackId, url: `${yandexMusic}${albumId ? `/album/${albumId}` : ""}/track/${trackId}` };
  } catch {
    return null;
  }
}
