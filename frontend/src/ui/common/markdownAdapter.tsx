// Markdown 资源与预览的注入点：common/ 只定义接口，业务层负责接上 store 与 transport。
import {createContext, useContext, type ReactNode} from "react";

export interface ImageTarget {
  src: string;
  alt: string;
  gallery?: {src: string; alt: string}[];
}

export interface VideoTarget {
  path: string;
  src: string;
  alt: string;
  delivery?: string;
}

export interface MarkdownAdapter {
  fileUrl: (path: string, deliveryHash?: string) => string;
  probeFile?: (url: string) => Promise<{status: number; ok: boolean}>;
  openImage: (image: ImageTarget) => void;
  copy: (text: string) => void;
  /** Optional inline renderer for `file:` video links; without it they remain download links. */
  renderVideo?: (video: VideoTarget) => ReactNode;
}

export const defaultMarkdownAdapter: MarkdownAdapter = {
  fileUrl: path => path,
  openImage: () => {},
  copy: text => {
    if (typeof navigator !== "undefined" && navigator.clipboard) void navigator.clipboard.writeText(text);
  },
};

export const MarkdownAdapterContext = createContext<MarkdownAdapter>(defaultMarkdownAdapter);

export function MarkdownAdapterProvider({adapter, children}:{adapter: MarkdownAdapter; children: ReactNode}){
  return <MarkdownAdapterContext.Provider value={adapter}>{children}</MarkdownAdapterContext.Provider>;
}

export function useMarkdownAdapter(){
  return useContext(MarkdownAdapterContext);
}
