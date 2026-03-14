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
  
  // 长按相关状态
  const [longPressThreshold, setLongPressThreshold] = createSignal(400); // 默认400ms
  const [longPressTimers, setLongPressTimers] = createSignal({});
  const [isLongPress, setIsLongPress] = createSignal({});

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

  const sendKeyPress = (key, pressed, isLongPress = false) => {
    if (!socketInstance || connectionStatus() !== 'connected') {
      console.warn('Not connected to server');
      return;
    }

    socketInstance.emit('key_press', { key, pressed, isLongPress });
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
      sendMouseScroll(dx, -dy);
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
      sendMouseScroll(dx, -dy);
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

  const handleLeftClick = () => {
    sendMouseClick('left', true);
    setTimeout(() => sendMouseClick('left', false), 100);
  };

  const handleRightClick = () => {
    sendMouseClick('right', true);
    setTimeout(() => sendMouseClick('right', false), 100);
  };

  const handleKeyPress = (key, pressed) => {
    if (pressed) {
      // 按下按键，开始长按检测
      const timer = setTimeout(() => {
        // 触发长按
        setIsLongPress(prev => ({ ...prev, [key]: true }));
        sendKeyPress(key, true, true); // 第三个参数表示长按
      }, longPressThreshold());
      
      // 保存计时器
      setLongPressTimers(prev => ({ ...prev, [key]: timer }));
      setIsLongPress(prev => ({ ...prev, [key]: false }));
    } else {
      // 释放按键
      const timer = longPressTimers()[key];
      if (timer) {
        clearTimeout(timer);
        setLongPressTimers(prev => {
          const newTimers = { ...prev };
          delete newTimers[key];
          return newTimers;
        });
      }
      
      // 检查是否是长按
      if (isLongPress()[key]) {
        // 长按结束
        sendKeyPress(key, false, true);
      } else {
        // 短按
        sendKeyPress(key, true);
        setTimeout(() => sendKeyPress(key, false), 100);
      }
      
      // 重置长按状态
      setIsLongPress(prev => {
        const newState = { ...prev };
        delete newState[key];
        return newState;
      });
    }
  };

  const toggleMode = () => {
    setControlMode(controlMode() === 'move' ? 'scroll' : 'move');
  };

  onMount(() => {
    const localIp = window.location.hostname;
    if (localIp !== 'localhost' && localIp !== '127.0.0.1') {
      setServerUrl(`http://${localIp}:5000`);
    }
    
    connectWebSocket();

    onCleanup(() => {
      if (socketInstance) {
        socketInstance.disconnect();
      }
    });
  });

  return (
    <div class={styles.app}>
      <div class={styles['header']}>
        <div class={styles['connection-status']}>
          <span class={styles[connectionStatus()]}>{connectionStatus()}</span>
        </div>
        <div class={styles['header-right']}>
          <div class={styles['mode-toggle']}>
            <button onClick={toggleMode} class={styles['mode-btn']}>
              {controlMode() === 'move' ? '🖱️ Move' : '🔄 Scroll'}
            </button>
          </div>
          <button onClick={() => setShowTextInput(true)} class={styles['text-input-btn']}>
            📝
          </button>
          <button onClick={() => setShowSettings(!showSettings())} class={styles['settings-btn']}>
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
            <label>Long Press Threshold: {longPressThreshold()}ms</label>
            <input 
              type="range" 
              min="100" 
              max="1500" 
              step="50" 
              value={longPressThreshold()} 
              onInput={(e) => setLongPressThreshold(parseInt(e.target.value))}
            />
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
              <button onClick={() => {
                setShowTextInput(false);
                setTextInput('');
              }} class={styles['modal-btn']}>
                Cancel
              </button>
              <button onClick={() => {
                if (textInput().trim()) {
                  sendTextInput(textInput());
                }
                setShowTextInput(false);
                setTextInput('');
              }} class={styles['modal-btn']} styles={styles['modal-btn-primary']}>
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
          <button onClick={handleLeftClick} class={styles['click-btn']}>
            Left Click
          </button>
          <button onClick={handleRightClick} class={styles['click-btn']}>
            Right Click
          </button>
        </div>
        <div class={styles['keyboard-buttons']}>
          <button 
            onMouseDown={() => handleKeyPress('up', true)}
            onMouseUp={() => handleKeyPress('up', false)}
            onMouseLeave={() => handleKeyPress('up', false)}
            onTouchStart={() => handleKeyPress('up', true)}
            onTouchEnd={() => handleKeyPress('up', false)}
            class={styles['key-btn']} 
            classList={{ [styles['key-btn-active']]: isLongPress()['up'] }}
          >
            ↑
          </button>
          <button 
            onMouseDown={() => handleKeyPress('left', true)}
            onMouseUp={() => handleKeyPress('left', false)}
            onMouseLeave={() => handleKeyPress('left', false)}
            onTouchStart={() => handleKeyPress('left', true)}
            onTouchEnd={() => handleKeyPress('left', false)}
            class={styles['key-btn']} 
            classList={{ [styles['key-btn-active']]: isLongPress()['left'] }}
          >
            ←
          </button>
          <button 
            onMouseDown={() => handleKeyPress('down', true)}
            onMouseUp={() => handleKeyPress('down', false)}
            onMouseLeave={() => handleKeyPress('down', false)}
            onTouchStart={() => handleKeyPress('down', true)}
            onTouchEnd={() => handleKeyPress('down', false)}
            class={styles['key-btn']} 
            classList={{ [styles['key-btn-active']]: isLongPress()['down'] }}
          >
            ↓
          </button>
          <button 
            onMouseDown={() => handleKeyPress('right', true)}
            onMouseUp={() => handleKeyPress('right', false)}
            onMouseLeave={() => handleKeyPress('right', false)}
            onTouchStart={() => handleKeyPress('right', true)}
            onTouchEnd={() => handleKeyPress('right', false)}
            class={styles['key-btn']} 
            classList={{ [styles['key-btn-active']]: isLongPress()['right'] }}
          >
            →
          </button>
          <button 
            onMouseDown={() => handleKeyPress('enter', true)}
            onMouseUp={() => handleKeyPress('enter', false)}
            onMouseLeave={() => handleKeyPress('enter', false)}
            onTouchStart={() => handleKeyPress('enter', true)}
            onTouchEnd={() => handleKeyPress('enter', false)}
            class={styles['key-btn']} 
            classList={{ [styles['key-btn-active']]: isLongPress()['enter'] }}
          >
            ↵
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;