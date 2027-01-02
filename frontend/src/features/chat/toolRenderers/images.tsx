// 工具结果图片：有数据时缩略图可点开大图（复用基础 Lightbox 状态），只有元信息时显示固定占位块等展开拉取。
import type {Tool} from "../../../domain/chatModel";
import type {ToolImage} from "../../../domain/protocol";
import {useOverlayStore} from "../../../store/stores";
import {Icon} from "../../../ui/common/Icon";
import type {ToolRenderContext} from "./types";

function dataUrl(image: ToolImage): string {
  const mime = /^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(image.mimeType ?? "") ? image.mimeType : "image/png";
  return `data:${mime};base64,${image.data}`;
}

export function ToolImages({tool, ctx}: {tool: Tool; ctx: ToolRenderContext}) {
  const images = tool.images ?? [];
  if (!images.length) return null;
  const gallery = images.flatMap((image, index) =>
    image.data ? [{src: dataUrl(image), alt: `工具图片 ${index + 1}`}] : []);
  return <div className="tool-images">
    {images.map((image, index) => image.data
      ? <button key={index} type="button" className="tool-img" aria-label={`查看大图 ${index + 1}`}
          onClick={() => useOverlayStore.setState({image: {src: dataUrl(image), alt: `工具图片 ${index + 1}`, gallery}})}>
          <img src={dataUrl(image)} alt=""/>
        </button>
      : <span key={index} className="tool-img is-waiting" role="status">
          <Icon slot="ui.image" size={18}/>
          <span>{ctx.imagePhase === "error" ? "图片加载失败" : ctx.imagePhase === "loading" ? "图片加载中…" : "图片待加载"}</span>
          {ctx.imagePhase === "error" && <button type="button" className="expand-btn" onClick={ctx.onRetryImages}>重试</button>}
        </span>)}
  </div>;
}
