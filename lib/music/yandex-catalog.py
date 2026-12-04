import json
import os
import sys
from urllib.parse import urlsplit

from yandex_music import Client


def describe(track):
    artist = ", ".join(artist.name for artist in track.artists or [] if artist.name)
    return {"id": str(track.id), "title": track.title[:300], "artist": artist[:300] or None}


def playable(track):
    return track.title and track.available is not False


def catalog_request(client, request):
    if "query" in request:
        search = client.search(request["query"], type_="track", timeout=4)
        tracks = search.tracks.results if search and search.tracks else []
        return [describe(track) for track in tracks[:20] if playable(track)][:10]

    tracks = client.tracks(request["trackId"], timeout=4)
    track = next((track for track in tracks if playable(track)), None)
    if track is None:
        return [] if request["operation"] == "lookup" else None
    metadata = describe(track)
    if request["operation"] == "lookup":
        return [metadata]

    formats = client.tracks_download_info(track.id, timeout=4) or []
    mp3 = [variant for variant in formats if variant.codec == "mp3" and variant.preview is False]
    if not mp3:
        return None

    # Prefer the highest quality that fits the club player's upload limit.
    duration = track.duration_ms or 0
    fitting = [variant for variant in mp3 if duration * variant.bitrate_in_kbps / 8 < 19_500_000]
    variant = max(fitting, key=lambda variant: variant.bitrate_in_kbps) if fitting else min(
        mp3, key=lambda variant: variant.bitrate_in_kbps
    )
    location = urlsplit(variant.download_info_url)
    if location.scheme != "https" or not location.hostname or not location.hostname.endswith(
        (".yandex.net", ".yandex.ru")
    ) or location.username or location.password or location.port:
        raise ValueError("Unexpected Yandex media host")
    return {**metadata, "url": variant.get_direct_link(timeout=4, allow_redirects=False)}


def main():
    request = json.load(sys.stdin.buffer)
    client = Client(os.environ["YANDEX_MUSIC_TOKEN"])
    print(json.dumps(catalog_request(client, request)))


if __name__ == "__main__":
    main()
