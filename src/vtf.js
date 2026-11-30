// Writes animated VTF 7.2 files: DXT5, one mip level, no thumbnail.
// https://developer.valvesoftware.com/wiki/VTF_(Valve_Texture_Format)

const HEADER_SIZE = 80;
const FORMAT_NONE = 0xffffffff;
const FORMAT_DXT5 = 15;
const FLAG_CLAMP_S = 0x4;
const FLAG_CLAMP_T = 0x8;
const FLAG_NO_MIPMAPS = 0x100;
const FLAG_NO_LOD = 0x200;
const FLAG_EIGHT_BIT_ALPHA = 0x2000;

// MARK: VTF
export function createVtf(width, height, frameCount) {
	if (!isValidSize(width) || !isValidSize(height)) {
		throw new Error("VTF width and height must be powers of two");
	}
	if (frameCount < 1 || frameCount > 0xffff) {
		throw new Error("VTF frame count must be between 1 and 65535");
	}

	const frameSize = width * height; // DXT5 is 1 byte per pixel
	const bytes = new Uint8Array(HEADER_SIZE + frameSize * frameCount);
	const view = new DataView(bytes.buffer);

	bytes.set([0x56, 0x54, 0x46, 0x00]); // "VTF\0"
	view.setUint32(4, 7, true); // major version
	view.setUint32(8, 2, true); // minor version
	view.setUint32(12, HEADER_SIZE, true);
	view.setUint16(16, width, true);
	view.setUint16(18, height, true);
	view.setUint32(
		20,
		FLAG_CLAMP_S |
			FLAG_CLAMP_T |
			FLAG_NO_MIPMAPS |
			FLAG_NO_LOD |
			FLAG_EIGHT_BIT_ALPHA,
		true,
	);
	view.setUint16(24, frameCount, true);
	view.setUint16(26, 0, true); // first frame
	// 32-43: reflectivity, only used for map lighting, left at 0
	view.setFloat32(48, 1, true); // bumpmap scale
	view.setUint32(52, FORMAT_DXT5, true);
	view.setUint8(56, 1); // mip count
	view.setUint32(57, FORMAT_NONE, true); // no thumbnail (size stays 0x0)
	view.setUint16(63, 1, true); // depth

	return {
		bytes,
		setFrame(index, rgba) {
			encodeDxt5(
				rgba,
				width,
				height,
				bytes,
				HEADER_SIZE + index * frameSize,
			);
		},
	};
}

// DXT5 works in 4x4 blocks, so smaller sizes aren't supported here
function isValidSize(n) {
	return Number.isInteger(n) && n >= 4 && n <= 32768 && (n & (n - 1)) === 0;
}

// MARK: DXT5
function encodeDxt5(rgba, width, height, out, offset) {
	const block = new Uint8Array(64);

	for (let y = 0; y < height; y += 4) {
		for (let x = 0; x < width; x += 4) {
			for (let row = 0; row < 4; row++) {
				const start = ((y + row) * width + x) * 4;
				for (let i = 0; i < 16; i++) {
					block[row * 16 + i] = rgba[start + i];
				}
			}
			encodeAlpha(block, out, offset);
			encodeColor(block, out, offset + 8);
			offset += 16;
		}
	}
}

function encodeAlpha(block, out, offset) {
	let min = 255;
	let max = 0;
	// range excluding 0 and 255, which 6-value mode stores exactly
	let innerMin = 255;
	let innerMax = 0;

	for (let i = 3; i < 64; i += 4) {
		const a = block[i];
		min = Math.min(min, a);
		max = Math.max(max, a);
		if (a > 0 && a < 255) {
			innerMin = Math.min(innerMin, a);
			innerMax = Math.max(innerMax, a);
		}
	}

	// the output starts zeroed, so index 0 is already set for every pixel
	if (min === max) {
		out[offset] = max;
		out[offset + 1] = min;
		return;
	}

	// a0 > a1 selects 8-value mode, a0 <= a1 selects 6-value mode
	let best = fitAlpha(block, max, min);
	if (best.error > 0) {
		// error is only possible if there are values other than 0 and 255
		const sixValue = fitAlpha(block, innerMin, innerMax);
		if (sixValue.error < best.error) best = sixValue;
	}

	out[offset] = best.a0;
	out[offset + 1] = best.a1;

	// 16 3-bit indices, packed as two little-endian 24-bit groups
	for (let group = 0; group < 2; group++) {
		let bits = 0;
		for (let i = 0; i < 8; i++) {
			bits |= best.indices[group * 8 + i] << (i * 3);
		}
		const start = offset + 2 + group * 3;
		out[start] = bits & 0xff;
		out[start + 1] = (bits >> 8) & 0xff;
		out[start + 2] = (bits >> 16) & 0xff;
	}
}

function fitAlpha(block, a0, a1) {
	const palette = [a0, a1];
	const steps = a0 > a1 ? 7 : 5;
	for (let i = 1; i < steps; i++) {
		palette.push(((steps - i) * a0 + i * a1) / steps);
	}
	if (steps === 5) palette.push(0, 255);

	const indices = new Uint8Array(16);
	let error = 0;
	for (let i = 0; i < 16; i++) {
		const alpha = block[i * 4 + 3];
		let bestDistance = Infinity;
		for (let p = 0; p < 8; p++) {
			const distance = (alpha - palette[p]) ** 2;
			if (distance < bestDistance) {
				bestDistance = distance;
				indices[i] = p;
			}
		}
		error += bestDistance;
	}
	return { a0, a1, indices, error };
}

// Uses the corners of the block's color range as endpoints, which is exact for
// the black (empty) and white (drawn) pixels in the speedo frames.
function encodeColor(block, out, offset) {
	const min = [255, 255, 255];
	const max = [0, 0, 0];
	for (let i = 0; i < 64; i += 4) {
		for (let c = 0; c < 3; c++) {
			min[c] = Math.min(min[c], block[i + c]);
			max[c] = Math.max(max[c], block[i + c]);
		}
	}

	// max is never below min, so c0 >= c1 as 4-color mode expects
	const c0 = toRgb565(max);
	const c1 = toRgb565(min);
	out[offset] = c0 & 0xff;
	out[offset + 1] = c0 >> 8;
	out[offset + 2] = c1 & 0xff;
	out[offset + 3] = c1 >> 8;

	if (c0 === c1) return;

	const range = max.map((value, c) => value - min[c]);
	const lengthSquared = range.reduce((sum, r) => sum + r * r, 0);
	// position from min to max, in thirds, to palette index
	const indexByStep = [1, 3, 2, 0];

	for (let row = 0; row < 4; row++) {
		let bits = 0;
		for (let col = 0; col < 4; col++) {
			const i = (row * 4 + col) * 4;
			let dot = 0;
			for (let c = 0; c < 3; c++) {
				dot += (block[i + c] - min[c]) * range[c];
			}
			const step = Math.round((dot / lengthSquared) * 3);
			bits |= indexByStep[step] << (col * 2);
		}
		out[offset + 4 + row] = bits;
	}
}

function toRgb565([r, g, b]) {
	return (
		(Math.round((r * 31) / 255) << 11) |
		(Math.round((g * 63) / 255) << 5) |
		Math.round((b * 31) / 255)
	);
}
