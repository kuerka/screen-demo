# 使用threading模式，无需eventlet
# 使用 Win32 SendInput API 实现键盘输入，手动模拟系统自动重复行为

from flask import Flask, send_from_directory, request
from flask_socketio import SocketIO, emit
from flask_cors import CORS
import os
import threading
import signal
import sys
import time
import ctypes
import ctypes.wintypes as wintypes

# ============================================================
# Win32 API 常量与结构体定义
# ============================================================

user32 = ctypes.windll.user32

INPUT_KEYBOARD = 1
INPUT_MOUSE = 0

KEYEVENTF_EXTENDEDKEY = 0x0001
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_WHEEL = 0x0800

WHEEL_DELTA = 120

class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]

class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]

class _INPUT_UNION(ctypes.Union):
    _fields_ = [
        ("mi", MOUSEINPUT),
        ("ki", KEYBDINPUT),
    ]

class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", wintypes.DWORD),
        ("_input", _INPUT_UNION),
    ]

# 虚拟键码映射
VK_MAP = {
    'up':    0x26,  # VK_UP
    'down':  0x28,  # VK_DOWN
    'left':  0x25,  # VK_LEFT
    'right': 0x27,  # VK_RIGHT
    'enter': 0x0D,  # VK_RETURN
    'space': 0x20,  # VK_SPACE
}

# 方向键是扩展键，需要 KEYEVENTF_EXTENDEDKEY 标志
EXTENDED_KEYS = {0x25, 0x26, 0x27, 0x28}  # VK_LEFT, VK_UP, VK_RIGHT, VK_DOWN

# ============================================================
# Win32 SendInput 封装函数
# ============================================================

def _send_inputs(inputs):
    """批量发送 INPUT 事件"""
    n = len(inputs)
    arr = (INPUT * n)(*inputs)
    return user32.SendInput(n, ctypes.byref(arr), ctypes.sizeof(INPUT))

def key_down(vk):
    """发送按键按下事件"""
    flags = 0
    if vk in EXTENDED_KEYS:
        flags |= KEYEVENTF_EXTENDEDKEY
    inp = INPUT()
    inp.type = INPUT_KEYBOARD
    inp._input.ki.wVk = vk
    inp._input.ki.dwFlags = flags
    _send_inputs([inp])

def key_up(vk):
    """发送按键释放事件"""
    flags = KEYEVENTF_KEYUP
    if vk in EXTENDED_KEYS:
        flags |= KEYEVENTF_EXTENDEDKEY
    inp = INPUT()
    inp.type = INPUT_KEYBOARD
    inp._input.ki.wVk = vk
    inp._input.ki.dwFlags = flags
    _send_inputs([inp])

def type_text(text):
    """使用 Unicode 事件输入文本，支持任意字符"""
    inputs = []
    for ch in text:
        code = ord(ch)
        # key down
        inp_down = INPUT()
        inp_down.type = INPUT_KEYBOARD
        inp_down._input.ki.wScan = code
        inp_down._input.ki.dwFlags = KEYEVENTF_UNICODE
        inputs.append(inp_down)
        # key up
        inp_up = INPUT()
        inp_up.type = INPUT_KEYBOARD
        inp_up._input.ki.wScan = code
        inp_up._input.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
        inputs.append(inp_up)
    if inputs:
        _send_inputs(inputs)

def mouse_move_relative(dx, dy):
    """鼠标相对移动"""
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp._input.mi.dx = int(dx)
    inp._input.mi.dy = int(dy)
    inp._input.mi.dwFlags = MOUSEEVENTF_MOVE
    _send_inputs([inp])

def mouse_button(button, pressed):
    """鼠标按键按下/释放"""
    if button == 'left':
        flag = MOUSEEVENTF_LEFTDOWN if pressed else MOUSEEVENTF_LEFTUP
    elif button == 'right':
        flag = MOUSEEVENTF_RIGHTDOWN if pressed else MOUSEEVENTF_RIGHTUP
    else:
        return
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp._input.mi.dwFlags = flag
    _send_inputs([inp])

def mouse_scroll(dy):
    """鼠标滚轮滚动。dy > 0 向上滚动，dy < 0 向下滚动"""
    # 将浮点滚动量缩放到 WHEEL_DELTA (120) 单位
    wheel_amount = int(dy * WHEEL_DELTA)
    if wheel_amount == 0:
        # 确保最小滚动量为1个单位，避免滚动无响应
        wheel_amount = 1 if dy > 0 else -1
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp._input.mi.mouseData = wheel_amount
    inp._input.mi.dwFlags = MOUSEEVENTF_WHEEL
    _send_inputs([inp])

