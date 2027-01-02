/**
 * Christmas season detection (Europe/Madrid).
 *
 * The seasonal snowfall and decorations run automatically from December 10th
 * through January 10th, regardless of the `theme_season` accent preference,
 * which follows the astronomical seasons instead.
 */
const MADRID_TZ = "Europe/Madrid";

export function isChristmasSeason(date: Date = new Date()): boolean {
  let month: number;
  let day: number;

  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: MADRID_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
    const match = /(\d{4})-(\d{2})-(\d{2})/.exec(parts);
    month = match ? Number(match[2]) : date.getMonth() + 1;
    day = match ? Number(match[3]) : date.getDate();
  } catch {
    month = date.getMonth() + 1;
    day = date.getDate();
  }

  return (month === 12 && day >= 10) || (month === 1 && day <= 10);
}
