import UIKit
import WebKit

/// 一屏一个 WKWebView，加载打进 bundle 的 www/index.html（Mini App 的离线 bundle）。
/// 页面自己用 viewport-fit=cover + env(safe-area-inset-*) 处理刘海，所以 WebView 铺满整屏、不额外加 inset。
final class WebViewController: UIViewController, WKNavigationDelegate {
    private var webView: WKWebView!
    private let bridge = Bridge()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "PaperBackground")

        let configuration = WKWebViewConfiguration()
        configuration.userContentController = Bridge.userContentController(for: bridge)
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        // localStorage 走默认数据存储，重启 app 后仍在。
        configuration.dataStore = .default()

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        // 内容从 (0,0) 开始铺，安全区交给页面里的 env(safe-area-inset-*)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        bridge.webView = webView
        bridge.presenter = self

        guard let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "www"),
              let folder = Bundle.main.url(forResource: "www", withExtension: nil) else {
            showLoadError("www/index.html 不在 bundle 里：请检查 Xcode 里 MyDays/www 是否以 folder reference 加入 Copy Bundle Resources。")
            return
        }
        webView.loadFileURL(page, allowingReadAccessTo: folder)
    }

    deinit {
        // WKUserContentController 对 handler 是强引用，不摘掉会连带 Bridge 泄漏。
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: Bridge.messageName)
    }

    // 状态栏字色跟随深浅色，与页面的 --paper 背景相反。
    override var preferredStatusBarStyle: UIStatusBarStyle {
        traitCollection.userInterfaceStyle == .dark ? .lightContent : .darkContent
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if previousTraitCollection?.hasDifferentColorAppearance(comparedTo: traitCollection) == true {
            setNeedsStatusBarAppearanceUpdate()
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showLoadError(error.localizedDescription)
    }

    // MARK: - 加载失败时的兜底

    private func showLoadError(_ message: String) {
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.numberOfLines = 0
        label.textAlignment = .center
        label.font = .preferredFont(forTextStyle: .body)
        label.textColor = .label
        label.text = "页面没能加载：\(message)"
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            view.trailingAnchor.constraint(greaterThanOrEqualTo: label.trailingAnchor, constant: 24),
        ])
    }
}
