// Minimal QR code encoder (byte mode, ECC level M, versions 1–10). Generates
// the matrix and an SVG string fully client-side so the printed statement can
// carry a scannable verification code without a runtime dependency.

type EccBlock = {
  /** Error-correction codewords per block. */
  ec: number;
  /** [count, dataCodewords] per group; groups are concatenated. */
  groups: Array<[number, number]>;
};

// ECC level M block layout, versions 1–10 (ISO/IEC 18004 tables 9 and 13).
const VERSIONS: EccBlock[] = [
  { ec: 10, groups: [[1, 16]] },
  { ec: 16, groups: [[1, 28]] },
  { ec: 26, groups: [[1, 44]] },
  { ec: 18, groups: [[2, 32]] },
  { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] },
  { ec: 18, groups: [[4, 31]] },
  { ec: 22, groups: [[2, 38], [2, 39]] },
  { ec: 22, groups: [[3, 36], [2, 37]] },
  { ec: 26, groups: [[4, 43], [1, 44]] },
];

const ALIGNMENT: number[][] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecLen: number): number[] {
  const gen = rsGenerator(ecLen);
  const msg = [...data, ...new Array<number>(ecLen).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = msg[i];
    if (factor === 0) continue;
    for (let j = 0; j <= ecLen; j++) {
      msg[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return msg.slice(data.length);
}

function totalDataCodewords(version: number): number {
  return VERSIONS[version - 1].groups.reduce(
    (sum, [count, size]) => sum + count * size,
    0,
  );
}

function pickVersion(byteLength: number): number {
  for (let version = 1; version <= 10; version++) {
    // 4-bit mode + 8-bit count (versions 1–9) or 16-bit count (version 10).
    const overhead = version <= 9 ? 2 : 3;
    if (byteLength <= totalDataCodewords(version) - overhead) return version;
  }
  throw new Error("QR payload too long for supported versions");
}

function toCodewords(text: string, version: number): number[] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const spec = VERSIONS[version - 1];
  const dataCapacity = totalDataCodewords(version);

  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const remaining = dataCapacity * 8 - bits.length;
  push(0, Math.min(4, remaining));
  while (bits.length % 8 !== 0) bits.push(0);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }
  const pads = [0xec, 0x11];
  for (let i = 0; data.length < dataCapacity; i++) data.push(pads[i % 2]);

  // Split into blocks, compute ECC, then interleave.
  const blocks: Array<{ data: number[]; ec: number[] }> = [];
  let offset = 0;
  for (const [count, size] of spec.groups) {
    for (let i = 0; i < count; i++) {
      const chunk = data.slice(offset, offset + size);
      offset += size;
      blocks.push({ data: chunk, ec: rsEncode(chunk, spec.ec) });
    }
  }

  const out: number[] = [];
  const maxData = Math.max(...blocks.map((block) => block.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const block of blocks) {
      if (i < block.data.length) out.push(block.data[i]);
    }
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const block of blocks) out.push(block.ec[i]);
  }
  return out;
}

