import Foundation
import WebKit

/// WKUserContentController retains its handlers. Never retain the web view
/// (and a whole lesson) through the callback.
@MainActor
private final class InkReceiver: NSObject, WKScriptMessageHandler {
    weak var browser: ClassroomBrowser?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let browser, message.webView === browser.web, message.frameInfo.isMainFrame,
              message.name == "shtrihInk", browser.site.lessonMode(browser.web.url) != nil,
              let packet = message.body as? [String: Any] else { return }
        let source = message.frameInfo.securityOrigin
        guard source.protocol == "https", source.host.lowercased() == browser.site.origin.host?.lowercased(),
              (source.port == 0 ? 443 : source.port) == (browser.site.origin.port ?? 443) else { return }
        browser.onInk?(packet)
    }
}

@MainActor
final class ClassroomBrowser: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let site: SchoolSite
    let web: WKWebView
    var onInk: (([String: Any]) -> Void)?
    var onPageExit: (() -> Void)?
    var showFile: ((URL) -> Void)?
    var problem: ((String) -> Void)?
    private var files = [ObjectIdentifier: URL]()

    init(site: SchoolSite) {
        self.site = site
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "ShtrihPad/1.1"
        config.mediaTypesRequiringUserActionForPlayback = []
        #if os(iOS)
        config.allowsInlineMediaPlayback = true
        #endif
        let receiver = InkReceiver()
        config.userContentController.add(receiver, name: "shtrihInk")
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__shtrihPencil = true; window.__shtrihPencilKit = 1; window.__shtrihThemedInk = true;",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        receiver.browser = self
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
    }

    func load() {
        web.load(URLRequest(url: site.url))
    }

    func sendInk(_ packet: [String: Any], layout: InkLayout, reply: InkDelivery.Reply? = nil) {
        guard let url = web.url, site.lessonMode(url) != nil,
              url.pathComponents.dropFirst(2).first?.lowercased() == layout.lesson.lowercased() else {
            reply?("stale")
            return
        }
        var body = packet
        body["lesson"] = layout.lesson
        body["session"] = layout.session
        web.callAsyncJavaScript(
            "return window.__shtrihInkReceive?.(packet) ?? 'stale';",
            arguments: ["packet": body], in: nil, in: .page
        ) { result in
            guard let reply else { return }
            if case let .success(value) = result { reply(value as? String) }
            else { reply(nil) }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        onPageExit?()
    }

    func send(_ shortcut: BoardShortcut, at tip: CGPoint?) {
        guard site.lessonMode(web.url) != nil else { return }
        let detail = shortcut.details(at: tip, bounds: web.bounds)
        web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('shtrih:pencil', {detail: detail}));",
            arguments: ["detail": detail], in: nil, in: .page, completionHandler: nil
        )
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        let target = action.request.url
        if action.shouldPerformDownload && site.permitsDownload(target) { return .download }
        guard action.targetFrame?.isMainFrame == true, site.permits(target) else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        let url = response.response.url
        if site.permitsDownload(url) { return .download }
        return site.permits(url) && response.canShowMIMEType ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        let port = origin.port == 0 ? 443 : origin.port
        let approved = frame.isMainFrame && site.lessonMode(webView.url) == .call && origin.protocol == "https" &&
            origin.host.lowercased() == site.origin.host?.lowercased() && port == (site.origin.port ?? 443)
        decisionHandler(approved ? .prompt : .deny)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    private func failed(_ error: Error) {
        let info = error as NSError
        if info.domain == NSURLErrorDomain && info.code == NSURLErrorCancelled { return }
        if info.domain == "WebKitErrorDomain" && info.code == 102 { return }
        problem?("Не удалось открыть «Штрих». Проверьте подключение и адрес. Для локального входа нужен доверенный сертификат вашего Mac.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onPageExit?()
        if site.permits(webView.url) { webView.reload() } else { load() }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        guard site.permitsDownload(response.url) else { completionHandler(nil); return }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            let name = (suggestedFilename as NSString).lastPathComponent
            let dest = folder.appendingPathComponent(name.isEmpty || name.hasPrefix(".") ? "Материал" : name)
            files[ObjectIdentifier(download)] = dest
            completionHandler(dest)
        } catch { completionHandler(nil) }
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let file = files.removeValue(forKey: ObjectIdentifier(download)) { showFile?(file) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = files.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        problem?("Не удалось сохранить файл. Повторите загрузку при стабильном соединении.")
    }
}
