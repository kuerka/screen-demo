# 使用threading模式，无需eventlet猴子补丁

from flask import Flask, send_from_directory, request
from flask_socketio import SocketIO, emit
from flask_cors import CORS
from pynput.mouse import Controller, Button
from pynput.keyboard import Controller as KeyboardController, Key
import os
import threading
import signal
import sys
import time

# 全局标记控制服务运行
running = True

# 信号处理函数，修复Windows下Ctrl+C无法终止的问题
def signal_handler(sig, frame):
    global running
    print('\n收到终止信号，正在关闭服务器...')
    running = False
    try:
        socketio.stop()
    except:
        pass
    # 强制退出，确保不会卡住
    print('服务器已安全关闭')
    os._exit(0)

# 注册信号处理
if sys.platform == 'win32':
    # Windows下注册控制台信号处理
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)
    try:
        # 额外处理Windows控制台关闭事件
        import win32api
        win32api.SetConsoleCtrlHandler(lambda ctrl_type: (signal_handler(signal.SIGINT, None) if ctrl_type in [0,2] else False), True)
    except ImportError:
        pass
else:
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)
    signal.signal(signal.SIGQUIT, signal_handler)

app = Flask(__name__)
CORS(app)
app.config['SECRET_KEY'] = 'mouse-control-secret-key'

socketio = SocketIO(app, cors_allowed_origins="*", async_mode='threading', ping_timeout=60, ping_interval=25)

# 配置静态文件目录
frontend_dist = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../frontend/dist')
app.static_folder = frontend_dist
app.static_url_path = '/static'

mouse = Controller()
keyboard = KeyboardController()

# 优化：使用线程池处理鼠标移动，避免阻塞
mouse_lock = threading.Lock()
keyboard_lock = threading.Lock()  # 键盘操作线程锁

# 长按模式配置（每个连接独立）
# 存储每个客户端的长按模式: socket.sid -> mode
client_long_press_modes = {}
# 存储每个客户端的真实按住状态: socket.sid -> set of pressed keys
client_pressed_keys = {}
# 全局锁
client_state_lock = threading.Lock()

# 长按模拟配置（模拟系统原生键盘长按行为）
long_press_threads = {}
long_press_stop_events = {}
long_press_lock = threading.Lock()
INITIAL_DELAY = 0.5  # 长按初始延迟500ms，和Windows默认一致
REPEAT_INTERVAL = 0.03  # 重复间隔30ms，约33次/秒，系统默认速度

def long_press_worker(mapped_key, stop_event):
    """模拟系统原生长按：初始延迟后持续触发按键"""
    # 初始延迟
    if stop_event.wait(INITIAL_DELAY):
        return

    # 开始重复触发
    while not stop_event.is_set():
        with keyboard_lock:
            try:
                # 模拟系统按键重复：按下-释放，和真实键盘行为一致
                keyboard.press(mapped_key)
                time.sleep(0.01)
                keyboard.release(mapped_key)
            except Exception as e:
                print(f'长按执行错误: {e}')
                break
        # 重复间隔
        if stop_event.wait(REPEAT_INTERVAL):
            break

@app.route('/')
def index():
    return send_from_directory(frontend_dist, 'index.html')

@app.route('/<path:path>')
def serve_static(path):
    return send_from_directory(frontend_dist, path)

@socketio.on('connect')
def handle_connect():
    print(f'客户端连接: {request.sid}')
    # 初始化客户端状态
    with client_state_lock:
        client_long_press_modes[request.sid] = 'repeat'  # 默认连续输入模式
        client_pressed_keys[request.sid] = set()
    emit('connected', {'status': 'connected'})

def cleanup_client_input_state(client_sid):
    """清理单个客户端的输入状态"""
    # 停止该客户端的所有长按线程
    with long_press_lock:
        client_thread_keys = [key for key in long_press_threads.keys() if key.startswith(f"{client_sid}_")]
        for key in client_thread_keys:
            if long_press_threads[key].is_alive():
                long_press_stop_events[key].set()
                long_press_threads[key].join(timeout=0.2)
            del long_press_threads[key]
            del long_press_stop_events[key]

    # 释放该客户端所有按下的键盘按键
    with client_state_lock, keyboard_lock:
        if client_sid in client_pressed_keys:
            key_map = {
                'up': Key.up,
                'down': Key.down,
                'left': Key.left,
                'right': Key.right,
                'enter': Key.enter,
                'space': Key.space
            }
            for key_name in client_pressed_keys[client_sid]:
                if key_name in key_map:
                    keyboard.release(key_map[key_name])
            client_pressed_keys[client_sid].clear()
            print(f'客户端 {client_sid} 所有键盘按键已释放')

