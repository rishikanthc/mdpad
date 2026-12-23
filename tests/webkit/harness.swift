// Drive mdpad in the system WebKit (what Safari uses): a real window, real
// key events. swiftc -O tests/webkit/harness.swift -o /tmp/wkh && /tmp/wkh URL STEPS.js OUT.png
import AppKit
import WebKit

let args = CommandLine.arguments
let url = URL(string: args.count > 1 ? args[1] : "http://localhost:4173/")!
let steps = args.count > 2 ? (try? String(contentsOfFile: args[2], encoding: .utf8)) ?? "" : ""
let shot = args.count > 3 ? args[3] : "/tmp/wk.png"

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  var win: NSWindow!
  var web: WKWebView!

  func applicationDidFinishLaunching(_ n: Notification) {
    win = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 1100, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
    let cfg = WKWebViewConfiguration()
    cfg.websiteDataStore = .nonPersistent()
    web = WKWebView(frame: win.contentView!.bounds, configuration: cfg)
    web.navigationDelegate = self
    win.contentView!.addSubview(web)
    win.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    web.load(URLRequest(url: url))
  }

  func webView(_ w: WKWebView, didFinish nav: WKNavigation!) {
    win.makeFirstResponder(web)
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.run(steps.split(separator: "\n").map(String.init), 0) }
  }

  // Steps: "js <code>" (prints the result), "type <text>", "key <name>", "wait <ms>", "shot".
  func run(_ lines: [String], _ i: Int) {
    if i >= lines.count { snapshot { NSApp.terminate(nil) }; return }
    let line = lines[i]
    let next = { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.run(lines, i + 1) } }
    if line.hasPrefix("js ") {
      web.evaluateJavaScript(String(line.dropFirst(3))) { r, e in
        if let e = e { print("js error:", e) } else if let r = r { print(r) }
        next()
      }
    } else if line.hasPrefix("type ") {
      for ch in line.dropFirst(5) { key(String(ch), code: 0) }
      next()
    } else if line.hasPrefix("key ") {
      let name = String(line.dropFirst(4))
      let map: [String: (String, UInt16)] = ["Enter": ("\r", 36), "Backspace": ("\u{7f}", 51), "Left": ("\u{F702}", 123), "Right": ("\u{F703}", 124), "Up": ("\u{F700}", 126), "Down": ("\u{F701}", 125)]
      if let (c, k) = map[name] { key(c, code: k) }
      next()
    } else if line.hasPrefix("wait ") {
      DispatchQueue.main.asyncAfter(deadline: .now() + (Double(line.dropFirst(5)) ?? 100) / 1000) { self.run(lines, i + 1) }
    } else if line == "shot" {
      snapshot { next() }
    } else { next() }
  }

  func key(_ s: String, code: UInt16) {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      if let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: win.windowNumber, context: nil, characters: s, charactersIgnoringModifiers: s, isARepeat: false, keyCode: code) {
        win.sendEvent(e)
      }
    }
  }

  func snapshot(_ done: @escaping () -> Void) {
    web.takeSnapshot(with: nil) { img, _ in
      if let img = img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
        try? png.write(to: URL(fileURLWithPath: shot))
      }
      done()
    }
  }
}

let app = NSApplication.shared
let d = App()
app.delegate = d
app.setActivationPolicy(.regular)
app.run()
