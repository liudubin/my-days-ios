import SwiftUI
import UIKit
import WidgetKit

// 桌面小组件：一张卡，写着离那一天还有几天。和 App 里最前面那张卡同一个样子——
// 日子的颜色从上亮到下暗，白色大数字。点一下打开 App。
// 免费 Apple ID 装的 App 用不了 App Group，所以小组件自己存用户填的那一天，不读 App 的列表。

struct DayEntry: TimelineEntry {
    let date: Date
    let title: String
    let target: Date
    let tone: Color
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> DayEntry {
        DayEntry(date: .now, title: "新年", target: Provider.target("2027-01-01"), tone: CountdownIntent.Tone.blue.color)
    }

    func snapshot(for intent: CountdownIntent, in context: Context) async -> DayEntry {
        Provider.entry(for: intent, at: .now)
    }

    func timeline(for intent: CountdownIntent, in context: Context) async -> Timeline<DayEntry> {
        let now = Date()
        let tomorrow = Calendar.current.startOfDay(for: now).addingTimeInterval(86_400)
        // 现在一张，明天零点再一张；到点 WidgetKit 自己来取
        return Timeline(entries: [Provider.entry(for: intent, at: now), Provider.entry(for: intent, at: tomorrow)], policy: .atEnd)
    }

    static func entry(for intent: CountdownIntent, at date: Date) -> DayEntry {
        DayEntry(date: date, title: intent.title.isEmpty ? "新年" : intent.title, target: Provider.target(intent.date), tone: intent.tone.color)
    }

    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// 把用户写的日期读出来；写得不像日期就当明年元旦，别让小组件空着。
    static func target(_ text: String) -> Date {
        if let date = formatter.date(from: text.trimmingCharacters(in: .whitespaces)) { return date }
        var components = DateComponents()
        components.year = Calendar.current.component(.year, from: .now) + 1
        components.month = 1
        components.day = 1
        return Calendar.current.date(from: components) ?? .now
    }

}

struct CountdownView: View {
    @Environment(\.widgetFamily) private var family
    let entry: DayEntry

    private var calendar: Calendar { Calendar.current }

    /// 与 Mini App 的 offset() 同义：今天以后为正，以前为负，当天为 0。算不出来就当 0，不让一个坏日期把小组件弄空。
    private var days: Int {
        let from = calendar.startOfDay(for: entry.date)
        let to = calendar.startOfDay(for: entry.target)
        let raw = to.timeIntervalSince(from) / 86_400
        guard raw.isFinite, raw.magnitude < 10_000_000 else { return 0 }
        return Int(raw.rounded())
    }

    private var number: String {
        let n = abs(days)
        return n > 99_999 ? "很久" : "\(n)"
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            Text("\(entry.title) · \(inlineCount)")
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.title).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
                Text(days == 0 ? "就是今天" : "\(number) 天").font(.system(.title, design: .rounded, weight: .heavy)).lineLimit(1).minimumScaleFactor(0.6)
                Text(days == 0 ? "" : (days > 0 ? "还有" : "已经")).font(.caption).foregroundStyle(.secondary)
            }
            .containerBackground(for: .widget) { Color.clear }
        default:
            card
        }
    }

    private var inlineCount: String {
        switch days {
        case 0: "就是今天"
        case 1...: "还有 \(number) 天"
        default: "\(number) 天前"
        }
    }

    /// 和 App 里的主卡同一套渐变：日子颜色，顶部亮、底部暗。背景走 containerBackground（iOS 17 起的标准写法，
    /// 也是 iOS 26 液态玻璃认的那一种）；文字逐个写白色，不靠样式往下传。
    private var card: some View {
        let tone = entry.tone
        let dark = Color(red: 0.07, green: 0.02, blue: 0.23)
        return VStack(alignment: .leading, spacing: 0) {
            Text(entry.title)
                .font(.system(.headline, design: .rounded, weight: .bold))
                .foregroundColor(.white)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
            Spacer(minLength: 0)
            if days == 0 {
                Text("就是今天")
                    .font(.system(family == .systemLarge ? .largeTitle : .title2, design: .rounded, weight: .heavy))
                    .foregroundColor(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            } else {
                Text(days > 0 ? "还有" : "已经")
                    .font(.system(.subheadline, design: .rounded, weight: .semibold))
                    .foregroundColor(Color.white.opacity(0.9))
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(number)
                        .font(.system(size: family == .systemLarge ? 84 : family == .systemMedium ? 60 : 52, weight: .heavy, design: .rounded))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                    Text("天")
                        .font(.system(.title3, design: .rounded, weight: .bold))
                        .foregroundColor(Color.white.opacity(0.9))
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        .containerBackground(for: .widget) {
            LinearGradient(
                colors: [Self.mix(tone, with: .white, by: 0.18), tone, Self.mix(tone, with: dark, by: 0.22)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
        }
        .widgetURL(URL(string: "mydays://open"))
    }

    /// 两个颜色按比例混（Color.mix 要 iOS 18）。
    private static func mix(_ a: Color, with b: Color, by t: Double) -> Color {
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        UIColor(a).getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        UIColor(b).getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        return Color(red: Double(r1 + (r2 - r1) * t), green: Double(g1 + (g2 - g1) * t), blue: Double(b1 + (b2 - b1) * t))
    }
}

struct CountdownWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "CountdownWidget", intent: CountdownIntent.self, provider: Provider()) { entry in
            CountdownView(entry: entry)
        }
        .configurationDisplayName("倒数日")
        .description("离重要的日子还有几天")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline])
    }
}

@main
struct MyDaysWidgetBundle: WidgetBundle {
    var body: some Widget {
        CountdownWidget()
    }
}
