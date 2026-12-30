# 第三方依赖与授权范围

本项目通过 GitHub 源码交付。权利人保留自有代码的权利，本次不授予新的复制、修改或再分发许可。仓库可见性不等于开源许可。上游代码、商标、图标及独立网关各自适用原条款。

下表来自 x86_64 干净安装，按包清单汇总，包含运行时内嵌依赖和前端开发工具，不代表所有包都进入浏览器。确切来源和完整性见两份 package-lock.json。独立子模块、Android、容器镜像和系统软件不含在表中。容器配置中的 jiti 另见 `containers/dev/pi-config/jiti/LICENSE`。

发布二进制或合并第三方代码前，须复核上游 LICENSE、NOTICE、署名、字体与图标权属，随包保留所需文本。没有声明的组件不能推定为 MIT。尤其注意 Pi Runtime 包装层与内部 Pi 包是分别核对的对象。

## node_modules（127 个名称与版本组合）

### 0BSD

`tslib@2.8.1`

### Apache-2.0

`@aws-sdk/client-bedrock-runtime@3.1127.0`, `@aws-sdk/core@3.977.9`, `@aws-sdk/credential-provider-env@3.972.70`, `@aws-sdk/credential-provider-http@3.972.72`, `@aws-sdk/credential-provider-ini@3.973.15`, `@aws-sdk/credential-provider-login@3.972.77`, `@aws-sdk/credential-provider-node@3.972.82`, `@aws-sdk/credential-provider-process@3.972.70`, `@aws-sdk/credential-provider-sso@3.973.14`, `@aws-sdk/credential-provider-web-identity@3.972.76`, `@aws-sdk/eventstream-handler-node@3.972.34`, `@aws-sdk/middleware-eventstream@3.972.29`, `@aws-sdk/middleware-websocket@3.972.52`, `@aws-sdk/nested-clients@3.997.44`, `@aws-sdk/signature-v4-multi-region@3.996.46`, `@aws-sdk/token-providers@3.1116.0`, `@aws-sdk/token-providers@3.1127.0`, `@aws-sdk/types@3.974.5`, `@aws-sdk/xml-builder@3.972.40`, `@aws/lambda-invoke-store@0.3.0`, `@google/genai@3.6.1`, `@silvia-odwyer/photon-node@0.3.4`, `@smithy/core@3.33.3`, `@smithy/credential-provider-imds@4.5.2`, `@smithy/fetch-http-handler@5.8.0`, `@smithy/node-http-handler@4.12.1`, `@smithy/signature-v4@5.7.3`, `@smithy/types@4.18.0`, `ecdsa-sig-formatter@1.0.11`, `gaxios@7.1.4`, `gcp-metadata@8.1.2`, `google-auth-library@10.6.2`, `google-logging-utils@1.1.3`, `long@5.3.2`, `lovely-mermaid@0.3.3`, `openai@7.59.0`

### BSD-3-Clause

`@protobufjs/aspromise@1.1.2`, `@protobufjs/base64@1.1.2`, `@protobufjs/codegen@2.0.5`, `@protobufjs/eventemitter@1.1.1`, `@protobufjs/fetch@1.1.1`, `@protobufjs/float@1.0.2`, `@protobufjs/path@1.1.2`, `@protobufjs/pool@1.1.0`, `@protobufjs/utf8@1.1.1`, `buffer-equal-constant-time@1.0.1`, `diff@8.0.4`, `highlight.js@10.7.3`, `protobufjs@7.6.6`

### BlueOak-1.0.0

`@isaacs/nonrecursive-glob-match@1.0.3`, `lru-cache@11.4.0`, `minimatch@11.0.3`

### ISC

`graceful-fs@4.2.11`, `hosted-git-info@9.0.3`, `isexe@2.0.0`, `semver@7.8.5`, `signal-exit@3.0.7`, `which@2.0.2`, `yaml@2.9.0`

### MIT

