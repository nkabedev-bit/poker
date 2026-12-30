'use strict';

function plural(n, one, few, many) {
  const d = n % 10;
  if (n % 100 >= 11 && n % 100 <= 14) return many;
  return d === 1 ? one : d >= 2 && d <= 4 ? few : many;
}

function duration(minutes) {
  if (minutes < 60) return [minutes, plural(minutes, 'минута', 'минуты', 'минут')];
  const hours = Math.round(minutes / 60);
  return [hours, plural(hours, 'час', 'часа', 'часов')];
}

// The count is based only on seating records. Historical overlaps cannot
// change either the answer to the quiz or the number of confirmed meetings.
function sharedTableCopy(meetings, time) {
  const count = meetings + ' ' + plural(meetings, 'турнир', 'турнира', 'турниров');
  const sentence = count + ' за одним столом.';
  if (!time || time.minutes < 1) return { sentence };

  const [value, unit] = duration(time.minutes);
  const archive = time.archiveGames > 0;
  let detail = 'Учитываем время за общим столом до пересадки или окончательного вылета. ' +
    'Если точный момент пересадки неизвестен, берём середину между двумя записями о рассадке.';
  let breakdown = '';
  if (archive) {
    const n = time.archiveGames;
    const early = time.earlyMinutes === 60 ? 'в первый час' : 'в первые ' + time.earlyMinutes + ' мин';
    const old = n + ' ' + plural(n, 'игру', 'игры', 'игр');
    const portion = duration(time.archiveMinutes).join(' ');
    const known = time.tableMinutes ? 'По рассадке — примерно ' + duration(time.tableMinutes).join(' ') + '. ' : '';
    breakdown = known + 'За ' + old + ' без рассадки добавили примерно ' + portion + ' одновременной игры.';
    detail += ' Для весенних и летних игр без рассадки считаем от начала совместной игры до первого окончательного вылета из пары. ' +
      'Пропускаем игру, если кто-то выбыл ' + early + ' или время определить нельзя.';
  } else if (time.tableGames < meetings) {
    breakdown = 'Оценка по ' + time.tableGames + ' из ' + meetings + ' встреч.';
  }
  return { sentence, value, unit: unit + (archive ? ' вместе в игре' : ' за одним столом'), breakdown, detail };
}

module.exports = { sharedTableCopy };
