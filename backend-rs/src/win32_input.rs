// Win32 SendInput API 封装
// 使用 windows crate 直接调用 SendInput，替代 Python 的 ctypes

#[cfg(windows)]
use windows::Win32::Foundation::POINT;
#[cfg(windows)]
use windows::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN,
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, SendInput,
};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

// 虚拟键码映射
const VK_UP: u16 = 0x26;
const VK_DOWN: u16 = 0x28;
const VK_LEFT: u16 = 0x25;
const VK_RIGHT: u16 = 0x27;
const VK_RETURN: u16 = 0x0D;
const VK_SPACE: u16 = 0x20;

const WHEEL_DELTA: i32 = 120;

// 方向键是扩展键
fn is_extended_key(vk: u16) -> bool {
    matches!(vk, VK_LEFT | VK_UP | VK_RIGHT | VK_DOWN)
}

// 键名到虚拟键码的映射
pub fn key_name_to_vk(key_name: &str) -> Option<u16> {
    match key_name {
        "up" => Some(VK_UP),
        "down" => Some(VK_DOWN),
        "left" => Some(VK_LEFT),
        "right" => Some(VK_RIGHT),
        "enter" => Some(VK_RETURN),
        "space" => Some(VK_SPACE),
        _ => None,
    }
}

#[cfg(windows)]
fn send_inputs(inputs: &[INPUT]) {
    if inputs.is_empty() {
        return;
    }
    unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

#[cfg(windows)]
pub fn key_down(vk: u16) {
    let mut flags = KEYBD_EVENT_FLAGS::default();
    if is_extended_key(vk) {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }

    let input = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    send_inputs(&[input]);
}

#[cfg(windows)]
pub fn key_up(vk: u16) {
    let mut flags = KEYEVENTF_KEYUP;
    if is_extended_key(vk) {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }

    let input = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    send_inputs(&[input]);
}

#[cfg(windows)]
pub fn type_text(text: &str) {
    let mut inputs = Vec::with_capacity(text.len() * 2);

    for ch in text.chars() {
        let code = ch as u16;

        // Key down
        inputs.push(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0),
                    wScan: code,
                    dwFlags: KEYEVENTF_UNICODE,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        });

        // Key up
        inputs.push(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0),
                    wScan: code,
                    dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        });
    }

    send_inputs(&inputs);
}

#[cfg(windows)]
pub fn mouse_move_relative(dx: i32, dy: i32) {
    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy,
                mouseData: 0,
                dwFlags: MOUSEEVENTF_MOVE,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    send_inputs(&[input]);
}

#[cfg(windows)]
pub fn mouse_button(button: &str, pressed: bool) {
    let flags = match (button, pressed) {
        ("left", true) => MOUSEEVENTF_LEFTDOWN,
        ("left", false) => MOUSEEVENTF_LEFTUP,
        ("right", true) => MOUSEEVENTF_RIGHTDOWN,
        ("right", false) => MOUSEEVENTF_RIGHTUP,
        _ => return,
    };

    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    send_inputs(&[input]);
}

#[cfg(windows)]
pub fn mouse_scroll(dy: f64) {
    let wheel_amount = (dy * WHEEL_DELTA as f64) as i32;
    let wheel_amount = if wheel_amount == 0 {
        if dy > 0.0 {
            1
        } else {
            -1
        }
    } else {
        wheel_amount
    };

    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: wheel_amount as u32,
                dwFlags: MOUSEEVENTF_WHEEL,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    send_inputs(&[input]);
}

#[cfg(windows)]
pub fn get_cursor_pos() -> (i32, i32) {
    let mut point = POINT { x: 0, y: 0 };
    unsafe {
        let _ = GetCursorPos(&mut point);
    }
    (point.x, point.y)
}

// 非 Windows 平台的 stub 实现
#[cfg(not(windows))]
pub fn key_down(_vk: u16) {
    eprintln!("key_down: not supported on this platform");
}

#[cfg(not(windows))]
pub fn key_up(_vk: u16) {
    eprintln!("key_up: not supported on this platform");
}

#[cfg(not(windows))]
pub fn type_text(_text: &str) {
    eprintln!("type_text: not supported on this platform");
}

#[cfg(not(windows))]
pub fn mouse_move_relative(_dx: i32, _dy: i32) {
    eprintln!("mouse_move_relative: not supported on this platform");
}

#[cfg(not(windows))]
pub fn mouse_button(_button: &str, _pressed: bool) {
    eprintln!("mouse_button: not supported on this platform");
}

#[cfg(not(windows))]
pub fn mouse_scroll(_dy: f64) {
    eprintln!("mouse_scroll: not supported on this platform");
}

#[cfg(not(windows))]
pub fn get_cursor_pos() -> (i32, i32) {
    eprintln!("get_cursor_pos: not supported on this platform");
    (0, 0)
}
