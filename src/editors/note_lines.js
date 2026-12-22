/**
 * Which photo does each line belong to after an edit? Lines unchanged at the start and end keep their photo, so
 * deleting or inserting a line never moves the other notes. Returns null when there are more lines than photos.
 */
export function assignLines(before, owners, after, ids) {
  if (after.length > ids.length) return null;
  const max = Math.min(before.length, after.length);
  let head = 0, tail = 0;
  while (head < max && before[head] === after[head]) head++;
  while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const start = owners.slice(0, head), end = owners.slice(owners.length - tail);
  const pool = [...owners.slice(head, owners.length - tail), ...ids.filter(id => !owners.includes(id))];
  return [...start, ...pool.slice(0, after.length - head - tail), ...end];
}
