// Reads a font's name from the "name" table of a TTF or OTF file.
// https://learn.microsoft.com/en-us/typography/opentype/spec/name

const PLATFORM_UNICODE = 0;
const PLATFORM_MAC = 1;
const PLATFORM_WINDOWS = 3;

// in order of preference: full name, PostScript name, family name
const NAME_IDS = [4, 6, 1];

// MARK: File name
// Returns the font's name in a form that's safe to use in file names.
// Uses the uploaded file's name if the font doesn't have a usable one.
export function getFontName(buffer, uploadName) {
	const names = [...readFontNames(buffer), uploadName.replace(/\.[^.]*$/, "")];
	return names.map(toFileName).find(Boolean) ?? "custom-font";
}

// Source doesn't handle spaces and special characters well in VTF names
function toFileName(name) {
	return name
		.normalize("NFKD")
		.replace(/\p{M}/gu, "") // é -> e
		.replace(/[^a-z0-9_-]+/gi, "-")
		.replace(/-{2,}/g, "-")
		.replace(/^-|-$/g, "");
}

// MARK: Name table
function readFontNames(buffer) {
	try {
		const records = readNameRecords(new DataView(buffer));
		return NAME_IDS.flatMap((id) =>
			records
				.filter((record) => record.id === id)
				.sort((a, b) => a.priority - b.priority)
				.map((record) => record.text),
		);
	} catch (error) {
		// reading past the end of the file throws a RangeError
		console.warn("Could not read the font's name", error);
		return [];
	}
}

function readNameRecords(view) {
	const table = findNameTable(view);
	if (table === null) return [];

	const records = [];
	const count = view.getUint16(table + 2);
	const strings = table + view.getUint16(table + 4);

	for (let i = 0; i < count; i++) {
		const record = table + 6 + i * 12;
		const platform = view.getUint16(record);
		const encoding = view.getUint16(record + 2);
		const language = view.getUint16(record + 4);
		const id = view.getUint16(record + 6);
		const length = view.getUint16(record + 8);
		const offset = view.getUint16(record + 10);

		const format = getTextFormat(platform, encoding);
		if (!NAME_IDS.includes(id) || format === null) continue;

		const bytes = new Uint8Array(view.buffer, strings + offset, length);
		records.push({
			id,
			priority: getPriority(platform, language),
			text: new TextDecoder(format).decode(bytes),
		});
	}
	return records;
}

function findNameTable(view) {
	const tableCount = view.getUint16(4);

	for (let i = 0; i < tableCount; i++) {
		const entry = 12 + i * 16;
		// "name"
		if (view.getUint32(entry) === 0x6e616d65) {
			return view.getUint32(entry + 8);
		}
	}
	return null;
}

function getTextFormat(platform, encoding) {
	if (platform === PLATFORM_UNICODE) return "utf-16be";
	// symbol, Unicode BMP and full Unicode
	if (platform === PLATFORM_WINDOWS && [0, 1, 10].includes(encoding)) {
		return "utf-16be";
	}
	if (platform === PLATFORM_MAC && encoding === 0) return "macintosh";
	return null;
}

// Fonts can have their name in several languages, lower is better
function getPriority(platform, language) {
	if (platform === PLATFORM_WINDOWS) {
		if (language === 0x409) return 0; // US English
		if ((language & 0x3ff) === 0x09) return 1; // other English
	}
	if (platform === PLATFORM_MAC && language === 0) return 2; // English
	if (platform === PLATFORM_UNICODE) return 3; // no language set
	return 4;
}
