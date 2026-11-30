import JSZip from "jszip";
import { saveAs } from "file-saver";
import { createVtf } from "./vtf.js";
import { getFontName } from "./fontName.js";

// MARK: Settings
let speedoType = "frame11";
let fontSize = 64;
let pad = 0;
let vtfRes = { x: 256, y: 64 };
let square = false;
let debug = false;
// used in the download's file names, replaced when a font is uploaded
let fontName = "generated";

// 0-3500 has too many frames for the browser to handle larger resolutions
const MAX_RESOLUTION_3501 = 256;

let maxNumber = 9;
let maxWidth = 0;

// MARK: input functions
function onSpeedoTypeUpdate() {
	speedoType = $speedoType.value;

	switch (speedoType) {
		case "frame11":
			maxNumber = 9;
			break;
		case "frame111":
			maxNumber = 109;
			break;
		case "frame3501":
			maxNumber = 3500;
			break;
		default:
			maxNumber = 9;
			break;
	}

	// only 0-9 speedos can be square
	$square.hidden = $squareLabel.hidden = speedoType !== "frame11";
	// padding is the space between digits, so 0-9 speedos don't use it
	$padInput.hidden = $padLabel.hidden = speedoType === "frame11";

	updateResolutionLimit();
	updateVtfRes();
}

function updateResolutionLimit() {
	const limit =
		speedoType === "frame3501" ? MAX_RESOLUTION_3501 : Infinity;

	for (const option of $resolution.options) {
		option.disabled = parseInt(option.value) > limit;
	}
	if (parseInt($resolution.value) > limit) {
		$resolution.value = limit;
		onResolutionUpdate();
	}
}

function onFontSizeInput() {
	fontSize = $fontSizeInput.value;
}

function onPadInput() {
	pad = parseInt($padInput.value);
}

function onResolutionUpdate() {
	const height = parseInt($resolution.value);
	fontSize = height;
	$fontSizeInput.value = fontSize;

	updateVtfRes();
}

function onSquareUpdate() {
	square = $square.checked;

	updateVtfRes();
}

// depends on the speedo type, the resolution and the square checkbox
function updateVtfRes() {
	const height = parseInt($resolution.value);

	if (speedoType === "frame11" && square) {
		vtfRes = { x: height, y: height };
	} else {
		// non-square VTFs are 4 times as wide as they are tall
		vtfRes = { x: height * 4, y: height };
	}
}

function updateCanvasSize(res) {
	$canvasRes.innerText = `canvas{width: ${res.x}px; height: ${res.y}px;}`;
}

function onDebugUpdate() {
	debug = $debug.checked;
}

// MARK: Onload
window.onload = () => {
	onSpeedoTypeUpdate();
	onFontSizeInput();
	onPadInput();
	onResolutionUpdate();
	onSquareUpdate();
	updateCanvasSize(vtfRes);
	onDebugUpdate();
};

// MARK: Event listeners
const $canvasRes = document.createElement("style");
document.body.appendChild($canvasRes);

// inputs
const $speedoType = document.getElementById("speedo-type-select");
$speedoType.addEventListener("change", () => {
	onSpeedoTypeUpdate();
});

const $uploadFontBtn = document.getElementById("upload-font");
$uploadFontBtn.addEventListener("change", () => {
	uploadFont($uploadFontBtn);
});

const $fontSizeInput = document.getElementById("font-size-input");
$fontSizeInput.addEventListener("change", () => {
	onFontSizeInput();
});

const $padLabel = document.getElementById("pad-label");
const $padInput = document.getElementById("pad-input");
$padInput.addEventListener("change", () => {
	onPadInput();
});

const $resolution = document.getElementById("resolution-select");
$resolution.addEventListener("change", () => {
	onResolutionUpdate();
});

const $squareLabel = document.getElementById("square-label");
const $square = document.getElementById("square-checkbox");
$square.addEventListener("change", () => {
	onSquareUpdate();
});

const $debug = document.getElementById("debug-checkbox");
$debug.addEventListener("change", () => {
	onDebugUpdate();
});

const $previewBtn = document.getElementById("preview-btn");
$previewBtn.addEventListener("click", () => {
	updateCanvasSize(vtfRes);
	generateSpeedoFrames(vtfRes);
});

const $downloadBtn = document.getElementById("download-btn");
$downloadBtn.addEventListener("click", () => {
	updateCanvasSize(vtfRes);
	downloadVtf();
});

