"""Time on a shared table for a chosen quiz pair. All durations use seconds."""
from collections import defaultdict
from datetime import time
import json
from pathlib import Path
import re

EARLY_MINUTES = 60


def nick_key(nick):
    return re.sub("[^а-яёa-z0-9]", "", nick.lower())


def clock_seconds(value):
    t = time.fromisoformat(value)
    return (t.hour + (24 if t.hour < 7 else 0)) * 3600 + t.minute * 60 + t.second


def merge(spans):
    result = []
    for left, right in sorted(spans):
        if left >= right:
            continue
        if result and result[-1][1] >= left:
            result[-1] = (result[-1][0], max(result[-1][1], right))
        else:
            result.append((left, right))
    return result


def overlap(first, second):
    return merge((max(a, c), min(b, d)) for a, b in first for c, d in second)


def from_seating(game, start):
    """Use table snapshots, clipped to real periods of activity when available."""
    samples = game['samples']
    points = [(stamp, bool(a and a == b)) for stamp, _, a, b in samples]
    if not any(together for _, together in points):
        return 0
    intervals = defaultdict(list)
    for nick, begin, end in game['intervals']:
        if end is not None and end > begin:
            intervals[nick].append((begin, end))

    # In a before/after pair the time is identical: a final elimination ends
    # the overlap immediately. For an unobserved table move use the midpoint.
    spans = []
    for (a, same_a), (b, same_b) in zip(points, points[1:]):
        if b <= a or not (same_a or same_b):
            continue
        mid = (a + b) / 2
        spans.append((a if same_a else mid, b if same_b else mid))

    first, last = points[0][0], points[-1][0]
    both = all(intervals.get(key) for key in (game['player'], game['peer']))
    if points[0][1]:
        if both:
            arrivals = [a for k in (game['player'], game['peer'])
                        for a, b in intervals[k] if a <= first <= b]
            if len(arrivals) == 2:
                spans.append((max(arrivals), first))
        elif start is not None and start < first:
            # Unknown arrival between the start and the first seating observation.
            spans.append(((start + first) / 2, first))
    if points[-1][1] and both:
        departures = [b for k in (game['player'], game['peer'])
                      for a, b in intervals[k] if a <= last <= b]
        if len(departures) == 2:
            spans.append((last, min(departures)))
    spans = merge(spans)
    for k in (game['player'], game['peer']):
        if intervals.get(k):
            spans = overlap(spans, intervals[k])
    return sum(b - a for a, b in spans)


def from_archive(game, archive, start, early_minutes):
    """Fallback estimates tournament overlap only. Never count it as a seating."""
    if not '2026-03-01' <= game['date'] < '2026-09-01' or start is None:
        return 0
    joined, ends = [], []
    for key in (game['player'], game['peer']):
        seat = archive.get('joined', {}).get(key)
        joined.append(clock_seconds(seat) if seat else start)
        # A winner cannot leave before the other finalist. For everybody
        # else require a real final exit, not a bust followed by a re-entry.
        if key == game.get('winner'):
            continue
        stamp = archive.get('exits', {}).get(key)
        end = clock_seconds(stamp) if stamp else game.get('exits', {}).get(key)
        if end is None or end <= start + early_minutes * 60:
            return 0
        ends.append(end)
    return max(0, min(ends) - max(start, *joined)) if ends else 0


def summarize(rows, archives, early_minutes=EARLY_MINUTES):
    measured = estimated = measured_games = archive_games = 0
    seen = set()
    for game in rows:
        if game['game'] in seen:
            continue
        seen.add(game['game'])
        archive = archives.get(game['date'], {})
        start = game['start']
        if start is None and archive.get('start'):
            start = clock_seconds(archive['start'])
        if any(a and b for _, _, a, b in game['samples']):
            # Two known different tables cannot turn into a match via fallback.
            seconds = from_seating(game, start)
            measured += seconds
            measured_games += int(seconds > 0)
        else:
            seconds = from_archive(game, archive, start, early_minutes)
            estimated += seconds
            archive_games += int(seconds > 0)
    return dict(minutes=round((measured + estimated) / 60),
                tableMinutes=round(measured / 60), tableGames=measured_games,
                archiveMinutes=round(estimated / 60), archiveGames=archive_games,
                earlyMinutes=early_minutes)


def load_times(games_path, archives_path):
    pairs = defaultdict(list)
    for line in Path(games_path).read_text().splitlines():
        game = json.loads(line)
        pairs[game['player'], game['peer']].append(game)
    archives = json.loads(Path(archives_path).read_text())
    return {pair: summarize(rows, archives) for pair, rows in pairs.items()}
