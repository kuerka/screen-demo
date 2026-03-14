# Web Mouse Control App

## 项目简介

Web Mouse Control App是一个基于Web的电脑鼠标控制应用，允许用户通过手机或其他移动设备的浏览器来控制电脑鼠标的移动。

## 技术栈

- **后端**：Python + Flask + pynput
- **前端**：SolidJS + Vite
- **通信**：HTTP POST请求

## 项目结构

```
screen-demo/
├── backend/          # 后端Flask应用
│   ├── app.py        # 主应用文件
│   ├── pyproject.toml # 项目依赖配置
│   └── .venv/        # 虚拟环境
├── frontend/         # 前端SolidJS应用
│   ├── src/          # 源代码
│   │   ├── App.jsx   # 主应用组件
│   │   └── App.module.css # 样式文件
│   ├── package.json  # 项目依赖配置
│   └── dist/         # 构建输出目录
└── README.md         # 项目说明文档
```

## 安装步骤

### 1. 后端安装

1. 进入backend目录：
   ```bash
   cd backend
   ```

2. 使用uv初始化项目并安装依赖：
   ```bash
   uv init
   uv add flask pynput flask-cors
   ```

### 2. 前端安装

1. 进入frontend目录：
   ```bash
   cd frontend
   ```

2. 安装依赖：
   ```bash
   npm install
   ```

## 运行指南

### 1. 启动后端服务

在backend目录下运行：
```bash
uv run python app.py
```

服务将在 `http://0.0.0.0:5000` 上运行，可以通过局域网内的设备访问。

### 2. 启动前端开发服务器

在frontend目录下运行：
```bash
npm run dev
```

前端应用将在 `http://localhost:5173` 上运行。

### 3. 构建前端应用（生产环境）

在frontend目录下运行：
```bash
npm run build
```

构建后的文件将生成在 `frontend/dist` 目录中。

## 使用说明

1. 确保后端服务已启动
2. 在手机或其他移动设备上打开前端应用
3. 在前端应用中，确保Server URL设置正确（默认为 `http://localhost:5000`，如果在局域网中使用，需要改为后端服务的局域网IP地址）
4. 在控制区域触摸并拖动，即可控制电脑鼠标的移动

## 注意事项

- 确保手机和电脑在同一局域网内
- 后端服务需要在电脑上运行，具有鼠标控制权限
- 为了获得最佳体验，建议在手机浏览器中使用横屏模式
- 响应速度可能会受到网络延迟的影响

## 故障排除

1. 如果无法连接到后端服务，请检查：
   - 后端服务是否正在运行
   - 网络连接是否正常
   - Server URL是否设置正确

2. 如果鼠标控制不流畅，请检查：
   - 网络连接质量
   - 手机浏览器性能
   - 电脑系统资源使用情况

## 许可证

MIT License