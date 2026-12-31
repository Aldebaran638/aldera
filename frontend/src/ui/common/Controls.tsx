// 非聊天页的统一控件：Button 与 Input。screens/ 里不允许再直接裸写 <button>/<input>（门禁 native-control-in-screen）。
import type {ComponentProps} from "react";
import "./atoms.css";

export function Button({variant, bare, className, type = "button", ...rest}: ComponentProps<"button"> & {
  variant?: "primary" | "danger";
  // Self-sized custom controls (heatmap cells, status dots): keep only their own class, no ui-btn shell.
  bare?: boolean;
}){
  return <button {...rest} type={type} className={bare ? className : `ui-btn${variant ? ` ${variant}` : ""}${className ? ` ${className}` : ""}`}/>;
}

export function Input({className, ...rest}: ComponentProps<"input">){
  return <input {...rest} className={`ui-input${className ? ` ${className}` : ""}`}/>;
}
