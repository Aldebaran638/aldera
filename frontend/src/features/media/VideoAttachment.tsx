// A sent video attachment: remembers the stored file path, keeps its cover URL and opens the shared lightbox.
import {api} from "../../store/runtime";
import {useOverlayStore} from "../../store/stores";
import {VideoPlayer} from "./VideoPlayer";

export function VideoAttachment({path,sessionFile,alt,delivery}:{path:string;sessionFile:string;alt?:string;delivery?:string}){
  const src=api.fileUrl(path,sessionFile,delivery);
  const poster=api.fileUrl(`${path}.poster.jpg`,sessionFile);
  const label=alt??path.split("/").at(-1)??"视频";
  return <div className="video-attachment">
    <VideoPlayer key={src} src={src} poster={poster} alt={label}
      onExpand={(startAt,autoplay)=>useOverlayStore.setState({video:{src,poster,alt:label,startAt,autoplay}})}/>
  </div>;
}
