const MAX_ROWS = 1000;

function escapeHtml(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function detectDelimiter(text: string): string {
	const firstLine = text.slice(0, text.search(/\r?\n|$/));
	const count = (delimiter: string) => firstLine.split(delimiter).length;
	return [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));
}

/** Rows of a CSV or TSV file, with quoted fields. Stops after `maxRows`. */
export function parseDelimited(text: string, maxRows = Infinity): string[][] {
	const source = text.replace(/^\uFEFF/, '');
	const delimiter = detectDelimiter(source);
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;

	const endRow = () => {
		row.push(field);
		if (row.length > 1 || row[0] !== '') rows.push(row);
		row = [];
		field = '';
	};

	for (let i = 0; i < source.length && rows.length < maxRows; i++) {
		const char = source[i];
		if (quoted) {
			if (char !== '"') field += char;
			else if (source[i + 1] === '"') field += source[++i];
			else quoted = false;
		} else if (char === '"' && field === '') quoted = true;
		else if (char === delimiter) {
			row.push(field);
			field = '';
		} else if (char === '\n') endRow();
		else if (char !== '\r') field += char;
	}
	if (rows.length < maxRows) endRow();
	return rows;
}

/** An HTML table for a CSV or TSV file, or null when it does not look like one. */
export function delimitedTableHtml(text: string, maxRows = MAX_ROWS): string | null {
	// One header row, the rows to show, and one more to know whether any are left out.
	const [header, ...body] = parseDelimited(text, maxRows + 2);
	if (!header || header.length < 2) return null;

	const cells = (row: string[], tag: string) =>
		`<tr>${row.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`;
	const note =
		body.length > maxRows
			? `<p>Showing the first ${maxRows.toLocaleString('en')} rows. Download the file to see all of them.</p>`
			: '';
	const rows = body.slice(0, maxRows).map((row) => cells(row, 'td'));
	return `${note}<table class="data"><thead>${cells(header, 'th')}</thead><tbody>${rows.join('')}</tbody></table>`;
}
