import AppIntents
import SwiftUI

/// 用户添加小组件时填的三样：叫什么、哪一天、什么颜色。
struct CountdownIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "倒数日"
    static let description = IntentDescription("离重要的日子还有几天")

    @Parameter(title: "名称", default: "新年")
    var title: String

    // 日期用 yyyy-MM-dd 的文本存：iOS 17 的 Date 类型参数要么没默认值、要么写法在 iOS 18 才有，
    // 而没默认值时系统解析配置一旦失败小组件就一直停在占位图（有底色没字）。文本加默认值最稳。
    @Parameter(title: "日期（2027-01-01 这样写）", default: "2027-01-01")
    var date: String

    @Parameter(title: "颜色", default: .blue)
    var tone: Tone

    enum Tone: String, AppEnum {
        case blue, orange, amber, green, violet, teal

        static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "颜色")
        static let caseDisplayRepresentations: [Tone: DisplayRepresentation] = [
            .blue: "蓝", .orange: "橙", .amber: "琥珀", .green: "绿", .violet: "紫", .teal: "青",
        ]

        /// 与 Mini App 的 COLORS 同一组值。
        var color: Color {
            switch self {
            case .blue: Color(red: 79 / 255, green: 107 / 255, blue: 255 / 255)
            case .orange: Color(red: 1, green: 107 / 255, blue: 74 / 255)
            case .amber: Color(red: 245 / 255, green: 158 / 255, blue: 11 / 255)
            case .green: Color(red: 16 / 255, green: 185 / 255, blue: 129 / 255)
            case .violet: Color(red: 139 / 255, green: 92 / 255, blue: 246 / 255)
            case .teal: Color(red: 14 / 255, green: 165 / 255, blue: 183 / 255)
            }
        }
    }
}