def cleanup_all_input_state():
    """清理所有客户端的输入状态：停止长按线程、释放所有按键"""
    # 停止所有长按线程
    with long_press_lock:
        for key, thread in long_press_threads.items():
            if thread.is_alive():
                long_press_stop_events[key].set()
                thread.join(timeout=0.2)
        long_press_threads.clear()
        long_press_stop_events.clear()

    # 释放所有键盘按键
    with keyboard_lock:
        try:
            key_map = {
                'up': Key.up,
                'down': Key.down,
                'left': Key.left,
                'right': Key.right,
                'enter': Key.enter,
                'space': Key.space
            }
            for key in key_map.values():
                keyboard.release(key)
            with client_state_lock:
                for sid in client_pressed_keys:
                    client_pressed_keys[sid].clear()
            print('所有键盘按键已释放')
        except Exception as e:
            print(f'释放键盘按键失败: {e}')

    # 释放鼠标按键
    with mouse_lock:
        try:
            mouse.release(Button.left)
            mouse.release(Button.right)
            print('所有鼠标按键已释放')
        except Exception as e:
            print(f'释放鼠标按键失败: {e}')

@socketio.on('set_long_press_mode')
def handle_set_long_press_mode(data):
    """切换长按模式（每个客户端独立）"""
    client_sid = request.sid
    new_mode = data.get('mode', 'repeat')
    if new_mode not in ['repeat', 'hold']:
        emit('long_press_mode_changed', {'success': False, 'error': '无效模式'})
        return

    # 模式切换前清理当前客户端的所有状态
    cleanup_client_input_state(client_sid)

    with client_state_lock:
        client_long_press_modes[client_sid] = new_mode
    print(f'客户端 {client_sid} 长按模式已切换为: {new_mode}')
    emit('long_press_mode_changed', {'success': True, 'mode': new_mode})

@socketio.on('disconnect')
def handle_disconnect():
    client_sid = request.sid
    print(f'客户端断开连接: {client_sid}，正在清理输入状态')
    # 只清理当前断开客户端的状态
    cleanup_client_input_state(client_sid)
    # 清理客户端状态记录
    with client_state_lock:
        if client_sid in client_long_press_modes:
            del client_long_press_modes[client_sid]
        if client_sid in client_pressed_keys:
            del client_pressed_keys[client_sid]

@socketio.on('mouse_move')
def handle_mouse_move(data):
    dx = data.get('dx', 0)
    dy = data.get('dy', 0)
    
    # 使用锁确保线程安全
    with mouse_lock:
        try:
            current_pos = mouse.position
            new_pos = (current_pos[0] + dx, current_pos[1] + dy)
            mouse.position = new_pos
            emit('mouse_moved', {'success': True, 'current_pos': new_pos})
        except Exception as e:
            emit('mouse_moved', {'success': False, 'error': str(e)})

@socketio.on('mouse_click')
def handle_mouse_click(data):
    button = data.get('button', 'left')
    pressed = data.get('pressed', True)
    
    print(f'Mouse click received: button={button}, pressed={pressed}')
    
    with mouse_lock:
        try:
            if button == 'left':
                if pressed:
                    print('Pressing left button')
                    mouse.press(Button.left)
                else:
                    print('Releasing left button')
                    mouse.release(Button.left)
            elif button == 'right':
                if pressed:
                    print('Pressing right button')
                    mouse.press(Button.right)
                else:
                    print('Releasing right button')
                    mouse.release(Button.right)
            print('Emitting success response')
            emit('mouse_clicked', {'success': True}, room=request.sid)  # ty:ignore[unresolved-attribute]
        except Exception as e:
            print(f'Error in mouse click: {e}')
            emit('mouse_clicked', {'success': False, 'error': str(e)}, room=request.sid)  # ty:ignore[unresolved-attribute]

@socketio.on('mouse_scroll')
def handle_mouse_scroll(data):
    dx = data.get('dx', 0)
    dy = data.get('dy', 0)
    
    with mouse_lock:
        try:
            mouse.scroll(dx, dy)
            emit('mouse_scrolled', {'success': True})
        except Exception as e:
            emit('mouse_scrolled', {'success': False, 'error': str(e)})

