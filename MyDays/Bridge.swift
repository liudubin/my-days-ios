import EventKit
import EventKitUI
import Foundation
import UIKit
import UserNotifications
import WebKit

/// window.fishpocket 的原生侧。页面里的 fishpocket.js 把调用 postMessage 过来，这里处理完再用
/// evaluateJavaScript 调 window.__fp.resolve / reject 把 Promise 结掉。
///
///   storage.get(key)                 → UserDefaults（值以 JSON 存）
///   storage.set(key, value)          → UserDefaults
///   calendar.getEvents({from, to})   → EventKit，一年内的日程读成 [{title, start(ISO8601)}]
///   calendar.addEvent({title, start, allDay}) → 弹系统的 EKEventEditViewController，用户点「添加」才算成功
///   notifications.sync(dates, interactive) → 到日子那天早上 9 点的本地通知；interactive 时才弹权限
final class Bridge: NSObject, WKScriptMessageHandler, EKEventEditViewDelegate {
    static let messageName = "fishpocket"
    private static let storagePrefix = "fp.storage."

    weak var webView: WKWebView?
    weak var presenter: UIViewController?
    private let store = EKEventStore()
    private let defaults = UserDefaults.standard
    private let iso = ISO8601DateFormatter()
    private var pendingAdd: Int64?

    override init() {
        super.init()
    }

    static func userContentController(for bridge: Bridge) -> WKUserContentController {
        let controller = WKUserContentController()
        controller.add(bridge, name: messageName)
        return controller
    }

