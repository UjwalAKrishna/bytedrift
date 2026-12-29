/** Largest number of cells in the table that aligns the changed part of two files. */
const MAX_CELLS = 16_000_000;

/**
 * Pairs the lines of two files, like a diff does. The result has one entry per
 * line of `after`: the index of the same line in `before`, or -1. Returns null
 * when the changed part is too large to align.
 */
export function alignLines(
  before: readonly string[],
  after: readonly string[],
): Int32Array | null {
  const pairs = new Int32Array(after.length).fill(-1);
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before[start] === after[start]) {
    pairs[start] = start;
    start++;
  }
  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start &&
    endAfter > start &&
    before[endBefore - 1] === after[endAfter - 1]
  ) {
    endBefore--;
    endAfter--;
    pairs[endAfter] = endBefore;
  }

  const rows = endBefore - start;
  const columns = endAfter - start;
  if (rows === 0 || columns === 0) return pairs;
  const width = columns + 1;
  if ((rows + 1) * width > MAX_CELLS) return null;

  // Longest common subsequence, filled from the end so that it is read forwards.
  const table = new Uint32Array((rows + 1) * width);
  const cell = (row: number, column: number): number =>
    table[row * width + column] ?? 0;
  for (let row = rows - 1; row >= 0; row--) {
    for (let column = columns - 1; column >= 0; column--) {
      table[row * width + column] =
        before[start + row] === after[start + column]
          ? cell(row + 1, column + 1) + 1
          : Math.max(cell(row + 1, column), cell(row, column + 1));
    }
  }
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    if (before[start + row] === after[start + column]) {
      pairs[start + column] = start + row;
      row++;
      column++;
    } else if (cell(row + 1, column) >= cell(row, column + 1)) {
      row++;
    } else {
      column++;
    }
  }
  return pairs;
}
