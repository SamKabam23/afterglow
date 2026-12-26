import SwiftUI
import WebKit

let simulated = CommandLine.arguments.contains("-simulate")

@main struct AfterglowApp: App {
    @Environment(\.scenePhase) private var phase
    init() { ControlIntent.handler = { await Engine.shared.control($0) } }
    var body: some Scene {
        WindowGroup {
            WebScreen().ignoresSafeArea().background(.black).statusBarHidden().persistentSystemOverlays(.hidden).preferredColorScheme(.dark)
                .onChange(of: phase, initial: true) { _, p in Engine.shared.scene(active: p == .active) }
        }
    }
}

/// The same Afterglow page as in the browser, plus a private line to the lock screen code.
struct WebScreen: UIViewRepresentable {
    static let home = URL(string: "https://samkabam23.github.io/afterglow/")!
    func makeCoordinator() -> Bridge { Bridge() }
    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        c.userContentController.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "afterglow")
        let v = WKWebView(frame: .zero, configuration: c)
        v.isOpaque = false; v.backgroundColor = .black; v.scrollView.backgroundColor = .black
        v.scrollView.contentInsetAdjustmentBehavior = .never; v.scrollView.bounces = false
        v.navigationDelegate = context.coordinator
        context.coordinator.web = v
        v.load(URLRequest(url: Self.home))
        return v
    }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

final class Bridge: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    weak var web: WKWebView?
    @MainActor func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) async -> (Any?, String?) {
        // Only Afterglow's own page may talk to the app, never Spotify's sign-in page.
        guard m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == WebScreen.home.host, let b = m.body as? [String: Any] else { return (nil, "refused") }
        switch b["type"] as? String {
        case "token":
            if let t = Token(b["token"], client: b["client"]) { await Spotify.shared.keep(t); Engine.shared.begin() }
        case "access":
            if let t = Token(b["token"], client: b["client"]) { await Spotify.shared.seed(t) }
            do { return (try await Spotify.shared.access(force: b["force"] as? Bool ?? false), nil) }
            catch { return (nil, (error as? Spotify.Failure) == .signin ? "signin" : "token") }
        case "signOut": await Spotify.shared.keep(nil); Engine.shared.finish()
        case "state": Engine.shared.fromPage(b)
        case "settings": Engine.shared.settings(b)
        default: return (nil, "unknown")
        }
        return (true, nil)
    }
    func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        Task { try? await Task.sleep(for: .seconds(3)); if v.url == nil { v.load(URLRequest(url: WebScreen.home)) } }
    }
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) { v.load(URLRequest(url: WebScreen.home)) }
}
