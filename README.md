# SmartOffice · 会议与空间管理

从一间会议室的预约，到整栋楼的空间分配。

SmartOffice 把会议预约、工位、审批、会务和三维楼层图放在同一套系统中。可以从日程找到会议室，也能从楼层图查看空间用途、关联资源和工位状态。

**React 19 · TypeScript · Three.js · Node.js 24 · MySQL 8 · MIT**

![云帆楼二层，含礼堂、会议室、开放协作区和工位整改提示](docs/images/campus.png)

## 用虚构园区体验一场会议

开箱样例为「星桥工作室」。建筑轮廓、平面几何、房间、人物和业务记录均由项目内的样例代码生成。运行本地演示不需要身份平台、消息网关、AI 密钥或实体设备。

| 演示内容 | 可体验的操作 |
| --- | --- |
| 2 栋楼、22 层、264 个空间 | 在单层、整栋、平面视图间切换，按房号或部门定位 |
| 44 间会议室、24 个工位 | 在时间轴查空闲，查看专属会议室、固定工位和整改事项 |
| 9 个身份、7 种角色 | 提交申请、逐级审批、跟进会务和查看审计信息 |
| 60 天历史、共 274 条预约 | 对比预约与实际使用时长，查看当前会议和接下来要准备的服务 |

![管理员工作台，展示可用资源、待办和空间运营概览](docs/images/workspace.png)

## 在本机运行

准备 Node.js 24、npm、Docker 和支持 WebGL 的浏览器。在仓库根目录执行以下步骤。首次启动会下载 MySQL 8 镜像。

```sh
npm ci
npm run demo:configure
docker run -d --rm --name smart-office-open-db \
  -p 127.0.0.1:33471:3306 --env-file demo/mysql/.env \
  -v smart-office-open-data:/var/lib/mysql mysql:8.0 --default-time-zone=+00:00
```

等待 MySQL 完成初始化。可用以下命令等待容器内的 TCP 服务就绪。

```sh
until docker exec smart-office-open-db mysqladmin ping -h 127.0.0.1 --silent >/dev/null 2>&1
do
  sleep 2
done
npm run db:migrate
npm run db:demo
npm run dev
```

打开 [本机演示](http://127.0.0.1:34117)，在登录页直接选择身份。建议先选「演示管理员」，进入「园区楼层 3D」并选择云帆楼 2 层，再切换为「审批负责人」查看「联合工作坊」。[五分钟体验路线](docs/用户使用手册.md)

- 配置命令一次生成两份本地随机密码配置。保留根目录及 `demo/mysql/` 内的 `.env`，不要提交或分享。
- 退出时用 Ctrl+C 结束前端，执行 `docker stop smart-office-open-db`。下次只需重新启动同一个容器配置和应用，数据保留在命名卷中。不要重复初始化。
- 已有 `wb` 工作台时，可用 `(cd demo/mysql && wb dev)` 启动数据库，用 `wb dev` 启动应用。对应目录执行 `wb stop` 即可停止。
- 本地选人登录仅适合自己的电脑。请勿将开发服务器、数据库端口或开发登录代理到公网。

## 换成自己的空间

[园区配置](utils/campus.ts) 定义组织名、两栋楼的名称、层数、长宽比和演示楼层面积。修改后运行 `npm run demo:generate` 重建样例文件，再在新的空库初始化。此命令不会修改已运行的数据库。若已开始运营，请使用应用内的资源导入和布局管理流程。

| 资料 | 内容 |
| --- | --- |
| [基础数据与初始化](docs/基础数据与初始化清单.md) | 数据生成规则、空库与演示库的差异、适配范围 |
| [系统部署手册](docs/系统部署手册.md) | 生产身份认证、配置、备份与升级 |
| [贡献指南](CONTRIBUTING.md) | 本地验证、测试隔离和提交前的数据检查 |

## 许可

项目代码和自带合成样例按 [MIT](LICENSE) 许可提供。第三方组件的许可与出处见 [第三方说明](THIRD_PARTY.md)。
