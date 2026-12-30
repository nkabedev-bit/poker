from unittest import TestCase
from shared_table import clock_seconds, summarize


def game(day='2026-07-14', samples=(), **kwargs):
    return {'date': day, 'game': day, 'player': 'one', 'peer': 'two',
            'start': None, 'samples': samples, 'intervals': [], **kwargs}


def legacy(a='21:15', b='22:48', **kwargs):
    return {'start': '19:00', 'exits': {'one': a, 'two': b}, **kwargs}


def run(g, entry=None):
    return summarize([g], {g['date']: entry or {}})


class TimeAtTable(TestCase):
    def test_midpoint_of_unlogged_move_with_reentry(self):
        t = clock_seconds('19:00')
        samples = [(t, 'B', 1, 2), (t+1200, 'B', 2, 2),
                   (t+1800, 'B', 2, 2), (t+1800, 'A', 2, 2),
                   (t+3600, 'B', 2, 2), (t+3600, 'A', None, 2),
                   (t+4500, 'B', None, 2)]
        g=game(samples=samples)
        result=summarize([g,g], {g['date']:legacy()})
        self.assertEqual((result['tableGames'],result['minutes'],result['archiveGames']), (1,50,0))

    def test_non_overlapping_intervals_do_not_count(self):
        g=game(samples=[(0,'B',1,1),(3600,'B',1,1)],
               intervals=[('one',0,600),('two',1000,3600)])
        self.assertEqual(run(g)['minutes'],0)

    def test_exact_intervals_bound_inferred_time_and_remove_absences(self):
        g=game(samples=[(600,'B',1,1),(3300,'B',1,1)],
               intervals=[('one',0,3600),('two',300,1200),('two',1800,3600)])
        self.assertEqual(run(g)['minutes'],45)

    def test_never_replace_known_different_tables(self):
        g=game(samples=[(68400,'B',1,2),(75000,'B',1,2)])
        self.assertEqual(run(g,legacy())['minutes'],0)

    def test_archive_uses_first_final_elimination_after_later_arrival(self):
        self.assertEqual(run(game(),legacy())['archiveMinutes'],135)
        self.assertEqual(run(game(),legacy('22:48','21:15'))['archiveMinutes'],135)
        self.assertEqual(run(game(),legacy(joined={'one':'20:10'}))['archiveMinutes'],65)
        self.assertEqual(run(game(),legacy('00:05','00:30'))['minutes'],305)
        self.assertEqual(run(game(winner='two'),legacy('20:23',None))['minutes'],83)

    def test_fallback_requires_start_and_both_late_finishes(self):
        for record in [legacy('19:42'),legacy(b='20:00'),legacy(b=None),{}]:
            self.assertEqual(run(game(),record)['minutes'],0)
        self.assertEqual(run(game('2026-09-01'),legacy())['minutes'],0)
        self.assertEqual(run(game('2026-02-28'),legacy())['minutes'],0)
        self.assertEqual(run(game(exits={'one':75600,'two':76500}),{'start':'19:00'})['minutes'],120)

    def test_old_game_does_not_inflate_meeting_count(self):
        g=game('2026-12-09',[(0,'B',4,4),(7200,'B',4,4)])
        result=summarize([g,game()], {'2026-07-14':legacy()})
        self.assertEqual((result['tableGames'],result['archiveGames'],result['minutes']), (1,1,255))