// MARK: Fonts
function uploadFont($input) {
	let reader;

	if ($input.files && $input.files[0]) {
		const file = $input.files[0];
		reader = new FileReader();
		reader.readAsArrayBuffer(file);
		reader.onload = () => {
			if (reader.result) {
				fontName = getFontName(
					reader.result,
					file.name,
				);
				loadFont(reader.result);
			}
		};
	}
}

function loadFont(fontdata) {
	const fontFamily = "customfont";
	const font = new FontFace(fontFamily, fontdata);
	// document.fonts.clear();
	document.fonts.add(font);
	font.load().then(() => {
		const css = `.font-${fontFamily}{font-family: ${fontFamily}}`;
		const $style = document.createElement("style");
		$style.innerText = css;
		$style.setAttribute("id", "fontName");
		document.body.appendChild($style);
	});
}

// MARK: Download
async function downloadVtf() {
	const name = fontName + "-speedo";
	const label = $downloadBtn.innerText;
	$downloadBtn.disabled = true;
	$previewBtn.disabled = true;

	try {
		$downloadBtn.innerText = "Generating frames...";
		await nextTask();
		const frames = generateSpeedoFrames(vtfRes);
		const charWidth = Math.round(maxWidth).toString();

		const { width, height } = frames[0];
		const vtf = createVtf(width, height, frames.length);

		for (let i = 0; i < frames.length; i++) {
			// let the page update between batches of frames
			if (i % 50 === 0) {
				$downloadBtn.innerText = `Converting ${i}/${frames.length}`;
				await nextTask();
			}
			const ctx = frames[i].getContext("2d");
			vtf.setFrame(
				i,
				ctx.getImageData(0, 0, width, height).data,
			);
		}

		$downloadBtn.innerText = "Zipping...";
		await nextTask();
		const zip = new JSZip();
		zip.file(`${name}.vtf`, vtf.bytes);
		zip.file("max-char-width.txt", charWidth);
		await downloadZip(zip, name);
	} catch (error) {
		console.error(error);
		alert(`Could not create the VTF: ${error.message}`);
	} finally {
		$downloadBtn.innerText = label;
		$downloadBtn.disabled = false;
		$previewBtn.disabled = false;
	}
}

function nextTask() {
	return new Promise((resolve) => setTimeout(resolve));
}

