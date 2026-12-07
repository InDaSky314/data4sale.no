// QR code encoder: byte mode, error correction level L, versions 1 to 20. Draws to a <canvas>.

// [totalDataCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
const VERSION_TABLE = [
	null,
	[19, 7, 1, 19, 0, 0],
	[34, 10, 1, 34, 0, 0],
	[55, 15, 1, 55, 0, 0],
	[80, 20, 1, 80, 0, 0],
	[108, 26, 1, 108, 0, 0],
	[136, 18, 2, 68, 0, 0],
	[156, 20, 2, 78, 0, 0],
	[194, 24, 2, 97, 0, 0],
	[232, 30, 2, 116, 0, 0],
	[274, 18, 2, 68, 2, 69],
	[324, 20, 4, 81, 0, 0],
	[370, 24, 2, 92, 2, 93],
	[428, 26, 4, 107, 0, 0],
	[461, 30, 3, 115, 1, 116],
	[523, 22, 5, 87, 1, 88],
	[589, 24, 5, 98, 1, 99],
	[647, 28, 1, 107, 5, 108],
	[721, 30, 5, 120, 1, 121],
	[795, 28, 3, 113, 4, 114],
	[861, 28, 3, 107, 5, 108],
];

const ALIGN_POS = [
	null,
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
	[6, 30, 54],
	[6, 32, 58],
	[6, 34, 62],
	[6, 26, 46, 66],
	[6, 26, 48, 70],
	[6, 26, 50, 74],
	[6, 30, 54, 78],
	[6, 30, 56, 82],
	[6, 30, 58, 86],
	[6, 34, 62, 90],
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
	let x = 1;
	for (let i = 0; i < 255; i++) {
		GF_EXP[i] = x;
		GF_LOG[x] = i;
		x <<= 1;
		if (x & 0x100) x ^= 0x11d;
	}
	for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
	if (a === 0 || b === 0) return 0;
	return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
	let poly = [1];
	for (let i = 0; i < degree; i++) {
		const next = new Array(poly.length + 1).fill(0);
		const factor = GF_EXP[i];
		for (let j = 0; j < poly.length; j++) {
			next[j] ^= poly[j];
			next[j + 1] ^= gfMul(poly[j], factor);
		}
		poly = next;
	}
	return poly;
}

function rsRemainder(data, ecLen) {
	const gen = rsGenerator(ecLen);
	const rem = new Uint8Array(ecLen);
	for (const b of data) {
		const factor = b ^ rem[0];
		rem.copyWithin(0, 1);
		rem[ecLen - 1] = 0;
		for (let i = 0; i < ecLen; i++) {
			rem[i] ^= gfMul(gen[i + 1], factor);
		}
	}
	return rem;
}

function pushBits(buf, val, len) {
	for (let i = len - 1; i >= 0; i--) {
		buf.push((val >> i) & 1);
	}
}