`@aldebaran638/usage-hub@0.1.0`, `@anthropic-ai/sdk@0.129.0`, `@babel/runtime@7.29.10`, `@earendil-works/pi-agent-core@1.7.0`, `@earendil-works/pi-ai@1.7.0`, `@earendil-works/pi-codemode@1.7.0`, `@earendil-works/pi-coding-agent@1.7.0`, `@earendil-works/pi-mcp@1.7.0`, `@earendil-works/pi-schema@1.7.0`, `@earendil-works/pi-telemetry@1.7.0`, `@earendil-works/pi-tui@1.7.0`, `@lydell/node-pty-linux-x64@1.2.0-beta.18`, `@lydell/node-pty@1.2.0-beta.18`, `@stablelib/base64@1.0.1`, `@types/node@22.19.19`, `@types/retry@0.12.0`, `agent-base@7.1.4`, `agent-base@9.0.0`, `balanced-match@4.0.4`, `base64-js@1.5.1`, `bignumber.js@9.3.1`, `bowser@2.14.1`, `brace-expansion@5.0.12`, `chalk@6.0.0`, `cross-spawn@7.0.6`, `data-uri-to-buffer@4.0.1`, `debug@4.4.3`, `extend@3.0.2`, `fetch-blob@3.2.0`, `formdata-polyfill@4.0.10`, `get-east-asian-width@1.6.0`, `http-proxy-agent@9.1.0`, `https-proxy-agent@7.0.6`, `https-proxy-agent@9.1.0`, `ignore@7.0.8`, `jiti@2.7.0`, `json-bigint@1.0.0`, `json-schema-to-ts@3.1.1`, `jwa@2.0.1`, `jws@4.0.1`, `marked-cjk-friendly@0.1.2`, `marked@18.0.11`, `ms@2.1.3`, `node-domexception@1.0.0`, `node-fetch@3.3.2`, `p-retry@4.6.2`, `partial-json@0.1.7`, `path-key@3.1.1`, `proper-lockfile@4.1.2`, `proxy-agent-negotiate@1.1.0`, `quickjs-wasi@3.6.2`, `retry@0.12.0`, `retry@0.13.1`, `safe-buffer@5.2.1`, `shebang-command@2.0.0`, `shebang-regex@3.0.0`, `standardwebhooks@1.1.1`, `ts-algebra@2.0.0`, `typebox@1.3.27`, `typebox@1.4.7`, `undici-types@6.21.0`, `undici@8.12.4`, `web-streams-polyfill@3.3.3`, `ws@8.21.0`, `ws@8.23.0`

### Unlicense

`fast-sha256@1.3.0`

### 未声明

`@aldebaran638/pi-runtime@1.7.0-aldebaran.7d40c8d9e275`

## frontend/node_modules（321 个名称与版本组合）

### Apache-2.0

`@eslint/config-array@0.23.7`, `@eslint/config-helpers@0.7.0`, `@eslint/core@1.2.1`, `@eslint/object-schema@3.0.5`, `@eslint/plugin-kit@0.7.3`, `@humanfs/core@0.19.2`, `@humanfs/node@0.16.8`, `@humanfs/types@0.15.0`, `@humanwhocodes/module-importer@1.0.1`, `@humanwhocodes/retry@0.4.3`, `aria-query@5.3.0`, `baseline-browser-mapping@2.11.43`, `eslint-visitor-keys@3.4.3`, `eslint-visitor-keys@5.0.1`, `expect-type@1.4.0`, `typescript@5.9.3`, `xml-name-validator@5.0.0`

### BSD-2-Clause

`entities@9.0.0`, `eslint-scope@9.1.2`, `espree@11.2.0`, `esrecurse@4.3.0`, `estraverse@5.3.0`, `esutils@2.0.3`, `uri-js@4.4.1`, `webidl-conversions@8.0.1`

### BSD-3-Clause

`esquery@1.7.0`, `source-map-js@1.2.4`, `tough-cookie@6.1.0`

### BlueOak-1.0.0

