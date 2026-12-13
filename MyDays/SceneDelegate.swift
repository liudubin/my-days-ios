import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window

        #if DEBUG
        // 调试时看一眼这块屏能到多少 Hz（ProMotion 机型是 120；需要 Info.plist 的 CADisableMinimumFrameDurationOnPhone 才会真的跑到）。
        let hz = windowScene.screen.maximumFramesPerSecond
        print("[MyDays] 屏幕最高 \(hz)Hz")
        #endif
    }
}
