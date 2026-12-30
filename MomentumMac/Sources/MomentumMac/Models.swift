import Foundation
import SwiftUI

enum ItemType: String, Codable, CaseIterable, Sendable {
    case task
    case note
}

enum ViewMode: String, CaseIterable, Identifiable, Sendable {
    case day = "日"
    case week = "周"
    case month = "月"
    case notes = "笔记"

    var id: String { rawValue }
}

enum TaskColor: String, CaseIterable, Codable, Identifiable, Sendable {
    case blue
    case orange
    case green
    case purple
    case pink
    case teal

    var id: String { rawValue }

    var swiftUIColor: Color {
        switch self {
        case .blue:   return Color(red: 0.16, green: 0.45, blue: 0.94)
        case .orange: return Color(red: 0.88, green: 0.48, blue: 0.14)
        case .green:  return Color(red: 0.18, green: 0.66, blue: 0.40)
        case .purple: return Color(red: 0.56, green: 0.34, blue: 0.88)
        case .pink:   return Color(red: 0.86, green: 0.24, blue: 0.44)
        case .teal:   return Color(red: 0.12, green: 0.62, blue: 0.68)
        }
    }

    static func from(_ raw: String) -> TaskColor {
        TaskColor(rawValue: raw) ?? .blue
    }
}

struct MomentumItem: Identifiable, Codable, Equatable, Sendable {
    var id: String
    var type: ItemType
    var title: String
    var color: String
    var done: Bool
    var startDate: String   // YYYY-MM-DD
    var endDate: String     // YYYY-MM-DD
    var content: String
    var sortOrder: Double
    var updatedAt: Int64    // epoch ms
    var deletedAt: Int64?

    var taskColor: TaskColor {
        TaskColor.from(color)
    }

    func isActive(on dateStr: String) -> Bool {
        type == .task && dateStr >= startDate && dateStr <= endDate
    }
}

// MARK: - Date Helpers (Timezone-safe YYYY-MM-DD local calendar math)

enum DateHelper {
    private static let calendar: Calendar = {
        var cal = Calendar(identifier: .gregorian)
        cal.firstWeekday = 2 // Monday
        cal.timeZone = .current
        return cal
    }()

    static func today() -> String {
        format(Date())
    }

    static func parse(_ str: String) -> Date {
        let parts = str.split(separator: "-")
        guard parts.count == 3,
              let y = Int(parts[0]),
              let m = Int(parts[1]),
              let d = Int(parts[2]) else {
            return calendar.startOfDay(for: Date())
        }
        var comps = DateComponents()
        comps.year = y
        comps.month = m
        comps.day = d
        comps.hour = 12 // noon avoids DST edge shifts
        return calendar.date(from: comps) ?? Date()
    }

    static func format(_ date: Date) -> String {
        let comps = calendar.dateComponents([.year, .month, .day], from: date)
        let y = comps.year ?? 2026
        let m = comps.month ?? 1
        let d = comps.day ?? 1
        return String(format: "%04d-%02d-%02d", y, m, d)
    }

    static func addDays(_ dateStr: String, _ days: Int) -> String {
        let base = parse(dateStr)
        let target = calendar.date(byAdding: .day, value: days, to: base) ?? base
        return format(target)
    }

    static func diffDays(_ a: String, _ b: String) -> Int {
        let da = calendar.startOfDay(for: parse(a))
        let db = calendar.startOfDay(for: parse(b))
        return calendar.dateComponents([.day], from: da, to: db).day ?? 0
    }

    static func mondayOf(_ dateStr: String) -> String {
        let date = parse(dateStr)
        let weekday = calendar.component(.weekday, from: date) // 1=Sun, 2=Mon...7=Sat
        let offset = (weekday + 5) % 7
        return addDays(dateStr, -offset)
    }

    static func weekDays(starting monday: String) -> [String] {
        (0..<7).map { addDays(monday, $0) }
    }

    static func shortMD(_ dateStr: String) -> String {
        let parts = dateStr.split(separator: "-")
        guard parts.count == 3, let m = Int(parts[1]), let d = Int(parts[2]) else { return dateStr }
        return "\(m)/\(d)"
    }