`@isaacs/nonrecursive-glob-match@1.1.0`, `lru-cache@11.6.0`, `minimatch@11.0.12`

### CC-BY-4.0

`caniuse-lite@1.0.30001832`

### ISC

`@ungap/structured-clone@1.4.0`, `electron-to-chromium@1.5.505`, `flatted@3.6.1`, `glob-parent@6.0.2`, `isexe@2.0.0`, `lru-cache@5.1.1`, `picocolors@1.1.1`, `saxes@6.0.0`, `semver@6.3.2`, `semver@7.8.6`, `siginfo@2.0.0`, `which@2.0.2`, `yallist@3.1.1`

### MIT

`@babel/code-frame@7.29.17`, `@babel/compat-data@7.29.17`, `@babel/core@7.29.17`, `@babel/generator@7.29.17`, `@babel/helper-compilation-targets@7.29.17`, `@babel/helper-globals@7.29.17`, `@babel/helper-module-imports@7.29.17`, `@babel/helper-module-transforms@7.29.17`, `@babel/helper-plugin-utils@7.29.17`, `@babel/helper-string-parser@7.29.17`, `@babel/helper-validator-identifier@7.29.17`, `@babel/helper-validator-option@7.29.17`, `@babel/helpers@7.29.17`, `@babel/parser@7.29.18`, `@babel/plugin-transform-react-jsx-self@7.29.7`, `@babel/plugin-transform-react-jsx-source@7.29.7`, `@babel/runtime@7.29.17`, `@babel/template@7.29.17`, `@babel/traverse@7.29.18`, `@babel/types@7.29.18`, `@cacheable/memory@2.2.0`, `@cacheable/utils@2.5.0`, `@esbuild/linux-x64@0.28.2`, `@eslint-community/eslint-utils@4.10.1`, `@eslint-community/regexpp@4.12.4`, `@eslint/js@10.0.1`, `@exodus/bytes@1.16.0`, `@jridgewell/gen-mapping@0.3.13`, `@jridgewell/remapping@2.3.5`, `@jridgewell/resolve-uri@3.1.3`, `@jridgewell/sourcemap-codec@1.6.0`, `@jridgewell/trace-mapping@0.3.31`, `@keyv/bigmap@1.3.1`, `@keyv/serialize@1.1.1`, `@rolldown/pluginutils@1.0.0-rc.3`, `@rollup/rollup-linux-x64-gnu@4.70.2`, `@standard-schema/spec@1.1.0`, `@testing-library/dom@10.4.2`, `@testing-library/react@16.3.3`, `@types/aria-query@5.0.4`, `@types/babel__core@7.20.5`, `@types/babel__generator@7.27.1`, `@types/babel__template@7.4.4`, `@types/babel__traverse@7.28.0`, `@types/chai@5.2.3`, `@types/debug@4.1.13`, `@types/deep-eql@4.0.2`, `@types/esrecurse@4.3.1`, `@types/estree-jsx@1.0.5`, `@types/estree@1.0.11`, `@types/hast@3.0.5`, `@types/json-schema@7.0.15`, `@types/mdast@4.0.4`, `@types/ms@2.1.0`, `@types/node@22.20.7`, `@types/react-dom@19.2.7`, `@types/react@19.2.18`, `@types/unist@2.0.11`, `@types/unist@3.0.3`, `@typescript-eslint/eslint-plugin@8.75.0`, `@typescript-eslint/parser@8.75.0`, `@typescript-eslint/project-service@8.75.0`, `@typescript-eslint/scope-manager@8.75.0`, `@typescript-eslint/tsconfig-utils@8.75.0`, `@typescript-eslint/type-utils@8.75.0`, `@typescript-eslint/types@8.75.0`, `@typescript-eslint/typescript-estree@8.75.0`, `@typescript-eslint/utils@8.75.0`, `@typescript-eslint/visitor-keys@8.75.0`, `@vitejs/plugin-react@5.2.0`, `@vitest/expect@4.1.12`, `@vitest/mocker@4.1.12`, `@vitest/pretty-format@4.1.12`, `@vitest/runner@4.1.12`, `@vitest/snapshot@4.1.12`, `@vitest/spy@4.1.12`, `@vitest/utils@4.1.12`, `acorn-jsx@5.3.2`, `acorn@8.19.0`, `ajv@6.15.0`, `ansi-regex@5.0.1`, `ansi-styles@5.2.0`, `assertion-error@2.0.1`, `bail@2.0.2`, `balanced-match@4.0.4`, `bcp-47-match@2.0.3`, `bcp-47@2.1.2`, `brace-expansion@5.1.2`, `browserslist@4.29.6`, `cacheable@2.5.0`, `ccount@2.0.1`, `chai@6.3.0`, `character-entities-html4@2.1.0`, `character-entities-legacy@3.0.0`, `character-entities@2.0.2`, `character-reference-invalid@2.0.1`, `comma-separated-tokens@2.0.3`, `convert-source-map@2.0.0`, `cross-spawn@7.1.2`, `csstype@3.2.4`, `data-urls@8.0.0`, `debug@4.4.3`, `decimal.js@10.6.0`, `decode-named-character-reference@1.3.0`, `deep-is@0.1.4`, `dequal@2.0.3`, `devlop@1.1.0`, `dom-accessibility-api@0.5.16`, `es-module-lexer@2.3.2`, `esbuild@0.28.2`, `escalade@3.2.0`, `escape-string-regexp@4.0.0`, `escape-string-regexp@5.0.0`, `eslint@10.16.0`, `estree-util-is-identifier-name@3.0.0`, `estree-walker@3.0.3`, `extend@3.0.2`, `fast-deep-equal@3.1.3`, `fast-json-stable-stringify@2.1.0`, `fast-levenshtein@2.0.6`, `fdir@6.5.0`, `file-entry-cache@11.1.5`, `find-up@5.0.0`, `flat-cache@6.1.23`, `gensync@1.0.0-beta.2`, `globals@16.5.0`, `hashery@1.5.1`, `hast-util-to-jsx-runtime@2.3.7`, `hast-util-whitespace@3.0.0`, `hookified@1.15.1`, `hookified@2.2.0`, `html-encoding-sniffer@7.0.0`, `html-url-attributes@3.0.1`, `ignore@5.3.2`, `ignore@7.0.17`, `imurmurhash@0.1.4`, `inline-style-parser@0.2.9`, `is-alphabetical@2.0.1`, `is-alphanumerical@2.0.1`, `is-decimal@2.0.1`, `is-extglob@2.1.1`, `is-glob@4.0.3`, `is-hexadecimal@2.0.1`, `is-plain-obj@4.1.0`, `is-potential-custom-element-name@1.0.1`, `js-tokens@4.0.0`, `jsdom@31.0.1`, `jsesc@3.1.0`, `json-schema-traverse@0.4.1`, `json-stable-stringify-without-jsonify@1.0.1`, `json5@2.2.3`, `keyv@5.6.0`, `levn@0.4.1`, `locate-path@6.0.0`, `longest-streak@3.1.0`, `lz-string@1.5.0`, `magic-string@0.30.21`, `markdown-table@3.1.0`, `mdast-util-find-and-replace@3.0.5`, `mdast-util-from-markdown@2.1.0`, `mdast-util-gfm-autolink-literal@2.1.2`, `mdast-util-gfm-footnote@2.1.0`, `mdast-util-gfm-strikethrough@2.0.1`, `mdast-util-gfm-table@2.0.1`, `mdast-util-gfm-task-list-item@2.0.1`, `mdast-util-gfm@3.1.0`, `mdast-util-mdx-expression@2.0.1`, `mdast-util-mdx-jsx@3.2.2`, `mdast-util-mdxjs-esm@2.0.1`, `mdast-util-phrasing@4.1.0`, `mdast-util-to-hast@13.2.2`, `mdast-util-to-markdown@2.2.6`, `mdast-util-to-string@4.0.0`, `micromark-core-commonmark@2.0.4`, `micromark-extension-gfm-autolink-literal@2.1.0`, `micromark-extension-gfm-footnote@2.1.0`, `micromark-extension-gfm-strikethrough@2.1.0`, `micromark-extension-gfm-table@2.1.2`, `micromark-extension-gfm-tagfilter@2.0.0`, `micromark-extension-gfm-task-list-item@2.1.0`, `micromark-extension-gfm@3.0.0`, `micromark-factory-destination@2.0.1`, `micromark-factory-label@2.0.1`, `micromark-factory-space@2.1.0`, `micromark-factory-title@2.0.1`, `micromark-factory-whitespace@2.0.1`, `micromark-util-character@2.1.1`, `micromark-util-chunked@2.0.1`, `micromark-util-classify-character@2.0.1`, `micromark-util-combine-extensions@2.0.1`, `micromark-util-decode-numeric-character-reference@2.0.2`, `micromark-util-decode-string@2.0.1`, `micromark-util-edit-map@1.0.0`, `micromark-util-encode@2.0.1`, `micromark-util-html-tag-name@2.0.1`, `micromark-util-normalize-identifier@2.0.1`, `micromark-util-resolve-all@2.0.1`, `micromark-util-sanitize-uri@2.0.1`, `micromark-util-subtokenize@2.1.0`, `micromark-util-symbol@2.0.1`, `micromark-util-types@2.0.3`, `micromark@4.0.3`, `ms@2.1.3`, `nanoid@3.3.20`, `natural-compare@1.4.0`, `node-releases@2.0.68`, `obug@2.2.1`, `optionator@0.9.4`, `p-limit@3.1.0`, `p-locate@5.0.0`, `parse-entities@4.0.2`, `parse5-parser-stream@8.1.1`, `parse5@8.1.1`, `path-exists@4.0.0`, `path-key@3.1.1`, `pathe@2.0.3`, `picomatch@4.0.7`, `postcss@8.5.34`, `prelude-ls@1.2.1`, `pretty-format@27.5.1`, `property-information@7.2.0`, `punycode@2.3.1`, `qified@0.10.1`, `react-dom@19.2.9`, `react-is@17.0.2`, `react-markdown@10.1.0`, `react-refresh@0.18.0`, `react@19.2.9`, `remark-gfm@4.0.1`, `remark-parse@11.0.0`, `remark-rehype@11.1.2`, `remark-stringify@11.0.0`, `rollup@4.70.2`, `scheduler@0.27.0`, `shebang-command@2.0.0`, `shebang-regex@3.0.0`, `space-separated-tokens@2.0.2`, `stackback@0.0.2`, `std-env@4.3.0`, `stringify-entities@4.0.5`, `style-to-object@2.0.2`, `tinybench@2.9.0`, `tinyexec@1.5.1`, `tinyglobby@0.2.17`, `tinyrainbow@3.2.1`, `tldts-core@7.5.4`, `tldts@7.5.4`, `tr46@7.0.0`, `trim-lines@3.0.1`, `trough@2.2.0`, `ts-api-utils@2.5.0`, `type-check@0.4.0`, `typescript-eslint@8.75.0`, `undici-types@6.21.0`, `undici@8.14.1`, `unified@11.0.5`, `unist-util-is@6.0.1`, `unist-util-position@5.0.0`, `unist-util-stringify-position@4.0.0`, `unist-util-visit-parents@6.1.0`, `unist-util-visit@5.2.0`, `update-browserslist-db@1.4.0`, `vfile-message@4.0.4`, `vfile@6.0.3`, `vite@7.3.8`, `vitest@4.1.12`, `w3c-xmlserializer@6.0.0`, `whatwg-mimetype@5.0.0`, `whatwg-url@17.3.1`, `why-is-node-running@2.3.0`, `word-wrap@1.2.5`, `xmlchars@2.2.0`, `yocto-queue@0.1.0`, `zod@4.6.7`, `zustand@5.1.0`, `zwitch@2.0.4`