@socketio.on('text_input')
def handle_text_input(data):
    text = data.get('text', '')
    
    print(f'Text input received: {text}')
    
    with mouse_lock:
        try:
            keyboard.type(text)
            emit('text_input_received', {'success': True})
        except Exception as e:
            print(f'Error in text input: {e}')
            emit('text_input_received', {'success': False, 'error': str(e)})

@socketio.on('key_press')
def handle_key_press(data):
    key = data.get('key', '')
    pressed = data.get('pressed', True)
    client_sid = request.sid

    # 获取当前客户端的长按模式
    with client_state_lock:
        long_press_mode = client_long_press_modes.get(client_sid, 'repeat')

    print(f'客户端 {client_sid} 按键事件: key={key}, pressed={pressed}, mode={long_press_mode}')

    try:
        # 映射方向键、回车键和空格键
        key_map = {
            'up': Key.up,
            'down': Key.down,
            'left': Key.left,
            'right': Key.right,
            'enter': Key.enter,
            'space': Key.space
        }

        if key not in key_map:
            emit('key_pressed', {'success': True, 'key': key, 'mode': long_press_mode})
            return

        mapped_key = key_map[key]
        thread_key = f"{client_sid}_{key}"  # 每个客户端的线程key唯一，避免冲突

        if long_press_mode == 'repeat':
            # 模式1：连续输入模式（默认），模拟系统长按重复效果
            with long_press_lock:
                if pressed:
                    # 第一次按下，先触发一次输入
                    with keyboard_lock:
                        keyboard.press(mapped_key)
                        time.sleep(0.01)
                        keyboard.release(mapped_key)
                    print(f'[repeat模式] 客户端 {client_sid} 按键按下: {key}')

                    # 启动长按线程，模拟系统重复输入
                    if thread_key in long_press_threads and long_press_threads[thread_key].is_alive():
                        long_press_stop_events[thread_key].set()
                        long_press_threads[thread_key].join(timeout=0.2)

                    stop_event = threading.Event()
                    long_press_stop_events[thread_key] = stop_event
                    thread = threading.Thread(
                        target=long_press_worker,
                        args=(mapped_key, stop_event),
                        daemon=True
                    )
                    long_press_threads[thread_key] = thread
                    thread.start()
                else:
                    # 释放按键：停止长按线程
                    if thread_key in long_press_threads and long_press_threads[thread_key].is_alive():
                        long_press_stop_events[thread_key].set()
                        long_press_threads[thread_key].join(timeout=0.2)
                        # 清理资源
                        del long_press_threads[thread_key]
                        del long_press_stop_events[thread_key]

                    # 确保按键释放
                    with keyboard_lock:
                        keyboard.release(mapped_key)
                    print(f'[repeat模式] 客户端 {client_sid} 按键释放: {key}')
        else:
            # 模式2：真实按住模式，保持按键按下状态，适合游戏等需要持续按住的场景
            with client_state_lock, keyboard_lock:
                if pressed:
                    if key not in client_pressed_keys[client_sid]:
                        keyboard.press(mapped_key)
                        client_pressed_keys[client_sid].add(key)
                        print(f'[hold模式] 客户端 {client_sid} 按键按下: {key}')
                else:
                    if key in client_pressed_keys[client_sid]:
                        keyboard.release(mapped_key)
                        client_pressed_keys[client_sid].remove(key)
                        print(f'[hold模式] 客户端 {client_sid} 按键释放: {key}')

        emit('key_pressed', {'success': True, 'key': key, 'mode': long_press_mode})
    except Exception as e:
        print(f'Error in key press: {e}')
        emit('key_pressed', {'success': False, 'error': str(e), 'key': key, 'mode': long_press_mode})

if __name__ == '__main__':
    print("启动远程控制服务...")
    print("服务地址: http://0.0.0.0:5000")
    print("按 Ctrl+C 可以安全关闭服务器")
    try:
        # Windows下需要禁用内部信号处理，让我们自定义的处理器生效
        socketio.run(
            app,
            host='0.0.0.0',
            port=5000,
            debug=False,
            allow_unsafe_werkzeug=True,
            use_reloader=False
        )
    except KeyboardInterrupt:
        print('\n用户手动终止程序')
    except SystemExit:
        pass
    except Exception as e:
        print(f'服务异常: {e}')
    finally:
        print('正在清理资源...')
        # 确保退出
        os._exit(0)