    static func cnMD(_ dateStr: String) -> String {
        let parts = dateStr.split(separator: "-")
        guard parts.count == 3, let m = Int(parts[1]), let d = Int(parts[2]) else { return dateStr }
        return "\(m)月\(d)日"
    }

    static func dayNumber(_ dateStr: String) -> Int {
        let parts = dateStr.split(separator: "-")
        guard parts.count == 3, let d = Int(parts[2]) else { return 1 }
        return d
    }

    static func monthNumber(_ dateStr: String) -> Int {
        let parts = dateStr.split(separator: "-")
        guard parts.count == 3, let m = Int(parts[1]) else { return 1 }
        return m
    }

    static func yearNumber(_ dateStr: String) -> Int {
        let parts = dateStr.split(separator: "-")
        guard parts.count == 3, let y = Int(parts[0]) else { return 2026 }
        return y
    }

    static func ymLabel(_ dateStr: String) -> String {
        "\(yearNumber(dateStr))年\(monthNumber(dateStr))月"
    }

    static func monthIndex(_ dateStr: String) -> Int {
        yearNumber(dateStr) * 12 + (monthNumber(dateStr) - 1)
    }

    static func weekdayShort(_ dateStr: String) -> String {
        let names = ["日", "一", "二", "三", "四", "五", "六"]
        let w = calendar.component(.weekday, from: parse(dateStr)) // 1..7
        return names[(w - 1) % 7]
    }

    static func firstOfMonth(year: Int, month: Int) -> String {
        var comps = DateComponents()
        comps.year = year
        comps.month = month
        comps.day = 1
        comps.hour = 12
        let date = calendar.date(from: comps) ?? Date()
        return format(date)
    }

    static func shiftMonth(_ dateStr: String, by delta: Int) -> String {
        let d = parse(dateStr)
        let shifted = calendar.date(byAdding: .month, value: delta, to: d) ?? d
        let comps = calendar.dateComponents([.year, .month], from: shifted)
        return firstOfMonth(year: comps.year ?? 2026, month: comps.month ?? 1)
    }
}

// MARK: - Typora Live Markdown Model & Day Section Scoper

enum MarkdownBlockKind: Equatable, Sendable {
    case paragraph
    case h1
    case h2
    case todo(checked: Bool)
    case divider
}

struct MarkdownBlock: Identifiable, Equatable, Sendable {
    var id: UUID = UUID()
    var kind: MarkdownBlockKind
    var text: String
}

enum MarkdownHelper {
    static func parseBlocks(_ markdown: String) -> [MarkdownBlock] {
        let lines = markdown.components(separatedBy: "\n")
        return lines.map { line in
            if let todo = parseTodoLine(line) {
                return MarkdownBlock(kind: .todo(checked: todo.checked), text: todo.text)
            }
            if line.hasPrefix("## ") {
                return MarkdownBlock(kind: .h2, text: String(line.dropFirst(3)))
            }
            if line.hasPrefix("# ") {
                return MarkdownBlock(kind: .h1, text: String(line.dropFirst(2)))
            }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed == "---" || trimmed == "----" {
                return MarkdownBlock(kind: .divider, text: "")
            }
            return MarkdownBlock(kind: .paragraph, text: line)
        }
    }

    private static func parseTodoLine(_ line: String) -> (checked: Bool, text: String)? {
        let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
        let rest: Substring
        if trimmed.hasPrefix("- ") {
            rest = trimmed.dropFirst(2)
        } else {
            rest = trimmed
        }
        if rest.hasPrefix("[ ] ") {
            return (false, String(rest.dropFirst(4)))
        } else if rest == "[ ]" {
            return (false, "")
        } else if rest.hasPrefix("[x] ") || rest.hasPrefix("[X] ") {
            return (true, String(rest.dropFirst(4)))
        } else if rest == "[x]" || rest == "[X]" {
            return (true, "")
        } else if rest.hasPrefix("[] ") {
            return (false, String(rest.dropFirst(3)))
        }
        return nil
    }

    static func serializeBlocks(_ blocks: [MarkdownBlock]) -> String {
        blocks.map { b in
            switch b.kind {
            case .paragraph:
                return b.text
            case .h1:
                return "# \(b.text)"
            case .h2:
                return "## \(b.text)"
            case .todo(let checked):
                return "[\(checked ? "x" : " ")] \(b.text)"
            case .divider:
                return "---"
            }
        }.joined(separator: "\n")
    }

