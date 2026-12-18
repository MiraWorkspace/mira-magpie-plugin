# 开发与发布

## 本地安装

```sh
magpie plugin add /Volumes/VrenDisk/project/Mira/mira-magpie-plugin
```

在 magpie 中打开一次 Mira，然后在「使用 → Agent」打开 Mira 开关，重新打开 Mira 即可验证。

## 测试

```sh
npm test
```

测试覆盖 Agent 声明与 `connect()` 输出、模型选择解析、写入 `models.json`、已有配置复用与断开恢复。

## 目录

```text
mira.agent.js                   Agent 声明与 connect()
index.mjs                       定时同步 / 恢复
lib/mira-config.mjs             纯函数：选择解析、写入、恢复
lib/mira-files.mjs              Mira 文件路径与原子写入
test/mira-config.test.mjs       Node 测试
```

## 发布到 magpie 插件列表

- **未审核自动发现**：把仓库设为公开并添加 GitHub topic `magpie-plugin`。magpie 会按 `package.json` 中的 `magpie.agent` 显示在「发现 → Agent」，显示为「未审核」。
- **magpie 社区认证**：向 `magpie-community/plugins` 提 PR，把包放入 `packages/` 并在 `registry.json` 添加 `kind: "agent"` 条目，即可带「magpie 社区」徽章展示。
