// Official integration entries. Until a release is published, the UI must not offer installation.
export type CatalogEntry = { id: string; name: string; description: string; status: "not-published"; publisher: string };
export const OFFICIAL_CATALOG: readonly CatalogEntry[] = [
	{ id: "browser", name: "浏览器", publisher: "aldebaran", status: "not-published", description: "真实浏览器、共享登录态、人工接管与页面操作工具" },
	{ id: "search", name: "搜索与网页阅读", publisher: "aldebaran", status: "not-published", description: "独立搜索与网页提取服务，通过标准工具接入" },
	{ id: "terminal", name: "持久终端", publisher: "aldebaran", status: "not-published", description: "后台终端、完成通知与重连；可按容器拆分" },
	{ id: "cockpit", name: "Cockpit 管理台", publisher: "aldebaran", status: "not-published", description: "独立管理台入口与额度连接" },
];
