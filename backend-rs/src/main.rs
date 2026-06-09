mod win32_input;

use axum::Router;
use serde::{Deserialize, Serialize};
use socketioxide::{
    extract::{Data, SocketRef, State},
    SocketIo,
};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;
use tower_http::services::ServeDir;

// 按键重复配置（与 Python 后端一致）
const INITIAL_DELAY: Duration = Duration::from_millis(500);
const REPEAT_INTERVAL: Duration = Duration::from_millis(30);

// 客户端状态
#[derive(Default)]
struct ClientState {
    pressed_keys: HashSet<String>,
    repeat_tasks: HashMap<String, tokio::task::JoinHandle<()>>,
}

// 全局状态
struct AppState {
    clients: Arc<Mutex<HashMap<String, ClientState>>>,
    // 保护 SendInput 调用的全局锁，防止并发输入交错
    send_lock: Arc<Mutex<()>>,
}

// ──── Socket.IO 事件数据结构 ────

#[derive(Deserialize)]
struct MouseMoveData {
    dx: f64,
    dy: f64,
}

#[derive(Deserialize)]
struct MouseClickData {
    button: String,
    pressed: bool,
}

#[derive(Deserialize)]
struct MouseScrollData {
    dy: f64,
}

#[derive(Deserialize)]
struct TextInputData {
    text: String,
}

#[derive(Deserialize)]
struct KeyPressData {
    key: String,
    pressed: bool,
}

// ──── 响应结构 ────

#[derive(Serialize)]
struct SuccessResponse {
    success: bool,
}

#[derive(Serialize)]
struct MouseMoveResponse {
    success: bool,
    current_pos: (i32, i32),
}

#[derive(Serialize)]
struct KeyPressResponse {
    success: bool,
    key: String,
}

// ──── 事件处理器 ────

async fn on_mouse_move(socket: SocketRef, Data(data): Data<MouseMoveData>, State(state): State<Arc<AppState>>) {
    let _lock = state.send_lock.lock().await;
    win32_input::mouse_move_relative(data.dx as i32, data.dy as i32);
    let pos = win32_input::get_cursor_pos();
    drop(_lock);

    let response = MouseMoveResponse {
        success: true,
        current_pos: pos,
    };
    let _ = socket.emit("mouse_moved", &response);
}

async fn on_mouse_click(socket: SocketRef, Data(data): Data<MouseClickData>, State(state): State<Arc<AppState>>) {
    println!("Mouse click: button={}, pressed={}", data.button, data.pressed);

    let _lock = state.send_lock.lock().await;
    win32_input::mouse_button(&data.button, data.pressed);
    drop(_lock);

    let _ = socket.emit("mouse_clicked", &SuccessResponse { success: true });
}

async fn on_mouse_scroll(socket: SocketRef, Data(data): Data<MouseScrollData>, State(state): State<Arc<AppState>>) {
    let _lock = state.send_lock.lock().await;
    win32_input::mouse_scroll(data.dy);
    drop(_lock);

    let _ = socket.emit("mouse_scrolled", &SuccessResponse { success: true });
}

async fn on_text_input(socket: SocketRef, Data(data): Data<TextInputData>, State(state): State<Arc<AppState>>) {
    println!("Text input: {}", data.text);

    let _lock = state.send_lock.lock().await;
    win32_input::type_text(&data.text);
    drop(_lock);

    let _ = socket.emit("text_input_received", &SuccessResponse { success: true });
}

async fn on_key_press(socket: SocketRef, Data(data): Data<KeyPressData>, State(state): State<Arc<AppState>>) {
    let socket_id = socket.id.to_string();
    let key = data.key;
    let pressed = data.pressed;

    println!("客户端 {} 按键事件: key={}, pressed={}", socket_id, key, pressed);

    let vk = match win32_input::key_name_to_vk(&key) {
        Some(vk) => vk,
        None => {
            let _ = socket.emit("key_pressed", &KeyPressResponse { success: true, key });
            return;
        }
    };

    let mut clients = state.clients.lock().await;
    let client_state = match clients.get_mut(&socket_id) {
        Some(cs) => cs,
        None => return,
    };

    if pressed {
        // 已经按下则忽略
        if client_state.pressed_keys.contains(&key) {
            let _ = socket.emit("key_pressed", &KeyPressResponse { success: true, key });
            return;
        }

        // 第一次按下：发送 keydown
        {
            let _lock = state.send_lock.lock().await;
            win32_input::key_down(vk);
        }
        client_state.pressed_keys.insert(key.clone());
        println!("客户端 {} 按键按下: {}", socket_id, key);

        // 启动按键重复任务
        let task_key = format!("{}_{}", socket_id, key);
        if let Some(old_task) = client_state.repeat_tasks.remove(&task_key) {
            old_task.abort();
        }

        let repeat_lock = state.send_lock.clone();
        let repeat_task = tokio::spawn(async move {
            // 初始延迟
            tokio::time::sleep(INITIAL_DELAY).await;

            // 持续重复 keydown
            loop {
                {
                    let _lock = repeat_lock.lock().await;
                    win32_input::key_down(vk);
                }
                tokio::time::sleep(REPEAT_INTERVAL).await;
            }
        });

        client_state.repeat_tasks.insert(task_key, repeat_task);
    } else {
        // 未按下则忽略
        if !client_state.pressed_keys.contains(&key) {
            let _ = socket.emit("key_pressed", &KeyPressResponse { success: true, key });
            return;
        }

        // 停止按键重复
        let task_key = format!("{}_{}", socket_id, key);
        if let Some(task) = client_state.repeat_tasks.remove(&task_key) {
            task.abort();
        }

        // 发送 keyup
        {
            let _lock = state.send_lock.lock().await;
            win32_input::key_up(vk);
        }
        client_state.pressed_keys.remove(&key);
        println!("客户端 {} 按键释放: {}", socket_id, key);
    }

    let _ = socket.emit("key_pressed", &KeyPressResponse { success: true, key });
}

