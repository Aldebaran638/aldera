// 自绘视频播放器：默认只有封面、点击后才加载视频；不使用原生 controls；可放大到 Lightbox。
import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,test,vi} from "vitest";

const play=vi.fn(()=>Promise.resolve());
vi.mock("../src/store/runtime",()=>({api:{fileUrl:(path:string,session?:string,delivery?:string)=>`/api/file?${delivery?`delivery=${encodeURIComponent(delivery)}`:`path=${encodeURIComponent(path)}`}&s=${session??""}`},send:vi.fn()}));
const {VideoPlayer}=await import("../src/features/media/VideoPlayer");
const {VideoAttachment}=await import("../src/features/media/VideoAttachment");
const {VideoLightbox}=await import("../src/features/media/VideoLightbox");
const {useOverlayStore}=await import("../src/store/stores");
const {splitUploadNotes}=await import("../src/domain/chatModel");
const {MarkdownView:ChatMarkdownView}=await import("../src/features/chat/MarkdownView");

beforeEach(()=>{
  play.mockClear();
  Object.defineProperty(HTMLMediaElement.prototype,"play",{configurable:true,value:play});
  Object.defineProperty(HTMLMediaElement.prototype,"pause",{configurable:true,value:vi.fn()});
  Object.defineProperty(HTMLMediaElement.prototype,"load",{configurable:true,value:vi.fn()});
  useOverlayStore.setState({video:undefined});
});
afterEach(cleanup);

describe("VideoPlayer",()=>{
  test("默认只显示封面不加载视频，点播放后才挂载 video 并播放",()=>{
    const {container}=render(<VideoPlayer src="/api/file?v=1" poster="/cover.jpg" alt="clip.mp4"/>);
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector(".video-cover img")?.getAttribute("src")).toBe("/cover.jpg");
    fireEvent.click(screen.getByRole("button",{name:"播放 clip.mp4"}));
    const video=container.querySelector("video")!;
    expect(video).toBeTruthy();
    expect(video.getAttribute("src")).toBe("/api/file?v=1");
    expect(video.hasAttribute("controls")).toBe(false);
    expect(play).toHaveBeenCalled();
    expect(container.querySelector(".video-seek")).toBeTruthy();
  });

  test("没有封面时显示占位，仍可点播放",()=>{
    const {container}=render(<VideoPlayer src="/api/file?v=2" alt="no-cover.mp4"/>);
    expect(container.querySelector(".video-cover-empty")?.textContent).toContain("no-cover.mp4");
    fireEvent.click(screen.getByRole("button",{name:"播放 no-cover.mp4"}));
    expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/file?v=2");
  });

  test("点击画面切换播放/暂停，放大按钮回传进度与状态",()=>{
    const onExpand=vi.fn();
    const {container}=render(<VideoPlayer src="/api/file?v=3" alt="clip.mp4" onExpand={onExpand}/>);
    fireEvent.click(screen.getByRole("button",{name:"播放 clip.mp4"}));
    const video=container.querySelector("video")!;
    Object.defineProperty(video,"paused",{configurable:true,value:true});
    fireEvent.click(container.querySelector(".video-shade")!);
    expect(play).toHaveBeenCalledTimes(2);
    Object.defineProperty(video,"paused",{configurable:true,value:false});
    fireEvent.click(container.querySelector(".video-shade")!);
    expect(video.pause).toHaveBeenCalled();
    Object.defineProperty(video,"paused",{configurable:true,value:true});
    fireEvent.click(screen.getByRole("button",{name:"放大视频"}));
    expect(onExpand).toHaveBeenCalledWith(0,false);
  });

  test("支持静音切换与进度条角色",()=>{
    const {container}=render(<VideoPlayer src="/api/file?v=4" alt="clip.mp4"/>);
    fireEvent.click(screen.getByRole("button",{name:"播放 clip.mp4"}));
    fireEvent.click(screen.getByRole("button",{name:"静音"}));
    expect(container.querySelector("video")?.muted).toBe(true);
    expect(screen.getByRole("slider",{name:"播放进度"})).toBeTruthy();
  });
});

describe("视频附件与放大预览",()=>{
  test("视频附件引用存储路径及同名封面",()=>{
    const {container}=render(<VideoAttachment path="uploads/a.mp4" sessionFile="/tmp/s.jsonl" alt="a.mp4"/>);
    fireEvent.click(screen.getByRole("button",{name:"播放 a.mp4"}));
    const video=container.querySelector("video")!;
    expect(video.getAttribute("src")).toContain("uploads%2Fa.mp4");
    expect(video.getAttribute("poster")).toContain("uploads%2Fa.mp4.poster.jpg");
    fireEvent.click(screen.getByRole("button",{name:"放大视频"}));
    expect(useOverlayStore.getState().video?.src).toContain("uploads%2Fa.mp4");
  });

  test("聊天里的视频 file 链接直接渲染内联视频卡片，不走下载链接",()=>{
    const {container}=render(<ChatMarkdownView source="[simple-test.webm](file:/home/x/uploads/simple-test.webm)" sessionFile="/tmp/s.jsonl" deliveryFor={()=>"abc123"}/>);
    expect(container.querySelector(".video-attachment")).toBeTruthy();
    expect(container.querySelector("a.file-dl")).toBeNull();
    expect(container.querySelector("video")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"播放 simple-test.webm"}));
    const video=container.querySelector("video")!;
    expect(video.getAttribute("src")).toContain("delivery=abc123");
    expect(video.getAttribute("poster")).toContain("simple-test.webm.poster.jpg");
    expect(video.getAttribute("poster")).not.toContain("delivery=abc123");
  });

  test("VideoLightbox 用基础 Lightbox 壳显示自定义播放器",()=>{
    act(()=>useOverlayStore.setState({video:{src:"/v.mp4",alt:"v.mp4",autoplay:true}}));
    const {container}=render(<VideoLightbox/>);
    expect(screen.getByRole("dialog",{name:"视频预览"})).toBeTruthy();
    expect(container.querySelector("video")?.hasAttribute("controls")).toBe(false);
    fireEvent.click(screen.getByRole("button",{name:"关闭视频"}));
    expect(useOverlayStore.getState().video).toBeUndefined();
  });
});

describe("上传附注解析",()=>{
  test("视频与文件附注都从正文拆回附件名",()=>{
    const video=splitUploadNotes("看看这个\n📎 用户上传了视频 uploads/clip.mp4,请查看或处理。");
    expect(video.text).toBe("看看这个");
    expect(video.files).toEqual(["clip.mp4"]);
    const file=splitUploadNotes("📎 用户上传了文件 uploads/report.pdf,请读取处理。");
    expect(file.text).toBe("");
    expect(file.files).toEqual(["report.pdf"]);
  });
});