    static func checkStats(_ content: String) -> (done: Int, total: Int) {
        var total = 0
        var done = 0
        for line in content.components(separatedBy: "\n") {
            if let todo = parseTodoLine(line) {
                total += 1
                if todo.checked { done += 1 }
            }
        }
        return (done, total)
    }

    // Double-click day section extraction & merge inside the single task markdown
    static func extractDaySection(_ fullContent: String, dateStr: String) -> String {
        let target = DateHelper.shortMD(dateStr)
        let lines = fullContent.components(separatedBy: "\n")
        var startIdx: Int? = nil
        var endIdx = lines.count
        for (i, line) in lines.enumerated() {
            if line.hasPrefix("## ") {
                let heading = line.dropFirst(3).trimmingCharacters(in: .whitespaces)
                if startIdx == nil && heading == target {
                    startIdx = i + 1
                } else if startIdx != nil {
                    endIdx = i
                    break
                }
            }
        }
        guard let s = startIdx else { return "" }
        if s >= endIdx { return "" }
        return lines[s..<endIdx].joined(separator: "\n").trimmingCharacters(in: .newlines)
    }

    static func updateDaySection(_ fullContent: String, dateStr: String, newBody: String) -> String {
        let target = DateHelper.shortMD(dateStr)
        let lines = fullContent.components(separatedBy: "\n")
        var headerIdx: Int? = nil
        var endIdx = lines.count
        for (i, line) in lines.enumerated() {
            if line.hasPrefix("## ") {
                let heading = line.dropFirst(3).trimmingCharacters(in: .whitespaces)
                if headerIdx == nil && heading == target {
                    headerIdx = i
                } else if headerIdx != nil {
                    endIdx = i
                    break
                }
            }
        }
        let cleaned = newBody.replacingOccurrences(of: #"\n+$"#, with: "", options: .regularExpression)
        if let h = headerIdx {
            let before = Array(lines[0..<h])
            let after = Array(lines[endIdx..<lines.count])
            var section = ["## \(target)"] + cleaned.components(separatedBy: "\n")
            if !after.isEmpty { section.append("") }
            return (before + section + after).joined(separator: "\n")
                .replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
        } else {
            if cleaned.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return fullContent
            }
            let prefix = fullContent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? ""
                : fullContent.replacingOccurrences(of: #"\n+$"#, with: "", options: .regularExpression) + "\n\n"
            return "\(prefix)## \(target)\n\(cleaned)"
        }
    }
}

// MARK: - Multi-Day Connected Bar Lane Packing (Respects Custom Sort Order)

struct WeekSegment: Identifiable, Equatable, Sendable {
    var id: String { "\(task.id)_\(weekStart)" }
    let task: MomentumItem
    let weekStart: String
    let colStart: Int // 0..6
    let colEnd: Int   // 0..6
    let continuesLeft: Bool
    let continuesRight: Bool
}

enum CalendarPacker {
    static func packWeekLanes(weekDays: [String], tasks: [MomentumItem]) -> [[WeekSegment]] {
        guard let wStart = weekDays.first, let wEnd = weekDays.last else { return [] }
        // Tasks are already sorted by user custom sortOrder
        let overlapping = tasks.filter {
            $0.type == .task && $0.startDate <= wEnd && $0.endDate >= wStart
        }

        var lanes: [[WeekSegment]] = []
        for task in overlapping {
            let colStart = max(0, DateHelper.diffDays(wStart, task.startDate))
            let colEnd = min(6, DateHelper.diffDays(wStart, task.endDate))
            let seg = WeekSegment(
                task: task,
                weekStart: wStart,
                colStart: colStart,
                colEnd: colEnd,
                continuesLeft: task.startDate < wStart,
                continuesRight: task.endDate > wEnd
            )
            var placed = false
            for idx in lanes.indices {
                let conflict = lanes[idx].contains { !(colEnd < $0.colStart || colStart > $0.colEnd) }
                if !conflict {
                    lanes[idx].append(seg)
                    placed = true
                    break
                }
            }
            if !placed {
                lanes.append([seg])
            }
        }
        return lanes
    }
}
