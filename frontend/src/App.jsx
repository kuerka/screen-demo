import { createSignal, onMount, onCleanup } from 'solid-js';
import { io } from 'socket.io-client';
import styles from './App.module.css';

function App() {
  const [isDragging, setIsDragging] = createSignal(false);
  const [lastX, setLastX] = createSignal(0);
  const [lastY, setLastY] = createSignal(0);
  const [serverUrl, setServerUrl] = createSignal('http://localhost:5000');
  const [connectionStatus, setConnectionStatus] = createSignal('disconnected');
  const [controlMode, setControlMode] = createSignal('move');
  const [moveSensitivity, setMoveSensitivity] = createSignal(2.0);
  const [scrollSensitivity, setScrollSensitivity] = createSignal(0.06);
  const [showSettings, setShowSettings] = createSignal(false);
  const [showTextInput, setShowTextInput] = createSignal(false);
  const [textInput, setTextInput] = createSignal('');
  const [isClick, setIsClick] = createSignal(false);
  const [clickStartX, setClickStartX] = createSignal(0);
  const [clickStartY, setClickStartY] = createSignal(0);
  const CLICK_THRESHOLD = 5;
  const [isTouchEvent, setIsTouchEvent] = createSignal(false);
  const [clickHandled, setClickHandled] = createSignal(false);
  const [longPressMode, setLongPressMode] = createSignal('repeat'); // 长按模式: repeat(连续输入)/hold(真实按住)

  // 按键按下状态跟踪
  const [keyPressedState, setKeyPressedState] = createSignal({});

  let socketInstance = null;

  const connectWebSocket = () => {
    if (socketInstance) {
      socketInstance.disconnect();
    }

    socketInstance = io(serverUrl(), {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 5
    });

    socketInstance.on('connect', () => {
      setConnectionStatus('connected');
      console.log('Connected to server');
      // 连接成功后同步长按模式到后端，保持前后端一致
      setLongPressModeRemote(longPressMode());
    });

    socketInstance.on('disconnect', () => {
      setConnectionStatus('disconnected');
      console.log('Disconnected from server');
    });

    socketInstance.on('connected', (data) => {
      console.log('Server confirmed connection:', data);
    });

    socketInstance.on('mouse_moved', (data) => {
      if (data.success) {
        console.log('Mouse moved to:', data.current_pos);
      } else {
        console.error('Mouse move failed:', data.error);
      }
    });

    socketInstance.on('mouse_clicked', (data) => {
      if (data.success) {
        console.log('Mouse click successful');
      } else {
        console.error('Mouse click failed:', data.error);
      }
    });

    socketInstance.on('mouse_scrolled', (data) => {
      if (data.success) {
        console.log('Mouse scroll successful');
      } else {
        console.error('Mouse scroll failed:', data.error);
      }
    });

    socketInstance.on('text_input_received', (data) => {
      if (data.success) {
        console.log('Text input successful');
      } else {
        console.error('Text input failed:', data.error);
      }
    });

    socketInstance.on('key_pressed', (data) => {
      if (data.success) {
        console.log('Key press successful:', data.key);
      } else {
        console.error('Key press failed:', data.error);
      }
    });
  };

  const sendMouseMove = (dx, dy) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('mouse_move', { dx, dy });
  };

  const sendMouseClick = (button, pressed) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('mouse_click', { button, pressed });
  };

  const sendMouseScroll = (dx, dy) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('mouse_scroll', { dx, dy });
  };

  const sendTextInput = (text) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('text_input', { text });
  };

  const sendKeyPress = (key, pressed) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('key_press', { key, pressed });
  };

  const setLongPressModeRemote = (mode) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('set_long_press_mode', { mode });
    setLongPressMode(mode);
  };

  const handleTouchStart = (e) => {
    setIsTouchEvent(true);
    setIsDragging(true);
    setIsClick(true);
    setClickHandled(false);
    setClickStartX(e.touches[0].clientX);
    setClickStartY(e.touches[0].clientY);
    setLastX(e.touches[0].clientX);
    setLastY(e.touches[0].clientY);
  };

  const handleTouchMove = (e) => {
    if (!isDragging()) return;

    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;

    // 判断是否为拖动（移动距离超过阈值）
    const distance = Math.sqrt(
      Math.pow(currentX - clickStartX(), 2) +
      Math.pow(currentY - clickStartY(), 2)
    );

    if (distance > CLICK_THRESHOLD) {
      setIsClick(false);
    }

    if (controlMode() === 'move') {
      const dx = (currentX - lastX()) * moveSensitivity();
      const dy = (currentY - lastY()) * moveSensitivity();
      sendMouseMove(dx, dy);
    } else if (controlMode() === 'scroll') {
      const dx = (currentX - lastX()) * scrollSensitivity();
      const dy = (currentY - lastY()) * scrollSensitivity();
      sendMouseScroll(dx, dy); // 已反转滚动方向，手指向上滑动页面向上滚动
    }

    setLastX(currentX);
    setLastY(currentY);
  };

  const handleTouchEnd = () => {
    // 如果是点击（没有拖动），发送鼠标左键点击事件
    if (isClick() && !clickHandled()) {
      sendMouseClick('left', true);
      setTimeout(() => sendMouseClick('left', false), 100);
      setClickHandled(true);
    }
    setIsDragging(false);
    setIsClick(false);
    setIsTouchEvent(false);
  };

  const handleMouseDown = (e) => {
    // 如果是触摸事件触发的鼠标事件，则忽略
    if (isTouchEvent()) return;
    // 只处理鼠标左键，忽略右键和中键
    if (e.button !== 0) return;
    setIsDragging(true);
    setIsClick(true);
    setClickHandled(false);
    setClickStartX(e.clientX);
    setClickStartY(e.clientY);
    setLastX(e.clientX);
    setLastY(e.clientY);
  };

  const handleMouseMove = (e) => {
    if (!isDragging()) return;

    const currentX = e.clientX;
    const currentY = e.clientY;

    // 判断是否为拖动（移动距离超过阈值）
    const distance = Math.sqrt(
      Math.pow(currentX - clickStartX(), 2) +
      Math.pow(currentY - clickStartY(), 2)
    );

    if (distance > CLICK_THRESHOLD) {
      setIsClick(false);
    }

    if (controlMode() === 'move') {
      const dx = (currentX - lastX()) * moveSensitivity();
      const dy = (currentY - lastY()) * moveSensitivity();
      sendMouseMove(dx, dy);
    } else if (controlMode() === 'scroll') {
      const dx = (currentX - lastX()) * scrollSensitivity();
      const dy = (currentY - lastY()) * scrollSensitivity();
      sendMouseScroll(dx, dy); // 已反转滚动方向，手指向上滑动页面向上滚动
    }

    setLastX(currentX);
    setLastY(currentY);
  };

  const handleMouseUp = () => {
    // 如果是触摸事件触发的鼠标事件，则忽略
    if (isTouchEvent()) return;
    // 如果是点击（没有拖动），发送鼠标左键点击事件
    if (isClick() && !clickHandled()) {
      sendMouseClick('left', true);
      setTimeout(() => sendMouseClick('left', false), 100);
      setClickHandled(true);
    }
    setIsDragging(false);
    setIsClick(false);
  };

  const handleLeftMouseDown = () => {
    sendMouseClick('left', true);
  };

  const handleLeftMouseUp = () => {
    sendMouseClick('left', false);
  };

  const handleRightMouseDown = () => {
    sendMouseClick('right', true);
  };

  const handleRightMouseUp = () => {
    sendMouseClick('right', false);
  };

  const handleKeyPress = (key, pressed) => {
    // 防止重复触发同一状态
    if (keyPressedState()[key] === pressed) return;

    // 更新状态
    setKeyPressedState(prev => ({ ...prev, [key]: pressed }));

    // 实时发送按键状态到后端
    sendKeyPress(key, pressed);
  };

  const toggleMode = () => {
    setControlMode(controlMode() === 'move' ? 'scroll' : 'move');
  };

  // 页面关闭/刷新时主动释放所有按键
  const releaseAllKeys = () => {
  };

  onMount(() => {
    const localIp = window.location.hostname;
    if (localIp !== 'localhost' && localIp !== '127.0.0.1') {
      setServerUrl(`http://${localIp}:5000`);
    }

    connectWebSocket();

    // 监听页面关闭事件
    const handleBeforeUnload = () => {
      releaseAllKeys();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    onCleanup(() => {
      releaseAllKeys();
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (socketInstance) {
        socketInstance.disconnect();
      }
    });
  });

  return (
    <div class={styles.app} onContextMenu={(e) => e.preventDefault()}>
      <div class={styles['header']}>
        <div class={styles['connection-status']}>
          <span class={styles[connectionStatus()]}>{connectionStatus()}</span>
        </div>
        <div class={styles['header-right']}>
          <div class={styles['mode-toggle']}>
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleMode();
              }}
              class={styles['mode-btn']}
            >
              {controlMode() === 'move' ? '🖱️ Move' : '🔄 Scroll'}
            </button>
          </div>
          <button
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowTextInput(true);
            }}
            class={styles['text-input-btn']}
          >
            📝
          </button>
          <button
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowSettings(!showSettings());
            }}
            class={styles['settings-btn']}
          >
            ⚙️
          </button>
        </div>
      </div>

      {showSettings() && (
        <div class={styles['settings-panel']}>
          <div class={styles['setting-item']}>
            <label>Move Sensitivity: {moveSensitivity().toFixed(1)}</label>
            <input
              type="range"
              min="0.1"
              max="10"
              step="0.1"
              value={moveSensitivity()}
              onInput={(e) => setMoveSensitivity(parseFloat(e.target.value))}
            />
          </div>
          <div class={styles['setting-item']}>
            <label>Scroll Sensitivity: {scrollSensitivity().toFixed(2)}</label>
            <input
              type="range"
              min="0.01"
              max="1"
              step="0.01"
              value={scrollSensitivity()}
              onInput={(e) => setScrollSensitivity(parseFloat(e.target.value))}
            />
          </div>

          <div class={styles['setting-item']}>
            <label>Long Press Mode: {longPressMode() === 'repeat' ? '连续输入' : '真实按住'}</label>
            <div class={styles['mode-selector']}>
              <button
                class={`${styles['mode-option']} ${longPressMode() === 'repeat' ? styles['mode-option-active'] : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setLongPressModeRemote('repeat');
                }}
              >
                连续输入
              </button>
              <button
                class={`${styles['mode-option']} ${longPressMode() === 'hold' ? styles['mode-option-active'] : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setLongPressModeRemote('hold');
                }}
              >
                真实按住
              </button>
            </div>
            <div class={styles['mode-description']}>
              {longPressMode() === 'repeat'
                ? '适合文字输入、浏览页面，按住后连续输入'
                : '适合游戏、快捷键操作，保持真实按住状态'}
            </div>
          </div>
        </div>
      )}

      {showTextInput() && (
        <div class={styles['modal-overlay']}>
          <div class={styles['text-input-modal']}>
            <div class={styles['modal-header']}>
              <h3>Text Input</h3>
            </div>
            <div class={styles['modal-body']}>
              <textarea
                value={textInput()}
                onInput={(e) => setTextInput(e.target.value)}
                placeholder="Type your text here..."
                class={styles['text-area']}
              />
            </div>
            <div class={styles['modal-footer']}>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowTextInput(false);
                  setTextInput('');
                }}
                class={styles['modal-btn']}
              >
                Cancel
              </button>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (textInput().trim()) {
                    sendTextInput(textInput());
                  }
                  setShowTextInput(false);
                  setTextInput('');
                }}
                class={styles['modal-btn']}
                styles={styles['modal-btn-primary']}
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        class={styles['control-area']}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onPointerDown={(e) => {
          e.preventDefault();
          handleTouchStart({ touches: [{ clientX: e.clientX, clientY: e.clientY }] });
        }}
        onPointerMove={(e) => {
          e.preventDefault();
          handleTouchMove({ touches: [{ clientX: e.clientX, clientY: e.clientY }] });
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          handleTouchEnd();
        }}
        onPointerLeave={(e) => {
          e.preventDefault();
          handleTouchEnd();
        }}
      >
        <div class={styles['control-hint']}>
          {isDragging() ? 'Dragging...' : (controlMode() === 'move' ? 'Touch to move mouse' : 'Touch to scroll')}
        </div>
      </div>

      <div class={styles['button-area']}>
        <div class={styles['click-buttons']}>
          <button
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleLeftMouseDown();
            }}
            onMouseUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleLeftMouseUp();
            }}
            class={styles['click-btn']}
          >
            Left Click
          </button>
          <button
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleRightMouseDown();
            }}
            onMouseUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleRightMouseUp();
            }}
            class={styles['click-btn']}
          >
            Right Click
          </button>
        </div>
        <div class={styles['keyboard-buttons']}>
          {/* 方向键十字布局 */}
          <div class={styles['dpad-container']}>
            <div class={styles['dpad-row']}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('up', true);
                }}
                onMouseUp={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('up', false);
                }}
                onMouseLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('up', false);
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('up', true);
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('up', false);
                }}
                class={styles['key-btn']}
                classList={{ [styles['key-btn-active']]: keyPressedState()['up'] }}
              >
                ↑
              </button>
            </div>
            <div class={styles['dpad-row']}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('left', true);
                }}
                onMouseUp={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('left', false);
                }}
                onMouseLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('left', false);
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('left', true);
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('left', false);
                }}
                class={styles['key-btn']}
                classList={{ [styles['key-btn-active']]: keyPressedState()['left'] }}
              >
                ←
              </button>
              <div class={styles['dpad-center']}></div>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('right', true);
                }}
                onMouseUp={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('right', false);
                }}
                onMouseLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('right', false);
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('right', true);
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('right', false);
                }}
                class={styles['key-btn']}
                classList={{ [styles['key-btn-active']]: keyPressedState()['right'] }}
              >
                →
              </button>
            </div>
            <div class={styles['dpad-row']}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('down', true);
                }}
                onMouseUp={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('down', false);
                }}
                onMouseLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('down', false);
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('down', true);
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKeyPress('down', false);
                }}
                class={styles['key-btn']}
                classList={{ [styles['key-btn-active']]: keyPressedState()['down'] }}
              >
                ↓
              </button>
            </div>
          </div>

          {/* 功能键区域 */}
          <div class={styles['function-keys']}>
            <button
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('enter', true);
              }}
              onMouseUp={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('enter', false);
              }}
              onMouseLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('enter', false);
              }}
              onTouchStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('enter', true);
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('enter', false);
              }}
              class={styles['key-btn']}
              classList={{ [styles['key-btn-active']]: keyPressedState()['enter'] }}
            >
              ↵
            </button>
            <button
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('space', true);
              }}
              onMouseUp={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('space', false);
              }}
              onMouseLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('space', false);
              }}
              onTouchStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('space', true);
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleKeyPress('space', false);
              }}
              class={`${styles['key-btn']} ${styles['key-btn-space']}`}
              classList={{ [styles['key-btn-active']]: keyPressedState()['space'] }}
            >
              Space
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
