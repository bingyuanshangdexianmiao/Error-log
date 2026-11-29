# Error Log

Error Log 把 Foundry Virtual Tabletop（FVTT）客户端的错误、警告和信息整理到游戏内的日志窗口。遇到模组冲突时，出现问题的玩家可以直接导出报告交给 GM 或模组作者，无需打开浏览器开发者工具。每位玩家只会看到自己客户端的记录，GM 不会自动收到其他人的日志。

## 手动安装

当前版本为 `1.0.0`。[模组清单](<module.json>) 声明最低支持 FVTT V13，`verified` 为 V14。

1. 在仓库页面选择 **Code → Download ZIP** 并解压，或用 Git 克隆本仓库。
2. 将含有 [module.json](<module.json>) 的那一层目录命名为 `Error-log`，放入 Foundry 用户数据目录的 `Data/modules/` 下。安装后的清单路径应为 `Data/modules/Error-log/module.json`，不要多套一层目录。
3. 重启 Foundry，进入世界，由 GM 在「管理模组」中启用 **Error Log**。

## 遇到报错时

1. **在出问题的客户端打开查看器。** 模组会采集 `console.error`、`console.warn`、`console.info`、未捕获异常和未处理的 Promise 拒绝；不会采集普通的 `console.log` 或服务器日志。点击虫形悬浮图标即可查看记录。图标可以拖动，也可以在模组设置中锁定位置。
2. **找到相关记录。** 选择「错误」「警告」或「信息」，输入关键词，或切换到正则模式搜索。点击高亮的源文件位置可复制路径和行号。「管理屏蔽」可用文本或正则规则阻止后续匹配的日志被收录，不会删除已有记录。
3. **刷新前导出。** 点击「复制」获得 JSON 报告，或导出 JSON、TXT 文件。JSON 包含 Foundry 和游戏系统版本，以及模组列表、版本和启用状态，适合排查冲突；TXT 更方便直接阅读。界面仅显示最近 100 条匹配记录，但复制和导出会包含**当前分类和搜索条件下的全部匹配记录**。

日志只保存在当前页面内存中，刷新后会丢失；屏蔽规则、图标位置和锁定状态保存在客户端。分享报告前，请检查日志内容和路径是否含有不希望公开的信息。

## 项目结构与开发约定

| 文件 | 用途 |
| --- | --- |
| [module.json](<module.json>) | 声明模组标识、版本、兼容性及加载入口 |
| [scripts/main.js](<scripts/main.js>) | 采集和导出日志，管理查看器，并注册 Foundry 钩子和设置 |
| [templates/log-viewer.html](<templates/log-viewer.html>) | 日志查看器的 Handlebars 模板 |
| [styles/style.css](<styles/style.css>) | 查看器、屏蔽规则窗口和错误提示的样式 |

本项目无需构建。Git 提交信息统一使用中文，简要说明本次改动。
