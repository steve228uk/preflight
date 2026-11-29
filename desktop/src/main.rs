mod terminal;
use serde::Deserialize;
use std::io;
use std::process::{ChildStdin, Command, Stdio};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::webview::{Cookie, NewWindowResponse};
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

#[derive(Deserialize)]
struct Session {
    port: u16,
    session: String,
}

fn helper_path() -> io::Result<std::path::PathBuf> {
    let executable = std::env::current_exe()?;
    Ok(executable
        .parent()
        .ok_or_else(|| io::Error::other("Missing application bundle"))?
        .join("../Helpers/preflight"))
}

fn read_session() -> io::Result<(Session, ChildStdin)> {
    let mut child = Command::new(helper_path()?)
        .arg("desktop-session")
        .arg("--lifetime-pipe")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let lifetime = child.stdin.take().ok_or_else(|| io::Error::other("Missing desktop lifetime pipe"))?;
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err(io::Error::other("Could not start or verify Preflight"));
    }
    let session: Session = serde_json::from_slice(&output.stdout)
        .map_err(|_| io::Error::other("Invalid desktop session response"))?;
    if session.port == 0
        || session.session.len() != 64
        || !session.session.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(io::Error::other("Invalid desktop session"));
    }
    Ok((session, lifetime))
}

fn same_origin(url: &Url, origin: &Url) -> bool {
    url.origin() == origin.origin() && url.username().is_empty() && url.password().is_none()
}

fn system_link(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str(), url.path()) {
        ("https", Some(_), _) => true,
        ("codex", Some("threads"), "/new")
        | ("claude", Some("code"), "/new")
        | ("cursor", Some("anysphere.cursor-deeplink"), "/prompt") => url.port().is_none(),
        _ => false,
    }
}

fn open_system_link(url: &Url) {
    if system_link(url) {
        // Keep OS application URLs out of shell interpreters.
        let _ = Command::new("/usr/bin/open").arg(url.as_str()).status();
    }
}

fn luminance([r, g, b]: [u8; 3]) -> f64 {
    let linear = |channel: u8| {
        let value = f64::from(channel) / 255.0;
        if value <= 0.04045 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

fn button_accent(rgb: [u8; 3]) -> [u8; 3] {
    // Pick the brightest uniform sRGB scale that leaves room for the button highlight.
    let scale = |factor: u16| rgb.map(|channel| (u16::from(channel) * factor / 255) as u8);
    let mut low = 0;
    let mut high = 255;
    while low < high {
        let mid = (low + high + 1) / 2;
        if luminance(scale(mid)) <= 0.15 {
            low = mid;
        } else {
            high = mid - 1;
        }
    }
    scale(low)
}

fn accent_script(origin: &Url) -> Option<String> {
    use objc2_app_kit::{NSColor, NSColorSpace};
    let color =
        NSColor::controlAccentColor().colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())?;
    let channel = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
    let (r, g, b) = (
        channel(color.redComponent()),
        channel(color.greenComponent()),
        channel(color.blueComponent()),
    );
    let origin = origin.origin().ascii_serialization();
    let [br, bg, bb] = button_accent([r, g, b]);
    Some(format!("if (window === window.top && location.origin === '{origin}') {{ const style = document.documentElement?.style; style?.setProperty('--preflight-system-accent', '#{r:02x}{g:02x}{b:02x}'); style?.setProperty('--preflight-system-button-accent', '#{br:02x}{bg:02x}{bb:02x}'); }}"))
}

fn reduce_transparency() -> bool {
    objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency()
}

fn sync_transparency(window: &tauri::WebviewWindow, origin: &Url) {
    let origin = origin.origin().ascii_serialization();
    let reduce = reduce_transparency();
    let _ = window.eval(format!(
        "if (window === window.top && location.origin === '{origin}') document.documentElement?.toggleAttribute('data-preflight-reduce-transparency', {reduce});"
    ));
}

fn observe_transparency(window: tauri::WebviewWindow, origin: Url) {
    use objc2_app_kit::{NSWorkspace, NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification};
    use objc2_foundation::{NSNotification, NSOperationQueue};
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let callback = block2::RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| {
        sync_transparency(&window, &origin);
    });
    // The workspace center retains this app-lifetime observer. Deliver on the main
    // queue, where the window and the AppKit preference can both be accessed.
    unsafe {
        let _ = center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &callback,
        );
    }
}

const SETTINGS_MENU_ID: &str = "preflight-settings";
const FIND_MENU_ID: &str = "preflight-find";

fn application_menu(handle: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(handle)?;
    // On macOS Tauri's first default submenu is the application menu. Keep its
    // About, Services, Hide and Quit entries and the standard Edit/Window menus.
    if let Some(app_menu) = menu.items()?.first().and_then(|item| item.as_submenu()) {
        let settings = MenuItem::with_id(
            handle,
            SETTINGS_MENU_ID,
            "Settings…",
            true,
            Some("Cmd+Comma"),
        )?;
        app_menu.insert_items(&[&settings, &PredefinedMenuItem::separator(handle)?], 2)?;
    }
    if let Some(edit_menu) = menu.items()?.iter().filter_map(|item| item.as_submenu()).find(|menu| {
        menu.text().is_ok_and(|text| text == "Edit")
    }) {
        let find = MenuItem::with_id(handle, FIND_MENU_ID, "Find in Changes…", true, Some("Cmd+F"))?;
        edit_menu.append_items(&[&PredefinedMenuItem::separator(handle)?, &find])?;
    }
    Ok(menu)
}

