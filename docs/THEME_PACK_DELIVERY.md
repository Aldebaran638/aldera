# 最终交付格式：一个 `theme.js` 文件

请直接回传一个名为 **`theme.js`** 的 UTF-8 JavaScript 源文件，供用户下载。无须把参考源码、文档或检查器打包回传，也不要只给补丁、JSON 配置、解释文字或 Markdown 代码块。检查结果可以在回复里另附，不写进文件。若平台不能提供文件下载，再给一个完整代码块，明确让用户原样保存为 `theme.js`。

`theme.js` 是在 π Mobile 的 `app.js` **之后**加载的传统浏览器脚本，不是 ES 模块；无 `import` / `export`、无第三方依赖、无外链素材。文件只定义一个插件，先验证再注册，不自动激活。使用小写 ASCII `id`（如 `cold-archive`），`name` 为用户可见名称。下面结构可直接用作起点，包内 `theme.js` 也是可运行模板：

```js
(() => {
  const plugin = {
    id: "cold-archive",
    name: "冷战档案",
    tokens: { common: {}, dark: {}, light: {} },
    icons: {},
  };
  const engine = window.PiThemeEngine;
  const { valid, errors } = engine.validate(plugin);
  if (!valid) throw new Error(errors.join("\n"));
  engine.register(plugin);
})();
```

## 导入、验证与恢复（源码部署）

主题是与主页面同权限的脚本，并非沙箱插件。只安装自己审查过的文件，禁止读取令牌、访问网络或加载第三方脚本。`validate` 只检查结构，不提供安全隔离。

1. 在解压目录的 `theme.js` 把 `my-custom-theme` 改成 `sea-glass`，名称改为 `海玻璃`。将 `dark: {}, light: {}` 换成 `dark: {"--accent":"#64e4cb"}, light: {"--accent":"#006653"}`。运行 `node --check theme.js`。
2. 确认没有同名主题后，把文件复制为 Aldera 仓库的 `themes/sea-glass.js`。在 `frontend/src/theme/themeCatalog.ts` 的 `bundledThemes` 数组末尾加上 `,"sea-glass"`（在 `]` 之前）。在仓库根执行 `npm run build:frontend`，用新构建启动隔离实例。已有托管实例请走受管更新，不要覆盖正在使用的文件。
3. 刷新，打开主题菜单，点「海玻璃」。检查深浅两种模式的强调色、刷新后仍选中，再点「深蓝」恢复。调试时可用 `window.PiThemeEngine.getActive().id` 查看当前 ID，默认值为 `deep-blue`。若列表缺项，检查脚本请求、校验错误及「恢复已删除的主题」。新建按钮用于导出 ZIP，不是上传入口。

**交付前自检：** `node --check theme.js` 无报错；`PiThemeEngine.validate(plugin)` 无错误和警告；本地加载后主题能出现在列表，切换深浅模式均正常。编辑包的 `theme-source.json` 只是参考：要保留的运动钩子应写成 JS 函数，不能把 `{ "source": "…" }` 复制到成品里。