function formatBits(mask: number): number {
  // ECC level M = 00, 5-bit format data + 10-bit BCH(15,5), XOR 0x5412.
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function buildMatrix(version: number, codewords: number[]): boolean[][] {
  const size = version * 4 + 17;
  const matrix: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );
  const reserved: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );

  const set = (row: number, col: number, dark: boolean) => {
    matrix[row][col] = dark;
    reserved[row][col] = true;
  };

  const finder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inRing =
          (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
          (c >= 0 && c <= 6 && (r === 0 || r === 6));
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        set(rr, cc, inRing || inCore);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  const centers = ALIGNMENT[version - 1];
  for (const row of centers) {
    for (const col of centers) {
      if (
        (row === 6 && col === 6) ||
        (row === 6 && col === size - 7) ||
        (row === size - 7 && col === 6)
      ) {
        continue;
      }
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const ring = Math.max(Math.abs(r), Math.abs(c));
          set(row + r, col + c, ring !== 1);
        }
      }
    }
  }

  // Reserve format info areas.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }
  set(size - 8, 8, true); // dark module

  // Place data bits in the standard zig-zag, skipping reserved modules.
  let bitIndex = 0;
  const bitAt = (index: number) =>
    index < codewords.length * 8
      ? (codewords[index >> 3] >> (7 - (index & 7))) & 1
      : 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (reserved[row][c]) continue;
        matrix[row][c] = bitAt(bitIndex) === 1;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }

  // Apply the mask that scores best (lowest penalty).
  let best = matrix;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = matrix.map((row) => row.slice());
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (reserved[row][col]) continue;
        if (maskCondition(mask, row, col)) candidate[row][col] = !candidate[row][col];
      }
    }
    drawFormat(candidate, reserved, mask, size);
    const score = penalty(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function maskCondition(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function drawFormat(
  matrix: boolean[][],
  reserved: boolean[][],
  mask: number,
  size: number,
) {
  const bits = formatBits(mask);
  const bit = (i: number) => ((bits >> i) & 1) === 1;
  const put = (row: number, col: number, dark: boolean) => {
    matrix[row][col] = dark;
    reserved[row][col] = true;
  };
  // First copy around the top-left finder (ISO/IEC 18004 figure 25).
  for (let i = 0; i <= 5; i++) put(8, i, bit(i));
  put(8, 7, bit(6));
  put(8, 8, bit(7));
  put(7, 8, bit(8));
  for (let i = 9; i < 15; i++) put(14 - i, 8, bit(i));
  // Second copy split between the top-right and bottom-left finders.
  for (let i = 0; i < 8; i++) put(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) put(8, size - 15 + i, bit(i));
  put(size - 8, 8, true);
}

function penalty(matrix: boolean[][], size: number): number {
  let score = 0;
  // Rule 1: runs of 5+ same-colour modules.
  for (let axis = 0; axis < 2; axis++) {
    for (let i = 0; i < size; i++) {
      let run = 1;
      for (let j = 1; j < size; j++) {
        const prev = axis === 0 ? matrix[i][j - 1] : matrix[j - 1][i];
        const curr = axis === 0 ? matrix[i][j] : matrix[j][i];
        if (curr === prev) {
          run += 1;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
    }
  }
  // Rule 2: 2x2 blocks of one colour.
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const value = matrix[row][col];
      if (
        matrix[row][col + 1] === value &&
        matrix[row + 1][col] === value &&
        matrix[row + 1][col + 1] === value
      ) {
        score += 3;
      }
    }
  }
  // Rule 3: finder-like patterns.
  const pattern = [true, false, true, true, true, false, true];
  const matches = (get: (i: number) => boolean) => {
    for (let i = 0; i + 6 < size; i++) {
      let ok = true;
      for (let j = 0; j < 7; j++) {
        if (get(i + j) !== pattern[j]) {
          ok = false;
          break;
        }
      }
      if (ok) score += 40;
    }
  };
  for (let i = 0; i < size; i++) {
    matches((j) => matrix[i][j]);
    matches((j) => matrix[j][i]);
  }
  // Rule 4: dark-module balance.
  let dark = 0;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) if (matrix[row][col]) dark += 1;
  }
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/** Encodes `text` as a QR matrix. Throws when the payload is too long. */
export function qrMatrix(text: string): boolean[][] {
  const version = pickVersion(new TextEncoder().encode(text).length);
  return buildMatrix(version, toCodewords(text, version));
}

/** SVG string for `text`, suitable for screen and print. */
export function qrSvg(text: string, moduleSize = 4, quiet = 2): string {
  const matrix = qrMatrix(text);
  const size = matrix.length;
  const total = size + quiet * 2;
  let path = "";
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (matrix[row][col]) {
        path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
      }
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `width="${total * moduleSize}" height="${total * moduleSize}" ` +
    `shape-rendering="crispEdges" role="img">` +
    `<rect width="100%" height="100%" fill="#fff"/>` +
    `<path d="${path}" fill="#000"/>` +
    `</svg>`
  );
}
