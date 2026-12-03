# MatrixBrowser Studio

类 AdsPower 一体化防关联环境浏览器 + 多平台（YouTube / TikTok / Facebook）全类型内容自动发布桌面客户端。

## 快速启动

- **方式一（双击即用）**：直接双击项目根目录下的 `start-studio.bat`（或 `启动客户端.bat`）。
- **方式二（开发热更新模式）**：
  ```powershell
  cd C:\Users\lemu\.gemini\antigravity\scratch\matrix-browser
  npm run dev
  ```

## 标准使用流程（实现“环境够干净 + 一次登录永久使用”）

1. **启用 C++ 级反指纹内核**：打开客户端左侧 **「内核与设置」**，点击「一键在线下载安装 fingerprint-chromium」（或下载解压后点击「指定本地解压好的 chrome.exe」）。启用后，每个环境都会通过固定硬件种子 `--fingerprint=<seed>` 在 C++ 底层隔离 Canvas、WebGL、Audio 与硬件特征。
2. **导入代理 IP**：在 **「代理 IP 池」** 批量粘贴你的 `SOCKS5 / HTTP` 住宅代理（支持 `socks5://user:pass@host:port` 或 `host:port:user:pass`），点击测速验真。
3. **创建环境并完成首次登录**：
   - 在 **「环境管理」** 新建环境，绑定代理与目标平台（Facebook 可选填公共主页链接）。
   - 点击 **「打开」** 按钮（此时以**零 WebDriver / 零 CDP 附加的纯净原生进程**启动，并自动将浏览器时区和语言对齐到代理 IP 所在国家）。
   - 在弹出的窗口手动登录一次账号，关闭窗口后登录态即永久保存在 `data/profiles/<profileId>` 独立目录中。
4. **一键自动发布**：
   - 在 **「自动发布台」** 选择 **竖屏短视频 / 横屏长视频 / 多图与图文动态**，选择本地视频或图片，填写标题、文案与 `#话题标签`，勾选右侧一个或多个账号环境，点击启动发布（或设置定时发布）。
   - 在 **「任务队列」** 实时查看步骤日志；若遇首次未登录或平台临时确认弹窗，任务会自动挂起等待你在窗口点过，点完点击「我已完成，继续执行」即可。

## 后续扩展第 4 个平台

系统采用插件化平台注册架构：
1. 参考 `src/main/automation/adapters/tiktok.ts` 新建平台适配器文件，实现 `IPlatformAdapter` 接口。
2. 在 `src/main/automation/adapters/index.ts` 中调用 `registry.register(new YourNewAdapter())`，前端环境创建器与发布工作台即会自动识别并展示新平台。