# ============================================================
# Flask 应用
# ============================================================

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
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)
    try:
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

# 线程锁
# 全局锁保护 SendInput 调用（SendInput 本身线程安全，但加锁保护业务逻辑一致性）
send_lock = threading.Lock()

# 客户端状态追踪（每个连接独立）
client_pressed_keys = {}      # socket.sid -> set of pressed keys
client_state_lock = threading.Lock()

# 按键自动重复配置（模拟 Windows 系统键盘自动重复行为）
INITIAL_DELAY = 0.5      # 初始延迟 500ms，和 Windows 默认一致
REPEAT_INTERVAL = 0.03   # 重复间隔 30ms，约 33 次/秒，和系统默认速度一致

# 按键重复线程管理
key_repeat_threads = {}      # "client_sid_key" -> Thread
key_repeat_stop_events = {}  # "client_sid_key" -> Event
key_repeat_lock = threading.Lock()


def key_repeat_worker(vk, stop_event, client_sid, key_name):
    """
    模拟系统键盘自动重复：初始延迟后持续发送 keydown 事件。
    这和真实键盘长按时的行为完全一致。
    """
    # 初始延迟（和系统设置的重复延迟一致）
    if stop_event.wait(INITIAL_DELAY):
        return

    # 开始重复触发 keydown
    while not stop_event.is_set():
        with send_lock:
            try:
                key_down(vk)
            except Exception as e:
                print(f'按键重复错误: {e}')
                break
        # 重复间隔
        if stop_event.wait(REPEAT_INTERVAL):
            break

    print(f'客户端 {client_sid} 按键 {key_name} 重复线程已停止')

@app.route('/')
def index():
    return send_from_directory(frontend_dist, 'index.html')

@app.route('/<path:path>')
def serve_static(path):
    return send_from_directory(frontend_dist, path)

@socketio.on('connect')
def handle_connect():
    print(f'客户端连接: {request.sid}')
    with client_state_lock:
        client_pressed_keys[request.sid] = set()
    emit('connected', {'status': 'connected'})

def cleanup_client_input_state(client_sid):
    """清理单个客户端的输入状态"""
    # 停止该客户端的所有按键重复线程
    with key_repeat_lock:
        client_thread_keys = [k for k in key_repeat_threads.keys() if k.startswith(f"{client_sid}_")]
        for k in client_thread_keys:
            if key_repeat_threads[k].is_alive():
                key_repeat_stop_events[k].set()
                key_repeat_threads[k].join(timeout=0.2)
            del key_repeat_threads[k]
            del key_repeat_stop_events[k]

    # 释放该客户端所有按下的键盘按键
    with client_state_lock, send_lock:
        if client_sid in client_pressed_keys:
            for key_name in list(client_pressed_keys[client_sid]):
                vk = VK_MAP.get(key_name)
                if vk:
                    key_up(vk)
            client_pressed_keys[client_sid].clear()
            print(f'客户端 {client_sid} 所有键盘按键已释放')

def cleanup_all_input_state():
    """清理所有客户端的输入状态"""
    # 停止所有按键重复线程
    with key_repeat_lock:
        for k, thread in key_repeat_threads.items():
            if thread.is_alive():
                key_repeat_stop_events[k].set()
                thread.join(timeout=0.2)
        key_repeat_threads.clear()
        key_repeat_stop_events.clear()

    with send_lock:
        # 释放所有键盘按键
        try:
            for vk in VK_MAP.values():
                key_up(vk)
            with client_state_lock:
                for sid in client_pressed_keys:
                    client_pressed_keys[sid].clear()
            print('所有键盘按键已释放')
        except Exception as e:
            print(f'释放键盘按键失败: {e}')

        # 释放鼠标按键
        try:
            mouse_button('left', False)
            mouse_button('right', False)
            print('所有鼠标按键已释放')
        except Exception as e:
            print(f'释放鼠标按键失败: {e}')

@socketio.on('disconnect')
def handle_disconnect():
    client_sid = request.sid
    print(f'客户端断开连接: {client_sid}，正在清理输入状态')
    cleanup_client_input_state(client_sid)
    with client_state_lock:
        if client_sid in client_pressed_keys:
            del client_pressed_keys[client_sid]

