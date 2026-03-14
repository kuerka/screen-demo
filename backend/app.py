from flask import Flask, send_from_directory, request
from flask_socketio import SocketIO, emit
from flask_cors import CORS
from pynput.mouse import Controller, Button
from pynput.keyboard import Controller as KeyboardController, Key
import os
import threading

app = Flask(__name__)
CORS(app)
app.config['SECRET_KEY'] = 'mouse-control-secret-key'

socketio = SocketIO(app, cors_allowed_origins="*", async_mode='eventlet', ping_timeout=60, ping_interval=25)

# 配置静态文件目录
frontend_dist = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../frontend/dist')
app.static_folder = frontend_dist
app.static_url_path = '/static'

mouse = Controller()
keyboard = KeyboardController()

# 优化：使用线程池处理鼠标移动，避免阻塞
mouse_lock = threading.Lock()

@app.route('/')
def index():
    return send_from_directory(frontend_dist, 'index.html')

@app.route('/<path:path>')
def serve_static(path):
    return send_from_directory(frontend_dist, path)

@socketio.on('connect')
def handle_connect():
    print(f'Client connected: {request.sid}')  # ty:ignore[unresolved-attribute]
    emit('connected', {'status': 'connected'})

@socketio.on('disconnect')
def handle_disconnect():
    print(f'Client disconnected: {request.sid}')  # ty:ignore[unresolved-attribute]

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
    is_long_press = data.get('isLongPress', False)
    
    print(f'Key press received: key={key}, pressed={pressed}, is_long_press={is_long_press}')
    
    with mouse_lock:
        try:
            # 映射方向键和回车键
            key_map = {
                'up': Key.up,
                'down': Key.down,
                'left': Key.left,
                'right': Key.right,
                'enter': Key.enter
            }
            
            if key in key_map:
                if pressed:
                    keyboard.press(key_map[key])
                else:
                    keyboard.release(key_map[key])
            
            emit('key_pressed', {'success': True, 'key': key, 'isLongPress': is_long_press})
        except Exception as e:
            print(f'Error in key press: {e}')
            emit('key_pressed', {'success': False, 'error': str(e), 'key': key, 'isLongPress': is_long_press})

if __name__ == '__main__':
    print("Starting WebSocket server on http://0.0.0.0:5000")
    socketio.run(app, host='0.0.0.0', port=5000, debug=False, allow_unsafe_werkzeug=True)