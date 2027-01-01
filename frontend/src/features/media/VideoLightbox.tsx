// Fullscreen video preview: base Lightbox shell plus the same custom player (no native controls).
import {useOverlayStore} from "../../store/stores";
import {Icon} from "../../ui/common/Icon";
import {IconButton} from "../../ui/common/IconButton";
import {Lightbox} from "../../ui/overlays/Lightbox";
import {VideoPlayer} from "./VideoPlayer";

export function VideoLightbox(){
  const video=useOverlayStore(s=>s.video);
  if(!video)return null;
  const close=()=>useOverlayStore.setState({video:undefined});
  return <Lightbox id="video-lightbox" label="视频预览" onClose={close}
    actions={<IconButton aria-label="关闭视频" onClick={close}><Icon slot="ui.x"/></IconButton>}
    onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <VideoPlayer key={video.src} {...video} fullscreen/>
  </Lightbox>;
}
