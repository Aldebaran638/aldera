// 5 小时窗口的额度效率折线：每 1% 官方额度折算多少等效输入 token，用来发现官方额度规则变化。
import {useId, useMemo} from "react";
import type {QuotaView} from "../../domain/quota";

type CodexData = NonNullable<QuotaView["codex"]>;
type WindowPoint = NonNullable<CodexData["windows"]>[number];
type ChartStat = {label: string; value: string; hint?: string};

const pad2 = (value: number) => String(value).padStart(2, "0");
const dateOf = (at: number) => {
	const date = new Date(at);
	return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};
const clockOf = (at: number) => {
	const date = new Date(at);
	return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};
const when = (at: number) => `${dateOf(at)} ${clockOf(at)}`;
const compact = (value: number) =>
	value >= 1_000_000
		? `${(value / 1_000_000).toFixed(2)}M`
		: value >= 10_000
			? `${(value / 1_000).toFixed(1)}k`
			: value >= 1_000
				? `${(value / 1_000).toFixed(2)}k`
				: String(Math.round(value));
const full = (value: number) => value.toLocaleString("zh-CN");

function geometry(points: WindowPoint[]) {
	const first = points[0]!;
	const last = points[points.length - 1]!;
	const values = points.map(point => point.perPoint);
	const min = Math.min(...values);
	const max = Math.max(...values);
	const pad = min === max ? Math.max(1, max * 0.15) : (max - min) * 0.18;
	const lo = Math.max(0, min - pad);
	const hi = max + pad;
	const span = Math.max(1, last.start - first.start);
	const coords = points.map(point => ({
		x: points.length === 1 ? 50 : ((point.start - first.start) / span) * 100,
		y: 100 - ((point.perPoint - lo) / (hi - lo)) * 100,
	}));
	const line = coords.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
	const area = points.length > 1 ? `${line} L${coords.at(-1)!.x.toFixed(2)},100 L${coords[0]!.x.toFixed(2)},100 Z` : "";
	const yTicks = [0, 1, 2, 3, 4].map(index => compact(Math.round(hi - ((hi - lo) * index) / 4)));
	const indexes = points.length <= 4
		? points.map((_, index) => index)
		: [...new Set([0, Math.round((points.length - 1) / 3), Math.round((2 * (points.length - 1)) / 3), points.length - 1])];
	const xTicks = indexes.map(index => ({...coords[index]!, point: points[index]!}));
	return {line, area, coords, yTicks, xTicks, min, max, lo, hi, first, last};
}

function Stat({label, value, hint}: ChartStat) {
	return <div className="quota-chart-stat">
		<span>{label}</span>
		<strong title={hint}>{value}</strong>
	</div>;
}

export function CodexRateChart({points}: {points?: WindowPoint[]}) {
	const series = points ?? [];
	const geometryMemo = useMemo(() => series.length ? geometry(series) : null, [series]);
	const gradientId = `codex-rate-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
	if (!geometryMemo) {
		return <section className="quota-chart rate-chart" aria-label="Codex 额度效率变化">
			<header className="quota-chart-head">
				<div className="quota-chart-heading">
					<strong>每 1% 额度等效输入 token</strong>
					<span className="quota-chart-window">5 小时窗口</span>
				</div>
			</header>
			<div className="quota-chart-empty" role="status">
				<span className="quota-chart-empty-line" aria-hidden="true"/>
				<strong>正在积累窗口样本</strong>
				<small>每次 5 小时窗口消费后记录一个点；用于对比官方额度的每一步变化</small>
			</div>
		</section>;
	}
	const {line, area, coords, yTicks, xTicks, min, max, hi, last} = geometryMemo;
	const previous = series.at(-2);
	const change = previous ? ((last.perPoint - previous.perPoint) / previous.perPoint) * 100 : null;
	const stats: ChartStat[] = [
		{label: "最新每 1%", value: `${compact(last.perPoint)} token`, hint: `约 ${full(last.perPoint)} 等效输入 token / 1% 额度`},
		{label: "较上一窗口", value: change === null ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`, hint: previous ? `上一窗口 ${compact(previous.perPoint)} token` : "至少两个窗口才有对比"},
		{label: "窗口范围", value: `${compact(min)}–${compact(max)}`, hint: `${series.length} 个 5 小时窗口`},
		{label: "最新窗口", value: `${Math.round(last.used)}% · ${last.complete ? "已完成" : "进行中"}`, hint: `${when(last.start)} → ${when(last.reset)}`},
	];
	return <section className="quota-chart rate-chart" aria-label="Codex 额度效率变化">
		<header className="quota-chart-head">
			<div className="quota-chart-heading">
				<strong>每 1% 额度等效输入 token</strong>
				<span className="quota-chart-window">{`5 小时窗口 · 最新 ${compact(last.perPoint)} token`}</span>
			</div>
		</header>
		<div className="quota-chart-stats" aria-label="额度效率摘要">
			{stats.map(stat => <Stat key={stat.label} {...stat}/>)}
		</div>
		<div className="quota-chart-body">
			<div className="quota-chart-y" aria-hidden="true">{yTicks.map((label, index) => <span key={index}>{label}</span>)}</div>
			<div className="quota-chart-plot">
				<svg className="quota-chart-svg" viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
					aria-label={`每 1% 额度等效输入 token 折线：${when(geometryMemo.first.start)} ${full(geometryMemo.first.perPoint)}，${when(last.start)} ${full(last.perPoint)}`}>
					<defs>
						<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" className="quota-chart-stop-top"/>
							<stop offset="100%" className="quota-chart-stop-bottom"/>
						</linearGradient>
					</defs>
					{[0, 25, 50, 75, 100].map(y => <line key={`h${y}`} className="quota-chart-grid" x1="0" x2="100" y1={y} y2={y} vectorEffect="non-scaling-stroke"/>)}
					{xTicks.map((tick, index) => <line key={`v${index}`} className="quota-chart-grid vertical" x1={tick.x} x2={tick.x} y1="0" y2="100" vectorEffect="non-scaling-stroke"/>)}
					{area && <path className="quota-chart-area" d={area} fill={`url(#${gradientId})`}/>}
					<path className="quota-chart-line" d={line} vectorEffect="non-scaling-stroke"/>
				</svg>
				{coords.map((point, index) => <i key={index} className="quota-chart-dot" aria-hidden="true"
					title={`${when(series[index]!.start)} · ${full(series[index]!.perPoint)} token / 1%`}
					style={{left: `${point.x}%`, top: `${point.y}%`}}/>)}
			</div>
			<div className="quota-chart-x" aria-hidden="true">
				{xTicks.map((tick, index) => <span key={index}
					className={`quota-chart-tick${xTicks.length > 1 && index === 0 ? " first" : xTicks.length > 1 && index === xTicks.length - 1 ? " last" : ""}`}
					style={{left: `${tick.x}%`}}>
					<b>{dateOf(tick.point.start)}</b><i>{clockOf(tick.point.start)}</i>
				</span>)}
			</div>
		</div>
		<p className="quota-chart-foot">
			<span>{`${series.length} 个 5 小时窗口`}</span>
			<span>{`范围 ${compact(min)}–${compact(max)} token`}</span>
			<span>跨窗口联合拟合权重（输入=1），剔除用量结构波动</span>
		</p>
	</section>;
}