// MARK: Frames
// Draws every frame onto the page and returns the canvases in frame order
function generateSpeedoFrames(res) {
	let result;

	// find the width of the widest digit
	const measureCtx = document.createElement("canvas").getContext("2d");
	measureCtx.font = `${fontSize}px customfont`;

	maxWidth = 0;
	for (let i = 0; i < 10; i++) {
		maxWidth = Math.max(
			maxWidth,
			measureCtx.measureText(i.toString()).width,
		);
	}
	if (speedoType !== "frame11") {
		maxWidth += pad;
	}

	document.querySelectorAll("canvas").forEach((c) => c.remove());

	switch (speedoType) {
		case "frame11":
			result = Array.from({
				length: maxNumber + 2,
			}).map((_, index) => {
				const canvas = document.createElement("canvas");
				document.body.appendChild(canvas);
				canvas.width = res.x;
				canvas.height = res.y;
				const ctx = canvas.getContext("2d", {
					willReadFrequently: true,
				});
				ctx.font = `${fontSize}px customfont`;

				if (index <= maxNumber) {
					let center = {
						x: res.x / 2,
						y: res.y * 0.85,
					};

					ctx.fillStyle = "white";
					ctx.textAlign = "center";

					if (debug) {
						ctx.fillRect(
							center.x - 1,
							0,
							2,
							res.y,
						);
						ctx.fillRect(
							center.x - maxWidth / 2,
							0,
							maxWidth,
							2,
						);
						ctx.fillRect(
							center.x - maxWidth / 2,
							res.y - 2,
							maxWidth,
							2,
						);
					}

					// render digits
					ctx.fillText(
						index.toString(),
						center.x,
						center.y,
					);
				}
				return canvas;
			});
			break;
		case "frame111":
			result = Array.from({
				length: maxNumber + 2,
			}).map((_, index) => {
				const canvas = document.createElement("canvas");
				document.body.appendChild(canvas);
				canvas.width = res.x;
				canvas.height = res.y;
				const ctx = canvas.getContext("2d", {
					willReadFrequently: true,
				});
				ctx.font = `${fontSize}px customfont`;

				if (index <= maxNumber) {
					let units = index % 10;
					let tens = Math.floor(index / 10);

					let center = {
						x: res.x / 2,
						y: res.y * 0.85,
					};
					let alignment = maxWidth / 2;

					ctx.fillStyle = "white";
					ctx.textAlign = "center";

					if (debug) {
						ctx.fillRect(
							center.x - 1,
							0,
							2,
							res.y,
						);
						ctx.fillRect(
							center.x - maxWidth,
							0,
							maxWidth,
							2,
						);
						ctx.fillRect(
							center.x - maxWidth,
							res.y - 2,
							maxWidth,
							2,
						);
					}

					// render tens
					ctx.fillText(
						index >= 100
							? "0"
							: tens
								? tens.toString()
								: "",
						center.x - alignment,
						center.y,
					);

					// render units
					ctx.fillText(
						units.toString(),
						center.x + alignment,
						center.y,
					);
				}
				return canvas;
			});
			break;
		case "frame3501":
			let center = {
				x: res.x / 2,
				y: res.y * 0.85,
			};
			let digitPos = {
				// even num of digits
				e1: center.x - maxWidth * 1.5,
				e2: center.x - maxWidth * 0.5,
				e3: center.x + maxWidth * 0.5,
				e4: center.x + maxWidth * 1.5,
				// odd num of digits
				o1: center.x - maxWidth,
				o2: center.x,
				o3: center.x + maxWidth,
			};

			result = Array.from({
				length: maxNumber + 1,
			}).map((_, index) => {
				const canvas = document.createElement("canvas");
				document.body.appendChild(canvas);
				canvas.width = res.x;
				canvas.height = res.y;
				const ctx = canvas.getContext("2d", {
					willReadFrequently: true,
				});
				ctx.font = `${fontSize}px customfont`;

				if (index <= maxNumber) {
					let numDigits =
						index < 10
							? 1
							: index < 100
								? 2
								: index < 1000
									? 3
									: index <
										  10000
										? 4
										: 0;

					let digits = [
						index % 10,
						Math.floor(index / 10) % 10,
						Math.floor(index / 100) % 10,
						Math.floor(index / 1000) % 10,
					]; // digits in reverse order

					ctx.fillStyle = "white";
					ctx.textAlign = "center";

					switch (numDigits) {
						case 1:
							ctx.fillText(
								digits[0].toString(),
								digitPos.o2,
								center.y,
							);
							break;
						case 2:
							ctx.fillText(
								digits[1].toString(),
								digitPos.e2,
								center.y,
							);
							ctx.fillText(
								digits[0].toString(),
								digitPos.e3,
								center.y,
							);
							break;
						case 3:
							ctx.fillText(
								digits[2].toString(),
								digitPos.o1,
								center.y,
							);
							ctx.fillText(
								digits[1].toString(),
								digitPos.o2,
								center.y,
							);
							ctx.fillText(
								digits[0].toString(),
								digitPos.o3,
								center.y,
							);
							break;
						case 4:
							ctx.fillText(
								digits[3].toString(),
								digitPos.e1,
								center.y,
							);
							ctx.fillText(
								digits[2].toString(),
								digitPos.e2,
								center.y,
							);
							ctx.fillText(
								digits[1].toString(),
								digitPos.e3,
								center.y,
							);
							ctx.fillText(
								digits[0].toString(),
								digitPos.e4,
								center.y,
							);
							break;
						default:
							break;
					}

					if (debug) {
						let alignment;
						if (numDigits % 2) {
							alignment =
								digitPos.o2 -
								maxWidth / 2;
						} else {
							alignment =
								digitPos.e2 -
								maxWidth / 2;
						}
						ctx.fillRect(
							alignment + maxWidth,
							0,
							2,
							res.y,
						);
						ctx.fillRect(
							alignment,
							0,
							maxWidth,
							2,
						);
						ctx.fillRect(
							alignment,
							res.y - 2,
							maxWidth,
							2,
						);
					}
				}
				return canvas;
			});
			break;
		default:
			break;
	}
	return result;
}

async function downloadZip(zip, name) {
	const content = await zip.generateAsync({
		type: "blob",
		compression: "DEFLATE",
	});
	saveAs(content, `${name}.zip`);
}
