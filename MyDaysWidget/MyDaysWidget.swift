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
        DayEntry(date: .now, title: "新年", target: Provider.jan1(), tone: .blue)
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
        DayEntry(date: date, title: intent.title, target: intent.date, tone: intent.tone.color)
    }

    private static func jan1() -> Date {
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

    /// 两个颜色按比例混（Color.mix 要 iOS 18）。
    private static func mix(_ a: Color, with b: Color, by t: Double) -> Color {
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        UIColor(a).getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        UIColor(b).getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        return Color(red: Double(r1 + (r2 - r1) * t), green: Double(g1 + (g2 - g1) * t), blue: Double(b1 + (b2 - b1) * t))
    }

    private var calendar: Calendar { Calendar.current }

    /// 与 Mini App 的 offset() 同义：今天以后为正，以前为负，当天为 0。
    private var days: Int {
        let from = calendar.startOfDay(for: entry.date)
        let to = calendar.startOfDay(for: entry.target)
        return Int(((to.timeIntervalSince(from)) / 86_400).rounded())
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            Text("\(entry.title) \(inlineCount)")
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.title).font(.headline).lineLimit(1)
                Text(bigNumber).font(.system(.title, design: .rounded, weight: .heavy)).minimumScaleFactor(0.6).lineLimit(1)
                Text(lead).font(.caption).foregroundStyle(.secondary)
            }
        default:
            card
        }
    }

    private var inlineCount: String {
        switch days {
        case 0: "就是今天"
        case 1...: "还有 \(days) 天"
        default: "\(-days) 天前"
        }
    }

    private var lead: String {
        switch days {
        case 0: "就是今天"
        case 1...: "还有"
        default: "已经"
        }
    }

    private var bigNumber: String { days == 0 ? "今天" : "\(abs(days)) 天" }

    /// 和 App 里的主卡同一套渐变：日子颜色，顶部亮、底部暗。
    private var card: some View {
        let tone = entry.tone
        return ZStack(alignment: .topLeading) {
            LinearGradient(
                colors: [Self.mix(tone, with: .white, by: 0.18), tone, Self.mix(tone, with: Color(red: 0.07, green: 0.02, blue: 0.23), by: 0.22)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
            VStack(alignment: .leading, spacing: 0) {
                Text(entry.title)
                    .font(.system(.headline, design: .rounded, weight: .bold))
                    .lineLimit(2)
                    .minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                if days == 0 {
                    Text("就是今天")
                        .font(.system(.title2, design: .rounded, weight: .heavy))
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text("\(abs(days))")
                            .font(.system(size: 52, weight: .heavy, design: .rounded))
                            .minimumScaleFactor(0.5)
                            .lineLimit(1)
                        Text("天")
                            .font(.system(.title3, design: .rounded, weight: .bold))
                    }
                    Text(days > 0 ? "还有" : "已经")
                        .font(.subheadline.weight(.semibold))
                }
            }
            .foregroundStyle(.white)
            .padding(14)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        }
        .widgetURL(URL(string: "mydays://open"))
    }
}

struct CountdownWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "CountdownWidget", intent: CountdownIntent.self, provider: Provider()) { entry in
            CountdownView(entry: entry)
        }
        .configurationDisplayName("倒数日")
        .description("离重要的日子还有几天")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
        .contentMarginsDisabled()
    }
}

@main
struct MyDaysWidgetBundle: WidgetBundle {
    var body: some Widget {
        CountdownWidget()
    }
}