@socketio.on('mouse_move')
def handle_mouse_move(data):
    dx = data.get('dx', 0)
    dy = data.get('dy', 0)

    with send_lock:
        try:
            mouse_move_relative(dx, dy)
            # 读取当前鼠标位置用于回传
            pt = wintypes.POINT()
            user32.GetCursorPos(ctypes.byref(pt))
            emit('mouse_moved', {'success': True, 'current_pos': (pt.x, pt.y)})
        except Exception as e:
            emit('mouse_moved', {'success': False, 'error': str(e)})

@socketio.on('mouse_click')
def handle_mouse_click(data):
    button = data.get('button', 'left')
    pressed = data.get('pressed', True)

    print(f'Mouse click received: button={button}, pressed={pressed}')

    with send_lock:
        try:
            mouse_button(button, pressed)
            emit('mouse_clicked', {'success': True}, room=request.sid)
        except Exception as e:
            print(f'Error in mouse click: {e}')
            emit('mouse_clicked', {'success': False, 'error': str(e)}, room=request.sid)

@socketio.on('mouse_scroll')
def handle_mouse_scroll(data):
    dx = data.get('dx', 0)
    dy = data.get('dy', 0)

    with send_lock:
        try:
            mouse_scroll(dy)
            emit('mouse_scrolled', {'success': True})
        except Exception as e:
            emit('mouse_scrolled', {'success': False, 'error': str(e)})

@socketio.on('text_input')
def handle_text_input(data):
    text = data.get('text', '')

    print(f'Text input received: {text}')

    with send_lock:
        try:
            type_text(text)
            emit('text_input_received', {'success': True})
        except Exception as e:
            print(f'Error in text input: {e}')
            emit('text_input_received', {'success': False, 'error': str(e)})

@socketio.on('key_press')
def handle_key_press(data):
    key = data.get('key', '')
    pressed = data.get('pressed', True)
    client_sid = request.sid

    print(f'客户端 {client_sid} 按键事件: key={key}, pressed={pressed}')

    try:
        if key not in VK_MAP:
            emit('key_pressed', {'success': True, 'key': key})
            return

        vk = VK_MAP[key]
        thread_key = f"{client_sid}_{key}"

        with send_lock:
            if pressed:
                # 检查是否已经在按下状态，避免重复启动线程
                with client_state_lock:
                    if key in client_pressed_keys[client_sid]:
                        emit('key_pressed', {'success': True, 'key': key})
                        return

                # 第一次按下：发送 keydown
                key_down(vk)
                with client_state_lock:
                    client_pressed_keys[client_sid].add(key)
                print(f'客户端 {client_sid} 按键按下: {key}')

                # 启动按键重复线程，模拟系统自动重复行为
                with key_repeat_lock:
                    # 如果已有旧线程，先停止
                    if thread_key in key_repeat_threads and key_repeat_threads[thread_key].is_alive():
                        key_repeat_stop_events[thread_key].set()
                        key_repeat_threads[thread_key].join(timeout=0.1)

                    stop_event = threading.Event()
                    key_repeat_stop_events[thread_key] = stop_event
                    thread = threading.Thread(
                        target=key_repeat_worker,
                        args=(vk, stop_event, client_sid, key),
                        daemon=True
                    )
                    key_repeat_threads[thread_key] = thread
                    thread.start()

            else:
                # 释放按键
                with client_state_lock:
                    if key not in client_pressed_keys[client_sid]:
                        emit('key_pressed', {'success': True, 'key': key})
                        return

                # 停止按键重复线程
                with key_repeat_lock:
                    if thread_key in key_repeat_threads and key_repeat_threads[thread_key].is_alive():
                        key_repeat_stop_events[thread_key].set()
                        key_repeat_threads[thread_key].join(timeout=0.1)
                        del key_repeat_threads[thread_key]
                        del key_repeat_stop_events[thread_key]

                # 发送 keyup
                key_up(vk)
                with client_state_lock:
                    client_pressed_keys[client_sid].discard(key)
                print(f'客户端 {client_sid} 按键释放: {key}')

        emit('key_pressed', {'success': True, 'key': key})
    except Exception as e:
        print(f'Error in key press: {e}')
        emit('key_pressed', {'success': False, 'error': str(e), 'key': key})

if __name__ == '__main__':
    print("启动远程控制服务...")
    print("服务地址: http://0.0.0.0:5000")
    print("按 Ctrl+C 可以安全关闭服务器")
    try:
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
        os._exit(0)