// ──── 连接回调 ────

async fn on_connect(socket: SocketRef, State(state): State<Arc<AppState>>) {
    let socket_id = socket.id.to_string();
    println!("客户端连接: {}", socket_id);

    // 初始化客户端状态
    {
        let mut clients = state.clients.lock().await;
        clients.insert(socket_id.clone(), ClientState::default());
    }

    let _ = socket.emit("connected", &serde_json::json!({"status": "connected"}));

    // 注册所有事件处理器（必须在同一个 connect 回调中）
    socket.on("mouse_move", on_mouse_move);
    socket.on("mouse_click", on_mouse_click);
    socket.on("mouse_scroll", on_mouse_scroll);
    socket.on("text_input", on_text_input);
    socket.on("key_press", on_key_press);

    // 断开连接清理
    let cleanup_state = state.clone();
    socket.on_disconnect(move |socket: SocketRef| async move {
        let socket_id = socket.id.to_string();
        println!("客户端断开连接: {}，正在清理输入状态", socket_id);

        let mut clients = cleanup_state.clients.lock().await;
        if let Some(mut client_state) = clients.remove(&socket_id) {
            // 取消所有按键重复任务
            for (_, task) in client_state.repeat_tasks.drain() {
                task.abort();
            }

            // 释放所有按下的键
            let _lock = cleanup_state.send_lock.lock().await;
            for key_name in client_state.pressed_keys.drain() {
                if let Some(vk) = win32_input::key_name_to_vk(&key_name) {
                    win32_input::key_up(vk);
                }
            }
            println!("客户端 {} 所有键盘按键已释放", socket_id);
        }
    });
}

// ──── 主函数 ────

#[tokio::main]
async fn main() {
    println!("启动远程控制服务...");

    let state = Arc::new(AppState {
        clients: Arc::new(Mutex::new(HashMap::new())),
        send_lock: Arc::new(Mutex::new(())),
    });

    let (layer, io) = SocketIo::builder()
        .with_state(state.clone())
        .build_layer();

    // 在单一 connect 回调中注册所有事件
    io.ns("/", on_connect);

    // 前端构建产物目录
    let frontend_dist = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("frontend")
        .join("dist");

    println!("静态文件目录: {:?}", frontend_dist);

    let app = Router::new()
        .fallback_service(ServeDir::new(&frontend_dist).append_index_html_on_directories(true))
        .layer(layer);

    let addr = "0.0.0.0:5000";
    println!("服务地址: http://{}", addr);
    println!("按 Ctrl+C 可以安全关闭服务器");

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();

    // Ctrl+C 优雅关闭
    let shutdown_state = state.clone();
    tokio::spawn(async move {
        tokio::signal::ctrl_c().await.ok();
        println!("\n收到终止信号，正在关闭服务器...");

        let mut clients = shutdown_state.clients.lock().await;
        let _lock = shutdown_state.send_lock.lock().await;

        for (_, mut client_state) in clients.drain() {
            for (_, task) in client_state.repeat_tasks.drain() {
                task.abort();
            }
            for key_name in client_state.pressed_keys.drain() {
                if let Some(vk) = win32_input::key_name_to_vk(&key_name) {
                    win32_input::key_up(vk);
                }
            }
        }

        // 释放鼠标按键
        win32_input::mouse_button("left", false);
        win32_input::mouse_button("right", false);

        println!("所有输入状态已清理");
        println!("服务器已安全关闭");
        std::process::exit(0);
    });

    axum::serve(listener, app).await.unwrap();
}
