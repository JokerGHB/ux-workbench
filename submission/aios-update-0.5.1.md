# AIOS 更新版本 · 0.5.1 逐字段清单

**结论先说：只换 tgz 不够。** 后台条目里存着 `version` 和 `tarball_sha256`，Desktop 安装时会先比对 sha256、再要求包内版本等于条目里的 `version`。只换包不改这两项，用户点安装会校验失败。

---

## 0.5.1 要改的两个地方

编辑页：`https://web.aios.cloud/#/console/platform/plugins/ast_01a1f84a-0675-705b-a150-c6695883b4dd/edit`

| 字段（界面文案） | 旧值（0.5.0） | **新值（0.5.1）** |
|---|---|---|
| Version / 版本 | `0.5.0` | **`0.5.1`** |
| Tarball SHA-256 | `4c860ec7…5e7f` | **`77beb83a906d430aa6e1aaba1632a5d7fd9acc08a21bc80bd0977d272d7a35b`** |

**不用改**：Tarball 地址，仍是固定跟随 latest 的那一条

```
https://github.com/JokerGHB/ux-workbench/releases/latest/download/dsh-ux-workbench.tgz
```

简介文案与截图也不用动：0.5.1 没有新增入口，修的都是已有界面的行为。

---

## 这一版修了什么

包内 `lib/client.js` 和 `dsh/preview.js` 两份文件落后于源码，导致 0.5.0 的包里有以下两个问题：

1. **右栏「网页展示」和「AI 对话」会同时亮**。检测跑完、报告落到详情那一处只调了 `setPreviewOpen(true)`，没关对话，于是右栏同时冒出网页和对话，顶栏两个开关一起高亮。现在把「抢这个位置」收成 `showPreviewPane` / `showChatPane`，并把互斥落到 `previewShowing = previewOpen && !chatOpen` 上，即便以后又漏一处也只影响显示，不会再出现双高亮。
2. **点一条缺陷时右栏画面整块跳成近景**。定位时裁到目标周边再按 2 倍密度截，用户失去页面上下文、分不清位置。现在不裁剪，整帧截、画质 q76（面板里按栏宽等比缩放到约 41%，看不出差别），滚动加高亮框已足以指出位置。

---

## 顺序很重要：必须同步改

因为地址固定跟随 latest，**一发布新 Release，这个地址就已经指向新包了**。此时若条目还没改，sha256 比对立刻失败。所以发 Release 和改条目要在同一时间段内完成。

---

## 更新后的验证

1. 保存条目，确认 Version 显示 `0.5.1`。
2. 列表页点「发布目录快照」，scope 选 **workbench**。
3. 刷新 `https://web.aios.cloud/plugin-market/workbenches.json`，确认该条的 `version` 和 `distribution.version` 都是 `0.5.1`，`distribution.sha256` 是 `77beb83a…a35b`。
4. Desktop 市场里重新安装，**重启 Harness** 后打开：跑完一次检测，确认右栏只亮一个开关；点一条缺陷，确认画面仍是整页而不是近景。

---

## 0.5.1 包的事实

- 文件：`dsh-ux-workbench-0.5.1.tgz`
- sha256：`77beb83a906d430aa6e1aaba1632a5d7fd9acc08a21bc80bd0977d272d7a35b`
- 大小：186,885 字节（0.18 MiB，上限 8 MiB）
- 18 个文件，与工作区逐字节一致
- 包内 `package.json` version = `0.5.1`，license = MIT
- `node scripts/check-package.mjs` 通过；`npm test` 43/43 通过（新增 `test/pane-exclusivity.test.mjs` 3 条）
- Release：`v0.5.1`，资产名 `dsh-ux-workbench.tgz`（固定文件名，与 `-0.5.1.tgz` 同哈希）