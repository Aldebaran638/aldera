// A signed local mirror: neither the phone nor a bundle chooses the source or trust key.
import { createPublicKey, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
export type CatalogEntry = {
	id: string; name: string; description: string; publisher: string; requirements: string[];
	status: "not-published" | "available"; version?: string; sha256?: string;
};
export const OFFICIAL_CATALOG: readonly CatalogEntry[] = [
	{ id: "browser", name: "浏览器", publisher: "aldebaran", status: "not-published", description: "真实浏览器、共享登录态、人工接管与页面操作工具", requirements: ["独立 browser-gateway 服务", "Chromium 或 Edge"] },
	{ id: "search", name: "搜索与网页阅读", publisher: "aldebaran", status: "not-published", description: "独立搜索与网页提取服务，通过标准工具接入", requirements: ["独立 search-gateway 服务", "搜索渠道密钥"] },
	{ id: "terminal", name: "持久终端", publisher: "aldebaran", status: "not-published", description: "后台终端、完成通知与重连；可按容器拆分", requirements: ["独立 terminal-gateway 私有 Socket", "终端节点令牌"] },
	{ id: "cockpit", name: "Cockpit 管理台", publisher: "aldebaran", status: "not-published", description: "独立管理台入口与额度连接", requirements: ["已运行的 Cockpit 服务", "cockpit-gateway 与主机授权"] },
	{ id: "containers", name: "容器管理", publisher: "aldebaran", status: "not-published", description: "独立管理受管开发容器", requirements: ["Docker 主机与固定开发镜像", "container-gateway Socket"] },
];

const indexSchema = Type.Array(Type.Object({
	id: Type.String(), publisher: Type.String(), version: Type.String({ pattern: "^\\d{1,9}\\.\\d{1,9}\\.\\d{1,9}$" }),
	sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }), source: Type.String(),
}, { additionalProperties: false }), { maxItems: OFFICIAL_CATALOG.length });

const BUNDLED_CATALOG = path.join(import.meta.dirname, "../../catalog/plugins");
// The trust root lives in code, not beside the mutable mirror files.
const BUNDLED_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAOOgVx6jWeCv0mbYyo/Pq8/N0sj3Swk+aMsmTKvEQbrk=
-----END PUBLIC KEY-----
`;

function readMirror(root: string, file: string, limit: number) {
	const address = path.join(root, file);
	const stat = fs.lstatSync(address);
	if (!stat.isFile() || stat.size > limit) throw new Error("Invalid catalog file");
	return fs.readFileSync(address);
}

export function catalog(): readonly CatalogEntry[] {
	const configured = process.env.ALDERA_CATALOG_DIR;
	if (configured && !path.isAbsolute(configured)) throw new Error("Missing catalog");
	const root = configured ?? BUNDLED_CATALOG;
	const key = createPublicKey(process.env.ALDERA_CATALOG_PUBLIC_KEY ?? BUNDLED_PUBLIC_KEY);
	const bytes = readMirror(root, "index.json", 65536);
	if (key.asymmetricKeyType !== "ed25519" || !verify(null, bytes, key, readMirror(root, "index.sig", 64))) throw new Error("Untrusted catalog");
	const pins: unknown = JSON.parse(bytes.toString());
	if (!Value.Check(indexSchema, pins) || new Set(pins.map(pin => pin.id)).size !== pins.length) throw new Error("Invalid catalog");
	for (const pin of pins) {
		if (!OFFICIAL_CATALOG.some(entry => entry.id === pin.id && entry.publisher === pin.publisher) ||
			pin.source !== `${pin.id}-${pin.version}.json`) throw new Error("Untrusted catalog source");
	}
	return OFFICIAL_CATALOG.map(entry => {
		const pin = pins.find(item => item.id === entry.id);
		return pin ? { ...entry, ...pin, status: "available" as const } : entry;
	});
}

export function catalogBundle(id: string, digest: unknown) {
	const entry = catalog().find(item => item.id === id);
	if (entry?.status !== "available" || entry.sha256 !== digest) throw new Error("Unavailable catalog release");
	const { publisher, version, source, sha256 } = entry;
	const root = process.env.ALDERA_CATALOG_DIR ?? BUNDLED_CATALOG;
	return { pin: { id, publisher, version, source, sha256 }, bytes: readMirror(root, source, 4194304) };
}
