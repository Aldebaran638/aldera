// Rank only sources actually returned by the provider. A title cannot impersonate an official domain.
const projects: [RegExp, string][] = [
	[/\bMDN\b/i, "developer.mozilla.org"],
	[/\bpython\b/i, "docs.python.org"],
	[/\bvs\s*code\b/i, "code.visualstudio.com"],
	[/\btavily\b/i, "docs.tavily.com"],
	[/\bsearxng\b/i, "docs.searxng.org"],
	[/\bnode\.js\b/i, "nodejs.org"],
];

export function rankSources(query: string, rows: unknown[]): unknown[] {
	const preferred = projects.filter(([pattern]) => pattern.test(query)).map(([, host]) => host);
	const language = /\p{Script=Han}/u.test(query) ? "zh" : "en";
	const unique = new Set<string>();
	const ranked = [];
	for (const row of rows) {
		if (!row || typeof row !== "object" || !("url" in row) || typeof row.url !== "string" || row.url.length > 4096)
			continue;
		const url = URL.parse(row.url);
		if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
		if (/^#[\w-]+$/.test(url.hash)) url.hash = "";
		for (const name of [...url.searchParams.keys()])
			if (/^(utm_\w+|gclid|fbclid)$/i.test(name)) url.searchParams.delete(name);
		if (unique.has(url.href)) continue;
		unique.add(url.href);
		const score =
			(preferred.includes(url.hostname) ? 10 : 0) + (url.pathname.toLowerCase().startsWith(`/${language}`) ? 1 : 0);
		ranked.push({ row, score });
	}
	return ranked
		.sort((a, b) => b.score - a.score)
		.slice(0, 8)
		.map((item) => item.row);
}
