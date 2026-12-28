// 灵感池是这个目录自己的一页，不挂在任务面板里：入口在会话菜单，返回回到那个会话。
import {IdeasPanel} from "../components/ideas/IdeasPanel";
import {navigate} from "../store/runtime";
import {BackButton} from "../components/overlays/BackButton";
import {PageStage} from "../components/layout/PageStage";
import "./screens.css";

export default function Ideas({sessionFile,cwd}:{sessionFile:string;cwd:string}){
	return <PageStage className="ideas-screen">
		<header className="screen-head ideas-head">
			<BackButton label="返回会话" fallback={()=>navigate({screen:"chat",target:{cwd,sessionFile}})}/>
			<h1>灵感</h1>
		</header>
		<IdeasPanel cwd={cwd} sessionFile={sessionFile} close={()=>navigate({screen:"chat",target:{cwd,sessionFile}})}/>
	</PageStage>;
}