    // MARK: - 入口

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.messageName,
              let body = message.body as? [String: Any],
              let id = (body["id"] as? NSNumber)?.int64Value,
              let method = body["method"] as? String else { return }
        let args = body["args"] as? [Any] ?? []
        switch method {
        case "storage.get": storageGet(id, args)
        case "storage.set": storageSet(id, args)
        case "calendar.getEvents": calendarGetEvents(id, args)
        case "calendar.addEvent": calendarAddEvent(id, args)
        case "notifications.sync": notificationsSync(id, args)
        default: reject(id, ["code": "unknown-method", "message": method])
        }
    }

    // MARK: - storage（UserDefaults，值存成 JSON）

    private func storageGet(_ id: Int64, _ args: [Any]) {
        guard let key = args.first as? String else { return reject(id, ["code": "bad-args"]) }
        if let data = defaults.data(forKey: Self.storagePrefix + key),
           let value = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) {
            resolve(id, value)
        } else {
            resolve(id, NSNull()) // 没存过：页面按 null 处理，走种子数据
        }
    }

    private func storageSet(_ id: Int64, _ args: [Any]) {
        guard args.count >= 2, let key = args[0] as? String else { return reject(id, ["code": "bad-args"]) }
        guard let data = try? JSONSerialization.data(withJSONObject: args[1], options: [.fragmentsAllowed]) else {
            return reject(id, ["code": "not-serializable"])
        }
        defaults.set(data, forKey: Self.storagePrefix + key)
        resolve(id, NSNull())
    }

    // MARK: - calendar（EventKit）

    private func calendarGetEvents(_ id: Int64, _ args: [Any]) {
        guard let options = args.first as? [String: Any],
              let from = Self.date(from: options["from"] ?? NSNull()),
              let to = Self.date(from: options["to"] ?? NSNull()) else {
            return reject(id, ["code": "bad-args"])
        }
        requestCalendarAccess { [weak self] granted in
            DispatchQueue.main.async {
                guard let self else { return }
                guard granted else { return self.reject(id, ["code": "denied"]) }
                let predicate = self.store.predicateForEvents(withStart: from, end: to, calendars: nil)
                let rows = self.store.events(matching: predicate).map { event -> [String: String] in
                    ["title": event.title ?? "", "start": self.iso.string(from: event.startDate)]
                }
                self.resolve(id, rows)
            }
        }
    }

    private func calendarAddEvent(_ id: Int64, _ args: [Any]) {
        guard let options = args.first as? [String: Any],
              let title = options["title"] as? String,
              let start = Self.date(from: options["start"] ?? NSNull()) else {
            return reject(id, ["code": "bad-args"])
        }
        let allDay = (options["allDay"] as? Bool) ?? false
        requestCalendarAccess { [weak self] granted in
            DispatchQueue.main.async {
                guard let self else { return }
                guard granted, let presenter = self.presenter ?? Self.topViewController() else {
                    return self.reject(id, ["code": "denied"])
                }
                let event = EKEvent(eventStore: self.store)
                event.title = title
                event.isAllDay = allDay
                event.startDate = start
                event.endDate = start.addingTimeInterval(allDay ? 86_400 : 3_600)
                event.calendar = self.store.defaultCalendarForNewEvents

                let editor = EKEventEditViewController()
                editor.eventStore = self.store
                editor.event = event
                editor.editViewDelegate = self
                self.pendingAdd = id
                presenter.present(editor, animated: true)
            }
        }
    }

    func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith result: EKEventEditViewAction) {
        controller.dismiss(animated: true)
        if let id = pendingAdd {
            pendingAdd = nil
            resolve(id, result == .saved)
        }
    }

    private func requestCalendarAccess(_ completion: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            store.requestFullAccessToEvents { granted, _ in completion(granted) }
        } else {
            store.requestAccess(to: .event) { granted, _ in completion(granted) }
        }
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = scenes.flatMap(\.windows).first { $0.isKeyWindow }
        var top = window?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }

    // MARK: - notifications（本地通知，到日子那天早上 9 点）

    private func notificationsSync(_ id: Int64, _ args: [Any]) {
        guard let dates = args.first as? [[String: Any]] else { return reject(id, ["code": "bad-args"]) }
        let interactive = args.count > 1 && (args[1] as? Bool) == true
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            DispatchQueue.main.async {
                let schedule = { self.schedule(dates, center: center); self.resolve(id, true) }
                switch settings.authorizationStatus {
                case .authorized, .provisional, .ephemeral:
                    schedule()
                case .notDetermined where interactive:
                    center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
                        DispatchQueue.main.async { granted ? schedule() : self.resolve(id, false) }
                    }
                default:
                    self.resolve(id, false)
                }
            }
        }
    }

    private func schedule(_ dates: [[String: Any]], center: UNUserNotificationCenter) {
        center.removeAllPendingNotificationRequests()
        let calendar = Calendar.current
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        for item in dates {
            guard let title = item["title"] as? String,
                  let text = item["date"] as? String,
                  let date = formatter.date(from: text) else { continue }
            var fire = calendar.dateComponents([.year, .month, .day], from: date)
            fire.hour = 9
            guard let fireDate = calendar.date(from: fire), fireDate > Date() else { continue }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = (item["today"] as? String) ?? "就是今天"
            content.sound = .default
            let request = UNNotificationRequest(
                identifier: "day-\(item["id"] as? String ?? UUID().uuidString)",
                content: content,
                trigger: UNCalendarNotificationTrigger(dateMatching: fire, repeats: false)
            )
            center.add(request)
        }
    }

    // MARK: - 回执

    private func resolve(_ id: Int64, _ value: Any) {
        run("window.__fp.resolve(\(id), \(Self.json(value)))")
    }

    private func reject(_ id: Int64, _ error: [String: Any]) {
        run("window.__fp.reject(\(id), \(Self.json(error)))")
    }

    private func run(_ script: String) {
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
    }

    // MARK: - 小工具

    /// 任何 plist 对象 → JSON 文本；页面里的 Date 已由 fishpocket.js 变成 {__date: 毫秒}。
    private static func json(_ value: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else { return "null" }
        return String(data: data, encoding: .utf8) ?? "null"
    }

    private static func date(from value: Any) -> Date? {
        if let dict = value as? [String: Any], let ms = dict["__date"] as? NSNumber {
            return Date(timeIntervalSince1970: ms.doubleValue / 1_000)
        }
        if let number = value as? NSNumber {
            return Date(timeIntervalSince1970: number.doubleValue / 1_000)
        }
        if let text = value as? String {
            return ISO8601DateFormatter().date(from: text)
        }
        return nil
    }
}
