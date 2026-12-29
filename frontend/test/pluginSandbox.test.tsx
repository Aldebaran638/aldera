import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {PluginSandbox} from "../src/components/plugins/PluginSandbox";

afterEach(()=>{cleanup();vi.unstubAllGlobals();});

test("only the current private port can close its own page",()=>{
  const ports:MessagePort[]=[];
  vi.stubGlobal("MessageChannel",class {
    port1={onmessage:null,close:vi.fn()};
    port2={};
    constructor(){ports.push(this.port1 as unknown as MessagePort);}
  });
  const close=vi.fn();
  const view=render(<PluginSandbox html="one" title="page" onClose={close}/>);
  const load=()=>{
    const frame=screen.getByTitle("page") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.referrerPolicy||frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    const send=vi.spyOn(frame.contentWindow!,"postMessage").mockImplementation(()=>{});
    fireEvent.load(frame);
    expect(send).toHaveBeenCalledWith("aldera:page:v1","*",[{}]);
  };
  load();
  window.dispatchEvent(new MessageEvent("message",{data:"close"}));
  view.rerender(<PluginSandbox html="two" title="page" onClose={close}/>);
  load();
  expect(ports[0]!.close).toHaveBeenCalled();
  ports[0]!.onmessage!(new MessageEvent("message",{data:"close"}));
  expect(close).not.toHaveBeenCalled();
  ports[1]!.onmessage!(new MessageEvent("message",{data:"close"}));
  expect(close).toHaveBeenCalledTimes(1);
});

test.each(["PiMobileAndroid","PiSessionSocket"])("block frame when %s is injected",name=>{
  vi.stubGlobal(name,{});
  render(<PluginSandbox html="untrusted" title="page" onClose={vi.fn()}/>);
  expect(screen.queryByTitle("page")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("系统浏览器");
});