fn create_workspace(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let (session, lifetime) = read_session()?;
    let origin = Url::parse(&format!("http://127.0.0.1:{}/", session.port))?;
    let allowed = origin.clone();
    let mut capability = tauri::ipc::CapabilityBuilder::new("review-window")
        .local(false)
        .window("main")
        .remote(format!("{}*", origin))
        .permission("core:window:allow-start-dragging")
        .permission("core:window:allow-internal-toggle-maximize");
    let has_terminal = terminal::claude_executable().is_ok();
    if has_terminal {
        capability = capability.permission("allow-terminal");
        app.manage(terminal::Terminals::new(origin.clone()));
    }
    app.add_capability(capability)?;
    let bridge = include_str!("desktop-bridge.js")
        .replace("__ORIGIN__", &origin.origin().ascii_serialization())
        .replace(
            "__REDUCE_TRANSPARENCY__",
            if reduce_transparency() {
                "true"
            } else {
                "false"
            },
        )
        .replace(
            "__HAS_TERMINAL__",
            if has_terminal { "true" } else { "false" },
        );
    let page_origin = origin.clone();
    let window = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::External(Url::parse("about:blank")?),
    )
    .title("Preflight")
    .title_bar_style(tauri::TitleBarStyle::Overlay)
    .hidden_title(true)
    .transparent(true)
    .effects(
        tauri::window::EffectsBuilder::new()
            .effect(tauri::window::Effect::Sidebar)
            .build(),
    )
    .on_page_load(move |window, payload| {
        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            && same_origin(payload.url(), &page_origin)
        {
            sync_transparency(&window, &page_origin);
            if let Some(script) = accent_script(&page_origin) {
                let _ = window.eval(script);
            }
        }
    })
    .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0))
    .inner_size(1280.0, 840.0)
    .min_inner_size(640.0, 420.0)
    .visible(false)
    .initialization_script(bridge)
    .incognito(true)
    .on_navigation(move |url| {
        if url.as_str() == "about:blank" || same_origin(url, &allowed) {
            true
        } else {
            open_system_link(url);
            false
        }
    })
    .on_new_window(|url, _| {
        open_system_link(&url);
        NewWindowResponse::Deny
    })
    .build()?;

    // WebKit installs the owner session before the first authenticated request.
    let cookie = Cookie::parse(format!(
        "preflight_session={}; Domain=127.0.0.1; Path=/; HttpOnly; SameSite=Strict",
        session.session
    ))?;
    window.set_cookie(cookie)?;
    let menu_origin = origin.clone();
    window.on_menu_event(move |host, event| {
        let event_name = match event.id().as_ref() {
            SETTINGS_MENU_ID => "preflight:native-settings",
            FIND_MENU_ID => "preflight:native-find",
            _ => return,
        };
        let Some(main) = host.get_webview_window("main") else { return; };
        if !main.url().is_ok_and(|url| same_origin(&url, &menu_origin)) { return; }
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
        let origin = menu_origin.origin().ascii_serialization();
        let _ = main.eval(format!(
            "if (window === window.top && location.origin === '{origin}') window.dispatchEvent(new Event('{event_name}'));"
        ));
    });
    observe_transparency(window.clone(), origin.clone());
    window.navigate(origin.join("reviews")?)?;
    let app_handle = app.handle().clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Focused(true) | WindowEvent::ThemeChanged(_)
        ) {
            if let (Some(window), Some(script)) = (
                app_handle.get_webview_window("main"),
                accent_script(&origin),
            ) {
                let _ = window.eval(script);
            }
        }
    });
    window.show()?;
    window.set_focus()?;
    app.manage(lifetime);
    Ok(())
}

fn main() {
    let app = tauri::Builder::default()
        .menu(application_menu)
        .invoke_handler(tauri::generate_handler![terminal::terminal])
        .setup(|app| {
            if create_workspace(app).is_err() {
                if let Some(window) = app.get_webview_window("main") {
                    window.destroy()?;
                }
                WebviewWindowBuilder::new(app, "error", WebviewUrl::App("index.html".into()))
                    .title("Preflight")
                    .inner_size(520.0, 260.0)
                    .build()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Unable to initialize Preflight");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(terminals) = app.try_state::<terminal::Terminals>() {
                terminals.close();
            }
        }
        if let RunEvent::Reopen { .. } = event {
            for window in app.webview_windows().values() {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn button_accents_preserve_dark_colors_and_contrast_with_white() {
        for rgb in [[0, 0, 0], [65, 65, 65], [0, 0, 255]] {
            assert_eq!(button_accent(rgb), rgb);
        }
        for rgb in [[180, 180, 180], [0, 122, 255], [255, 204, 0]] {
            let adjusted = button_accent(rgb);
            assert_ne!(adjusted, rgb);
            assert!(luminance(adjusted) <= 0.15);
            assert!(1.05 / (luminance(adjusted) + 0.05) >= 4.5);
        }
    }

    #[test]
    fn navigation_is_scoped_to_the_exact_daemon_origin() {
        let origin = Url::parse("http://127.0.0.1:49123").unwrap();
        for value in [
            "http://127.0.0.1:49124",
            "http://localhost:49123",
            "https://127.0.0.1:49123",
            "http://user@127.0.0.1:49123",
        ] {
            assert!(!same_origin(&Url::parse(value).unwrap(), &origin));
        }
        assert!(same_origin(&origin.join("reviews/123").unwrap(), &origin));
    }

    #[test]
    fn native_links_only_open_supported_composers() {
        for value in [
            "file:///tmp/foo",
            "javascript:alert(1)",
            "codex://other/new",
            "claude://code/run",
            "https://user@example.com",
        ] {
            assert!(!system_link(&Url::parse(value).unwrap()));
        }
        assert!(system_link(
            &Url::parse("claude://code/new?prompt=test").unwrap()
        ));
        assert!(system_link(
            &Url::parse("https://bitbucket.org/example").unwrap()
        ));
    }
}
