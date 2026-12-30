# Tournament Studio 赛事工作室

**Windows x64 · V1.5.9 完结版 · 赛季时间轴**

赛事工作室是一款本地运行的赛事管理与模拟工具。可以录入比分，也可以模拟比赛，按赛季追踪晋级资格、年度积分、战队实力和历届荣誉。本仓库包含 Windows 桌面端、前端源码和自动化测试。

## 运行正式版

从 `v1.5.9` 的发行附件中选择一个程序。安装版和便携版共用当前 Windows 用户的存档。

| 文件 | 用途 |
| --- | --- |
| `Tournament-Studio-Setup-1.5.9-Final.exe` | 安装到本机 |
| `Tournament-Studio-Windows-1.5.9-Final.exe` | 直接运行 |
| `SHA256.txt` | 核对两个 EXE 的 SHA-256 |
| `使用说明.txt` | 初次使用、赛季流程和备份说明 |

启动后确认标题含有“V1.5.9 完结版”。升级前先导出完整备份并关闭旧窗口。旧版可能无法识别新的分档与结算规则，请避免用旧版继续比赛。

## 组织一个赛季

1. 在队伍管理中创建赛区和战队。使用 KCC 预设时，准备四个赛区，每区 16 支战队。
2. 在系列赛中新建系列，选择「KCC · 三联赛三世界赛」。也可以在独立赛事中使用小组赛、瑞士轮、淘汰赛或自由组合赛制。
3. 按时间轴推进春季赛、挑战赛、夏季赛、季中赛、秋季赛和全球总决赛。全季共 15 届，同一期共用赛前实力。完成本期全部赛事后统一结算。
4. 查看赛区年度积分和总决赛资格。赛季结束后默认继承实力并执行季末自然调整。需要保留自动晋级时，保持固定名单选项关闭。

## 存档和恢复

桌面端将数据保存在当前用户的 `%APPDATA%\Tournament Studio`，主数据库为 `tournaments-147.sqlite`。移动便携版 EXE 不会迁移数据。换机前通过存档管理导出完整备份，在目标机器上导入并核对。浏览器开发模式使用独立存储。

源码和发行附件不包含用户存档、预置战队名单、个人赛程或签名材料。测试升级和迁移时请使用隔离的存档副本。

## 从源码构建

在 Windows x64 上准备 Node.js 22.12 或更新版本、pnpm 11.25.0 和 npm。前端依赖由根目录的 `pnpm-lock.yaml` 锁定，桌面端依赖由 `desktop/package-lock.json` 锁定。以下命令从仓库根目录运行。

```powershell
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run test
pnpm run build
```

`pnpm run dev` 启动浏览器开发服务器，地址为 `http://127.0.0.1:5173/`。生产资源输出到 `dist/`。

请保留根目录的 `tailwind-classes.txt`。Tailwind 会自动扫描项目文本。文件中列出了原发行版样式表使用的 12 个工具类，确保精简开发资料后仍能生成相同的 CSS。

如需制作 Windows 安装版和便携版，继续执行以下命令。首次打包需要可用的 Electron 和 electron-builder 依赖及工具缓存，缺失时构建工具可能访问网络。

```powershell
npm --prefix desktop ci
npm --prefix desktop run dist
```

桌面打包脚本会重新构建前端，并将两个 x64 程序输出到 `release/windows/`。构建工具使用默认文件名，正式附件另加了 Final 标识。重新打包后应为新文件重新生成校验值。

## 源码导航

| 路径 | 职责 |
| --- | --- |
| `src/app/`、`src/components/` | 应用入口、工作台和比赛界面 |
| `src/ecosystem/` | 赛季时间轴、资格、积分、荣誉与跨季继承 |
| `src/circuit/` | 实力计算、临场状态与历史战绩 |
| `src/flow/`、`src/composed/` | 组合赛制、阶段衔接与模拟 |
| `src/infrastructure/` | 存储、分区及备份 |
| `desktop/` | Electron 主进程、预加载桥接、SQLite 数据库与打包配置 |

赛季回归用例见 [kcc.test.ts](src/ecosystem/kcc.test.ts)，版本说明见 [CHANGELOG.md](CHANGELOG.md)。
