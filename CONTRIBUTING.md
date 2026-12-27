# 参与 SmartOffice

欢迎提交可复现的问题、对现有功能的改进和测试。请用默认样例复现问题。附件仅使用独立演示环境的截图，移除浏览器个人信息、账号、令牌和真实办公数据。

## 本地验证

使用 Node.js 24 和 `npm ci`。安装工作台的环境执行 `wb verify`，以生成的 `.wb/reports/verify-*.md` 为准。其他环境依次执行 `npm run typecheck`、`npm test`、`npm run build`。检查 [持续集成流程](.github/workflows/ci.yml) 了解其他依赖。

数据库集成测试和浏览器测试会清理指定的测试库。请仅使用独立的 MySQL 实例和 `smart_office_test_` 开头的临时库。显式提供 `MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_USER`、`MYSQL_PASSWORD`、`MYSQL_DATABASE`，设置 `SMART_OFFICE_TEST_MYSQL=true`，先迁移测试库并完成一次构建。

| 验证范围 | 工作台环境开关 |
| --- | --- |
| 单元与集成测试 | `SMART_OFFICE_VERIFY_FULL=true` |
| Chrome 端到端测试 | `SMART_OFFICE_VERIFY_BROWSER=true` |
| 原生数据库备份恢复 | `SMART_OFFICE_VERIFY_DRILL=true`，需 MySQL 客户端与临时建库权限 |
| 独立演示站点检查 | `SMART_OFFICE_VERIFY_DEMO=true`，需要在默认地址启动刚初始化的演示站点和安装 Chrome |

在相应开关下执行 `wb verify`。演示站点检查会在工作台报告目录生成截图。截图经人工检查后才可用于文档。

## 数据边界

- 新数据通过生成器和固定测试样例构造。不要基于实际人员或真实楼层图制作样例。
- 变更样例后重新生成，确认两份 JSON 与配置一致，验证空库初始化和重复初始化拒绝行为。
- 不提交环境文件、证书、数据库转储、导出表格、追踪文件、浏览器录制或工作台运行记录。提交前检查完整暂存清单。
- 公共源代码使用独立历史。请在独立公开仓库中开发，避免合并任何携带私有历史的分支或标签。
