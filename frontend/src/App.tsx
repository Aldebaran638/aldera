import {AppLinks,AppPage,useApplications} from "./screens/Applications";
import {useState} from "react";
import {AppChrome,Appearance,NavToggle,ShellNav} from "./features/navigation/AppChrome";
import {BackendNotice} from "./features/navigation/BackendNotice";
import {CachedShellNotice} from "./features/navigation/CachedShellNotice";
import {SyncCapsule} from "./features/navigation/SyncCapsule";
import {ImageLightbox} from "./features/media/ImageLightbox";
import {VideoLightbox} from "./features/media/VideoLightbox";
import {MarkdownSession} from "./features/chat/MarkdownSession";
import {SessionMenu} from "./features/menus/SessionMenu";
import {BackButton} from "./ui/overlays/BackButton";
import {BrowseScreen,HomeScreen,PortsScreen,SessionsScreen,TokenScreen} from "./screens/NavigationScreens";
import {ChatScreen} from "./screens/ChatScreen";
import {SettingsScreen} from "./screens/SettingsScreen";
import SessionSkills from "./screens/SessionSkills";
import Plugins from "./screens/Plugins";
import {PluginEntriesProvider} from "./features/plugins/PluginEntries";
import LabReview from "./screens/LabReview";
import LabReport from "./screens/LabReport";
import Ideas from "./screens/Ideas";
import {navigate} from "./store/runtime";
import {useAuthStore,useChatStore,useNavigationStore,useOverlayStore} from "./store/stores";
import {Icon} from "./ui/common/Icon";
import {IconButton} from "./ui/common/IconButton";
import {isNativePageScreen} from "./native/registry";
import "./ui/overlays/overlays.css";

export function App({workspace}:{workspace?:string}={}) {
  const auth=useAuthStore(s=>s.token),route=useNavigationStore(s=>s.route);
  const problem=useNavigationStore(s=>s.problem),pending=useNavigationStore(s=>s.pending);
  const session=useChatStore(s=>s.session),overlay=useOverlayStore(s=>s.toast),uiStatus=useOverlayStore(s=>s.uiStatus);
  const [settings,setSettings]=useState(false);
  const apps=useApplications();
  if(!auth)return <AppChrome><TokenScreen/></AppChrome>;
  const cwd=route.screen==="chat"?route.target.cwd:route.screen==="sessions"?route.cwd:undefined;
  const chatVisible=route.screen==="chat"&&session?.sessionFile===route.target.sessionFile&&!pending;
  const workspaceList=workspace&&(route.screen==='home'||route.screen==='sessions'||route.screen==='browse');
  return <MarkdownSession><PluginEntriesProvider entries={apps.entries??[]}><AppChrome sidebar={workspace?undefined:<ShellNav cwd={cwd} apps={<AppLinks apps={apps}/>}/>}>
    {!chatVisible&&!workspaceList&&<header className="topbar">{!workspace&&<NavToggle/>}{route.screen!=="home"&&<BackButton label={workspace?"返回":"返回主页"} fallback={()=>navigate(workspace?{screen:'sessions',cwd:workspace}:{screen:"home"})}/>}<strong>Aldera</strong><span className="spacer"/><IconButton aria-label="主题与设置" onClick={()=>setSettings(true)}><Icon slot="ui.moreV"/></IconButton><Appearance/></header>}
    {workspaceList?<SessionsScreen cwd={workspace}/>:route.screen==="cockpit"||isNativePageScreen(route.screen)?<AppPage apps={apps} screen={route.screen}/>:route.screen==="chat"?chatVisible?<ChatScreen workspace={workspace} key={route.target.sessionFile} sessionFile={route.target.sessionFile}/>:<SyncCapsule problem={problem} onRetry={()=>navigate(route)}/>:
      route.screen==="plugins"?<Plugins/>:route.screen==="session-skills"?<SessionSkills sessionFile={route.sessionFile}/>:route.screen==="lab-review"?<LabReview batchId={route.batchId}/>:route.screen==="lab-report"?<LabReport batchId={route.batchId}/>:route.screen==="ideas"?<Ideas cwd={route.cwd} sessionFile={route.sessionFile}/>:route.screen==="browse"?<BrowseScreen cwd={route.cwd}/>:route.screen==="sessions"?<SessionsScreen cwd={route.cwd}/>:route.screen==="ports"?<PortsScreen/>:route.screen==="settings"?<SettingsScreen/>:<HomeScreen/>}
    <CachedShellNotice/>
    <BackendNotice/>
    {settings&&<SessionMenu close={()=>setSettings(false)}/>}
    <ImageLightbox/><VideoLightbox/>{overlay&&<div id="toast" role="status" className="toast">{overlay}</div>}
    {uiStatus&&<div className="ui-status" role="status">{uiStatus}</div>}
  </AppChrome></PluginEntriesProvider></MarkdownSession>;
}