function encodeQr(text) {
	const bytes = new TextEncoder().encode(text);
	let version = 0;
	for (let v = 1; v < VERSION_TABLE.length; v++) {
		const countBits = v <= 9 ? 8 : 16;
		const capacityBits = VERSION_TABLE[v][0] * 8;
		if (4 + countBits + bytes.length * 8 <= capacityBits) {
			version = v;
			break;
		}
	}
	if (!version) throw new Error("QR payload too large");

	const [totalData, ecLen, b1, d1, b2, d2] = VERSION_TABLE[version];
	const bits = [];
	pushBits(bits, 0b0100, 4); // Byte mode
	pushBits(bits, bytes.length, version <= 9 ? 8 : 16);
	for (const b of bytes) pushBits(bits, b, 8);

	const totalBits = totalData * 8;
	const term = Math.min(4, totalBits - bits.length);
	pushBits(bits, 0, term);
	while (bits.length % 8 !== 0) bits.push(0);

	const dataBytes = [];
	for (let i = 0; i < bits.length; i += 8) {
		let val = 0;
		for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
		dataBytes.push(val);
	}
	let padToggle = true;
	while (dataBytes.length < totalData) {
		dataBytes.push(padToggle ? 0xec : 0x11);
		padToggle = !padToggle;
	}

	// Split into blocks + compute Reed-Solomon EC
	const dataBlocks = [];
	const ecBlocks = [];
	let offset = 0;
	for (let i = 0; i < b1; i++) {
		const blk = dataBytes.slice(offset, offset + d1);
		offset += d1;
		dataBlocks.push(blk);
		ecBlocks.push(rsRemainder(blk, ecLen));
	}
	for (let i = 0; i < b2; i++) {
		const blk = dataBytes.slice(offset, offset + d2);
		offset += d2;
		dataBlocks.push(blk);
		ecBlocks.push(rsRemainder(blk, ecLen));
	}

	// Interleave data and EC codewords
	const codewords = [];
	const maxDataLen = Math.max(d1, d2);
	for (let i = 0; i < maxDataLen; i++) {
		for (const blk of dataBlocks) {
			if (i < blk.length) codewords.push(blk[i]);
		}
	}
	for (let i = 0; i < ecLen; i++) {
		for (const ec of ecBlocks) codewords.push(ec[i]);
	}

	const size = version * 4 + 17;
	const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0=unset, 1=dark, -1=light
	const isFn = Array.from({ length: size }, () => new Uint8Array(size));

	const setFn = (r, c, dark) => {
		if (r < 0 || r >= size || c < 0 || c >= size) return;
		grid[r][c] = dark ? 1 : -1;
		isFn[r][c] = 1;
	};

	// Finder patterns + separators
	const drawFinder = (top, left) => {
		for (let dr = -1; dr <= 7; dr++) {
			for (let dc = -1; dc <= 7; dc++) {
				const r = top + dr;
				const c = left + dc;
				const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
				const dark =
					inside &&
					(dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
				setFn(r, c, dark);
			}
		}
	};
	drawFinder(0, 0);
	drawFinder(0, size - 7);
	drawFinder(size - 7, 0);

	// Timing patterns
	for (let i = 8; i < size - 8; i++) {
		setFn(6, i, i % 2 === 0);
		setFn(i, 6, i % 2 === 0);
	}

	// Alignment patterns
	const pos = ALIGN_POS[version];
	const last = pos.length - 1;
	for (const [i, r] of pos.entries()) {
		for (const [j, c] of pos.entries()) {
			// Skip only the three corners covered by finder patterns
			if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
			for (let dr = -2; dr <= 2; dr++) {
				for (let dc = -2; dc <= 2; dc++) {
					const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
					setFn(r + dr, c + dc, dark);
				}
			}
		}
	}

	// Reserve format info + dark module
	for (let i = 0; i < 9; i++) {
		if (!isFn[8][i]) isFn[8][i] = 1;
		if (!isFn[i][8]) isFn[i][8] = 1;
	}
	for (let i = 0; i < 8; i++) {
		isFn[8][size - 1 - i] = 1;
		isFn[size - 1 - i][8] = 1;
	}
	setFn(size - 8, 8, true);

	// Version info (versions >= 7)
	if (version >= 7) {
		let rem = version;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
		const vbits = (version << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const dark = ((vbits >> i) & 1) === 1;
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			setFn(a, b, dark);
			setFn(b, a, dark);
		}
	}

	// Place data bits (mask 0: (r + c) % 2 === 0)
	const mask = 0;
	let bitIdx = 0;
	const totalCodewordBits = codewords.length * 8;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		const upward = ((right + 1) & 2) === 0;
		for (let step = 0; step < size; step++) {
			const r = upward ? size - 1 - step : step;
			for (let j = 0; j < 2; j++) {
				const c = right - j;
				if (isFn[r][c]) continue;
				let bit = 0;
				if (bitIdx < totalCodewordBits) {
					bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
					bitIdx++;
				}
				const invert = (r + c) % 2 === 0;
				grid[r][c] = (bit ^ (invert ? 1 : 0)) ? 1 : -1;
			}
		}
	}

	// Write format bits for ECC Level L (01) + mask 0 (000) -> data = 0b01000
	const fmtData = (0b01 << 3) | mask;
	let rem = fmtData;
	for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
	const fmtBits = ((fmtData << 10) | rem) ^ 0x5412;

	for (let i = 0; i <= 5; i++) setFn(8, i, ((fmtBits >> (14 - i)) & 1) === 1);
	setFn(8, 7, ((fmtBits >> 8) & 1) === 1);
	setFn(8, 8, ((fmtBits >> 7) & 1) === 1);
	setFn(7, 8, ((fmtBits >> 6) & 1) === 1);
	for (let i = 9; i < 15; i++) setFn(14 - i, 8, ((fmtBits >> (14 - i)) & 1) === 1);

	for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, ((fmtBits >> i) & 1) === 1);
	for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, ((fmtBits >> i) & 1) === 1);
	setFn(size - 8, 8, true);

	return { size, grid };
}

export function renderQrToCanvas(canvas, text, scale = 4) {
	const { size, grid } = encodeQr(text);
	const quiet = 4;
	const dim = (size + quiet * 2) * scale;
	canvas.width = dim;
	canvas.height = dim;
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#ffffff";
	ctx.fillRect(0, 0, dim, dim);
	ctx.fillStyle = "#000000";
	for (let r = 0; r < size; r++) {
		for (let c = 0; c < size; c++) {
			if (grid[r][c] === 1) {
				ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
			}
		}
	}
}
