// Only the controlling socket receives a single-use file chooser ticket.
import { useEffect, useState } from "react";
import { send } from "../../store/runtime";
import { useOverlayStore } from "../../store/stores";
import { Button, Input } from "../common/Controls";
import { ModalSheet } from "../overlays/ModalSheet";

export function BrowserUpload({ id }: { id: string }) {
	const [ticket, set] = useState("");
	useEffect(() => {
		function request(event: Event) {
			if (event instanceof CustomEvent) set(event.detail);
		}
		window.addEventListener("pi-browser-choose", request);
		return () => window.removeEventListener("pi-browser-choose", request);
	}, []);
	function pick(file?: File) {
		if (!file) return;
		set("");
		if (file.size > 8 * 1024 * 1024) {
			useOverlayStore.setState({ browserError: "文件超过 8 MiB" });
			return;
		}
		const reader = new FileReader();
		reader.onerror = () =>
			useOverlayStore.setState({ browserError: "文件读取失败" });
		reader.onload = () => {
			const state = useOverlayStore.getState();
			if (state.browserController === "self" && state.browserActiveId === id)
				send({
					type: "browser-human-upload",
					ticket,
					id,
					name: file.name,
					data: String(reader.result).split(",")[1] ?? "",
				});
		};
		reader.readAsDataURL(file);
	}
	return (
		<ModalSheet
			portal
			open={!!ticket}
			onClose={() => set("")}
			label="上传到当前网页"
			className="browser-picker"
		>
			<strong>上传到当前网页</strong>
			<Input
				type="file"
				aria-label="选择文件"
				onChange={(e) => pick(e.target.files?.[0])}
			/>
			<Button onClick={() => set("")}>取消</Button>
		</ModalSheet>
	);
}
